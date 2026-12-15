//! IMAP sync. Pulls the newest messages of an inbox into the local store.
//!
//! Deliberately simple for the first working version: implicit TLS only, the
//! last N UIDs of INBOX, full bodies parsed locally. Incremental UID tracking
//! and IDLE arrive in the next milestone.

use anyhow::{anyhow, Context, Result};
use imap::types::Flag;
use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{Message as Email, SmtpTransport, Transport};
use mail_parser::MessageParser;

use crate::model::*;
use crate::store::Store;

/// How many newest messages of a mailbox we pull on each sync.
const FETCH_WINDOW: usize = 300;
const BATCH: usize = 40;

fn connect(
    host: &str,
    port: i64,
) -> Result<imap::Client<native_tls::TlsStream<std::net::TcpStream>>> {
    if host.trim().is_empty() {
        return Err(anyhow!("не задан IMAP-сервер"));
    }
    let tls = native_tls::TlsConnector::builder()
        .build()
        .context("TLS connector")?;
    imap::connect((host, port as u16), host, &tls).context("подключение к IMAP")
}

fn open_session(
    account: &Account,
    password: &str,
) -> Result<imap::Session<native_tls::TlsStream<std::net::TcpStream>>> {
    if account.imap_security != "tls" {
        return Err(anyhow!(
            "пока поддерживается только SSL/TLS (imap_security = {})",
            account.imap_security
        ));
    }
    let client = connect(&account.imap_host, account.imap_port)?;
    let session = client
        .login(&account.username, password)
        .map_err(|(e, _)| anyhow!("логин IMAP: {e}"))?;
    Ok(session)
}

/// Cheap credential check used before an account is written to the database.
pub fn verify_login(input: &NewAccount) -> Result<()> {
    let username = input
        .username
        .clone()
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| input.email.clone());
    let account = Account {
        id: "probe".to_string(),
        name: input.name.clone(),
        provider: "imap".to_string(),
        email: input.email.clone(),
        color: "#fff".to_string(),
        username,
        imap_host: input.imap_host.clone(),
        imap_port: input.imap_port,
        imap_security: input.imap_security.clone(),
        smtp_host: input.smtp_host.clone(),
        smtp_port: input.smtp_port,
        smtp_security: input.smtp_security.clone(),
        last_sync_at: 0,
    };
    let mut session = open_session(&account, &input.password)?;
    session.noop().ok();
    session.logout().ok();
    Ok(())
}

/// Sync one account: INBOX first, then the other server folders best-effort.
pub fn sync_account(store: &Store, account: &Account, password: &str) -> Result<SyncReport> {
    let mut session = open_session(account, password)?;

    // 1. Mailboxes -> folders.
    let mut listed: Vec<(String, FolderKind)> = Vec::new();
    if let Ok(names) = session.list(None, Some("*")) {
        for name in names.iter() {
            let mailbox = name.name().to_string();
            let kind = FolderKind::from_mailbox_name(&mailbox);
            listed.push((mailbox, kind));
        }
    }
    let mut folders = Vec::new();
    for (index, (mailbox, kind)) in listed.iter().enumerate() {
        let id = store.upsert_folder(&account.id, mailbox, *kind, index as i64)?;
        folders.push((mailbox.clone(), *kind, id));
    }

    let inbox_folder = store.upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)?;

    // 2. INBOX: the part that must succeed.
    let (fetched_inbox, inbox_total) =
        sync_mailbox(&mut session, store, account, "INBOX", &inbox_folder, FETCH_WINDOW)?;

    // 3. Other folders: a failure here must not poison the account sync.
    let mut fetched = fetched_inbox;
    for (mailbox, kind, folder_id) in &folders {
        if mailbox.eq_ignore_ascii_case("INBOX") {
            continue;
        }
        if matches!(
            kind,
            FolderKind::Sent
                | FolderKind::Drafts
                | FolderKind::Trash
                | FolderKind::Spam
                | FolderKind::Archive
                | FolderKind::Custom
        ) {
            if let Ok((count, _)) =
                sync_mailbox(&mut session, store, account, mailbox, folder_id, 100)
            {
                fetched += count;
            }
        }
    }

    session.logout().ok();
    store.set_last_sync(&account.id, chrono::Utc::now().timestamp_millis())?;

    Ok(SyncReport {
        account_id: account.id.clone(),
        email: account.email.clone(),
        fetched,
        inbox_total,
        folders: folders.len() as i64,
        error: None,
    })
}

/// Lightweight pass used by the IDLE watcher: only INBOX, no folder list and
/// no full reconciliation. Folder discovery and other mailboxes stay in the
/// full `sync_account` (startup, manual refresh, periodic fallback).
pub fn sync_inbox(store: &Store, account: &Account, password: &str) -> Result<SyncReport> {
    let mut session = open_session(account, password)?;
    let inbox_folder = store.upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)?;
    let (fetched, inbox_total) =
        sync_mailbox(&mut session, store, account, "INBOX", &inbox_folder, FETCH_WINDOW)?;
    session.logout().ok();
    store.set_last_sync(&account.id, chrono::Utc::now().timestamp_millis())?;

    Ok(SyncReport {
        account_id: account.id.clone(),
        email: account.email.clone(),
        fetched,
        inbox_total,
        folders: 1,
        error: None,
    })
}

/// Pulls one mailbox incrementally and prunes messages deleted on the server.
fn sync_mailbox(
    session: &mut imap::Session<native_tls::TlsStream<std::net::TcpStream>>,
    store: &Store,
    account: &Account,
    mailbox_name: &str,
    folder_id: &str,
    window: usize,
) -> Result<(i64, i64)> {
    let mailbox = session.select(mailbox_name).context("выбор папки")?;
    let exists = mailbox.exists as i64;

    let validity = mailbox.uid_validity.unwrap_or(0) as i64;
    let stored = store.folder_sync(folder_id)?;
    let (stored_validity, stored_uid) = match stored {
        Some((validity, uid)) => (Some(validity), Some(uid)),
        None => (None, None),
    };
    // A changed UIDVALIDITY means old UIDs are meaningless: restart the window.
    let validity_changed =
        validity != 0 && stored_validity.map(|v| v != validity).unwrap_or(false);
    let full = stored_validity.is_none() || validity_changed;
    let previous_uid = if full {
        0
    } else {
        stored_uid.unwrap_or(0) as u32
    };

    let mut full_remote: Option<std::collections::HashSet<u32>> = None;
    let mut uids: Vec<u32> = if full {
        let all: std::collections::HashSet<u32> = session
            .uid_search("ALL")
            .context("uid search")?
            .into_iter()
            .collect();
        full_remote = Some(all.clone());
        all.into_iter().collect()
    } else {
        let mut found = session
            .uid_search(&format!("UID {}:*", previous_uid.saturating_add(1)))
            .context("uid search")?
            .into_iter()
            .collect::<Vec<u32>>();
        // `UID n:*` returns the last existing UID when nothing is newer than
        // n; without this filter every sync refetches that message in full.
        found.retain(|&uid| uid > previous_uid);
        found
    };
    uids.sort_unstable();
    if full {
        let start = uids.len().saturating_sub(window);
        uids = uids[start..].to_vec();
    }

    let newest_uid = uids.iter().copied().max().unwrap_or(previous_uid);

    let mut fetched = 0i64;
    for chunk in uids.chunks(BATCH) {
        let set = chunk
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let messages = match session.uid_fetch(&set, "(UID FLAGS INTERNALDATE BODY.PEEK[])") {
            Ok(messages) => messages,
            Err(error) => return Err(anyhow!("fetch {set}: {error}")),
        };

        let mut batch: Vec<IncomingMessage> = Vec::new();
        let mut stars: Vec<bool> = Vec::new();
        for item in messages.iter() {
            let (Some(uid), Some(body)) = (item.uid, item.body()) else {
                continue;
            };
            let seen = item
                .flags()
                .iter()
                .any(|flag| matches!(flag, Flag::Seen));
            let flagged = item
                .flags()
                .iter()
                .any(|flag| matches!(flag, Flag::Flagged));
            if let Some(incoming) = parse_message(
                &account.id,
                folder_id,
                mailbox_name,
                uid,
                !seen,
                item.internal_date().map(|date| date.timestamp_millis()),
                body,
            ) {
                batch.push(incoming);
                stars.push(flagged);
            }
        }

        if !batch.is_empty() {
            // One transaction for the whole fetch chunk instead of one per mail.
            let thread_ids = store.upsert_incoming_batch(&batch)?;
            for (index, starred) in stars.iter().enumerate() {
                if *starred {
                    if let Some(thread_id) = thread_ids.get(index) {
                        store.set_thread_starred(thread_id, true)?;
                    }
                }
            }
            fetched += batch.len() as i64;
        }
    }

    // Mirror server-side deletions for this mailbox. A full pass always
    // reconciles; an incremental one only when the server has fewer messages
    // than we keep locally (the server's total can be larger when the folder
    // exceeds our fetch window). A quiet sync no longer runs UID SEARCH ALL.
    let local = store.folder_uids(&account.id, mailbox_name)?;
    if full || (local.len() as i64) > exists {
        let remote: std::collections::HashSet<u32> = match full_remote {
            Some(set) => set,
            None => session
                .uid_search("ALL")
                .context("uid search all")?
                .into_iter()
                .collect(),
        };
        let stale: Vec<i64> = local
            .into_iter()
            .filter(|uid| !remote.contains(&(*uid as u32)))
            .collect();
        if !stale.is_empty() {
            let removed = store.delete_messages(&account.id, mailbox_name, &stale)?;
            if removed > 0 {
                eprintln!("sync {} {mailbox_name}: -{removed} removed", account.email);
            }
        }
    }

    if fetched > 0 {
        eprintln!(
            "sync {} {mailbox_name}: +{fetched} (full={full}, window={})",
            account.email,
            uids.len()
        );
    }

    store.set_folder_sync(folder_id, validity, newest_uid as i64)?;
    Ok((fetched, exists))
}

#[allow(clippy::too_many_arguments)]
fn parse_message(
    account_id: &str,
    folder_id: &str,
    mailbox: &str,
    uid: u32,
    unread: bool,
    fallback_date_ms: Option<i64>,
    raw: &[u8],
) -> Option<IncomingMessage> {
    let parser = MessageParser::new();
    let parsed = parser.parse(raw)?;

    let subject = parsed.subject().unwrap_or("(без темы)").to_string();
    let from = parsed
        .from()
        .and_then(|address| address.first())
        .map(|addr| {
            Person::new(
                addr.name().unwrap_or_default(),
                addr.address().unwrap_or_default(),
            )
        })
        .unwrap_or_else(|| Person::new("", "unknown@unknown"));

    let date = parsed
        .date()
        .map(|d| d.to_timestamp() * 1000)
        .or(fallback_date_ms)
        .unwrap_or(0);

    let mut attachments = Vec::new();
    for (index, part) in parsed.attachments().enumerate() {
        // Inline images referenced by Content-ID are part of the HTML body,
        // not files the user wants to save.
        let inline = part
            .content_disposition()
            .map(|disposition| disposition.ctype().eq_ignore_ascii_case("inline"))
            .unwrap_or(false);
        if inline && part.content_id().is_some() {
            continue;
        }

        let filename = part
            .attachment_name()
            .map(str::to_string)
            .unwrap_or_else(|| format!("attachment-{index}"));
        let mime = part
            .content_type()
            .and_then(|content_type| {
                content_type
                    .subtype()
                    .map(|subtype| format!("{}/{}", content_type.ctype(), subtype))
            })
            .unwrap_or_else(|| "application/octet-stream".to_string());
        attachments.push(IncomingAttachment {
            id: format!("{account_id}:{mailbox}:{uid}:att:{index}"),
            filename,
            mime,
            data: part.decoded().to_vec(),
        });
    }

    let raw_header = |name: &str| {
        parsed
            .headers()
            .get(name)
            .map(|header| String::from_utf8_lossy(header.raw_value()).trim().to_string())
            .filter(|value| !value.is_empty())
    };
    let list_unsubscribe = raw_header("List-Unsubscribe");
    let list_unsubscribe_post = raw_header("List-Unsubscribe-Post");

    let html = parsed.body_html(0).map(|c| c.to_string());
    let text = parsed
        .body_text(0)
        .map(|c| c.to_string())
        .filter(|t| !t.trim().is_empty())
        .or_else(|| html.as_deref().map(strip_tags))
        .unwrap_or_default();

    Some(IncomingMessage {
        id: format!("{account_id}:{mailbox}:{uid}"),
        account_id: account_id.to_string(),
        folder_id: folder_id.to_string(),
        mailbox: mailbox.to_string(),
        uid: uid as i64,
        thread_key: thread_key(&subject, parsed.message_id()),
        subject,
        from,
        to: people(parsed.to()),
        cc: people(parsed.cc()),
        body_text: text,
        body_html: html,
        date,
        unread,
        has_attachments: !attachments.is_empty(),
        message_id_header: parsed.message_id().map(str::to_string),
        remote_id: None,
        attachments,
        list_unsubscribe,
        list_unsubscribe_post,
    })
}

fn people(address: Option<mail_parser::AddressList<'_>>) -> Vec<Person> {
    let Some(address) = address else {
        return Vec::new();
    };
    address
        .mailboxes()
        .map(|mailbox| {
            Person::new(
                mailbox.name().unwrap_or_default(),
                mailbox.address().unwrap_or_default(),
            )
        })
        // A group name without an address ("all") is not a deliverable
        // recipient and shouldn't appear in the "кому" line.
        .filter(|p| !p.email.trim().is_empty())
        .collect()
}

/// Threading without a real References graph: replies share the normalized
/// subject, which is how most clients group them anyway.
pub(crate) fn thread_key(subject: &str, message_id: Option<&str>) -> String {
    let mut normalized = subject.trim().to_lowercase();
    loop {
        let trimmed = normalized.trim_start();
        let mut changed = false;
        for prefix in ["re:", "re[2]:", "re[3]:", "fwd:", "fw:", "aw:", "sv:", "答复:"] {
            if let Some(rest) = trimmed.strip_prefix(prefix) {
                normalized = rest.trim_start().to_string();
                changed = true;
                break;
            }
        }
        if !changed {
            break;
        }
    }
    let key = normalized.split_whitespace().collect::<Vec<_>>().join(" ");
    if key.is_empty() {
        message_id
            .map(|id| id.trim().to_string())
            .unwrap_or_else(|| format!("untitled-{}", chrono::Utc::now().timestamp_millis()))
    } else {
        key
    }
}

fn strip_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Builds the MIME message (text + attachments) shared by SMTP and Gmail.
fn build_email(input: &OutgoingMessage, account: &Account, require_recipients: bool) -> Result<Email> {
    let recipients = input
        .to
        .iter()
        .chain(input.cc.iter())
        .chain(input.bcc.iter())
        .filter(|address| !address.trim().is_empty())
        .count();
    if require_recipients && recipients == 0 {
        return Err(anyhow!("не указан получатель"));
    }

    let from = Mailbox::new(
        if account.name.trim().is_empty() {
            None
        } else {
            Some(account.name.clone())
        },
        account
            .email
            .parse()
            .map_err(|e| anyhow!("адрес отправителя: {e}"))?,
    );

    let mut builder = Email::builder().from(from).subject(input.subject.clone());

    // lettre refuses to build without any destination; drafts often have none
    // yet, so add a throwaway recipient and strip the header in build_draft_raw.
    if recipients == 0 {
        builder = builder.to("noctpost-draft@localhost".parse().map_err(|e| {
            anyhow!("служебный получатель черновика: {e}")
        })?);
    }

    for address in &input.to {
        if address.trim().is_empty() {
            continue;
        }
        builder = builder.to(address
            .parse()
            .map_err(|e| anyhow!("получатель {address}: {e}"))?);
    }
    for address in &input.cc {
        if address.trim().is_empty() {
            continue;
        }
        builder = builder.cc(address
            .parse()
            .map_err(|e| anyhow!("копия {address}: {e}"))?);
    }
    for address in &input.bcc {
        if address.trim().is_empty() {
            continue;
        }
        builder = builder.bcc(address
            .parse()
            .map_err(|e| anyhow!("скрытая копия {address}: {e}"))?);
    }

    let email = if input.attachments.is_empty() {
        builder
            .header(ContentType::TEXT_PLAIN)
            .body(input.body.clone())
    } else {
        let mut multipart = MultiPart::mixed().singlepart(
            SinglePart::builder()
                .header(ContentType::TEXT_PLAIN)
                .body(input.body.clone()),
        );
        for path in &input.attachments {
            let data = std::fs::read(path)
                .map_err(|e| anyhow!("вложение {path}: {e}"))?;
            let name = std::path::Path::new(path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("attachment")
                .to_string();
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            let content_type: ContentType = mime
                .to_string()
                .parse()
                .map_err(|e| anyhow!("MIME вложения: {e}"))?;
            multipart = multipart.singlepart(Attachment::new(name).body(data, content_type));
        }
        builder.multipart(multipart)
    }
    .map_err(|e| anyhow!("сборка письма: {e}"))?;

    Ok(email)
}

/// Raw RFC 5322 bytes, for Gmail's `messages.send`.
pub fn build_raw(input: &OutgoingMessage, account: &Account) -> Result<Vec<u8>> {
    Ok(build_email(input, account, true)?.formatted())
}

/// Raw draft bytes for IMAP APPEND / Gmail drafts. Unlike sending, a draft may
/// have no recipients yet.
pub fn build_draft_raw(
    input: &OutgoingMessage,
    account: &Account,
    draft_id: &str,
) -> Result<Vec<u8>> {
    let no_recipients = input
        .to
        .iter()
        .chain(input.cc.iter())
        .chain(input.bcc.iter())
        .all(|address| address.trim().is_empty());
    let mut raw = build_email(input, account, false)?.formatted();
    if no_recipients {
        let placeholder = b"To: noctpost-draft@localhost\r\n";
        if let Some(pos) = raw
            .windows(placeholder.len())
            .position(|window| window == placeholder)
        {
            raw.drain(pos..pos + placeholder.len());
        }
    }
    // Mark the copy so a later autosave can find and replace it without
    // keeping server-side state.
    if let Some(pos) = raw.windows(4).position(|window| window == b"\r\n\r\n") {
        // pos is the line break ending the last header; insert after it so the
        // new header stays on its own line.
        let header = format!("X-Noct-Draft: {draft_id}\r\n");
        raw.splice(pos + 2..pos + 2, header.into_bytes());
    }
    Ok(raw)
}

/// Sends a message over SMTP (implicit TLS) and returns nothing on success.
pub fn send_outgoing(input: &OutgoingMessage, account: &Account, password: &str) -> Result<()> {
    if account.smtp_security != "tls" {
        return Err(anyhow!(
            "пока поддерживается только SSL/TLS SMTP (smtp_security = {})",
            account.smtp_security
        ));
    }

    let email = build_email(input, account, true)?;

    let tls = TlsParameters::new(account.smtp_host.clone())
        .map_err(|e| anyhow!("TLS: {e}"))?;
    let mailer = SmtpTransport::builder_dangerous(account.smtp_host.as_str())
        .port(account.smtp_port as u16)
        .tls(Tls::Wrapper(tls))
        .credentials(Credentials::new(
            account.username.clone(),
            password.to_string(),
        ))
        .build();

    mailer
        .send(&email)
        .map_err(|e| anyhow!("SMTP: {e}"))?;
    Ok(())
}

/// Parses raw RFC 5322 bytes into the store. Used by Gmail, where the API
/// hands back the original message and IMAP-style UIDs do not exist.
#[allow(clippy::too_many_arguments)]
pub fn ingest_raw(
    store: &Store,
    account_id: &str,
    folder_id: &str,
    mailbox: &str,
    uid: u32,
    unread: bool,
    starred: bool,
    thread_key_override: Option<&str>,
    remote_id: Option<&str>,
    raw: &[u8],
) -> Option<String> {
    let mut incoming = parse_message(account_id, folder_id, mailbox, uid, unread, None, raw)?;
    if let Some(key) = thread_key_override {
        incoming.thread_key = key.to_string();
    }
    if let Some(remote) = remote_id {
        // Gmail has no IMAP UIDs; the provider id is the stable key.
        incoming.id = format!("{account_id}:gmail:{remote}");
        for (index, attachment) in incoming.attachments.iter_mut().enumerate() {
            attachment.id = format!("{}:att:{index}", incoming.id);
        }
        incoming.remote_id = Some(remote.to_string());
    }
    let thread_id = store.upsert_incoming(&incoming).ok();
    if starred {
        if let Some(thread_id) = &thread_id {
            let _ = store.set_thread_starred(thread_id, true);
        }
    }
    thread_id
}

pub fn wait_for_change(account: &Account, password: &str, timeout: std::time::Duration) -> Result<bool> {
    use imap::extensions::idle::WaitOutcome;
    let mut session = open_session(account, password)?;
    session.select("INBOX").context("выбор INBOX для IDLE")?;
    let outcome = session.idle()?.wait_with_timeout(timeout)?;
    session.logout().ok();
    Ok(matches!(outcome, WaitOutcome::MailboxChanged))
}

/// Looks for the server's Drafts mailbox: special-use flag first, then common
/// names. Returns `None` when no such folder exists yet.
fn find_drafts_mailbox(
    session: &mut imap::Session<native_tls::TlsStream<std::net::TcpStream>>,
) -> Option<String> {
    use imap::types::NameAttribute;
    if let Ok(names) = session.list(None, Some("*")) {
        for name in names.iter() {
            if name.attributes().iter().any(|attribute| {
                matches!(attribute, NameAttribute::Custom(value) if value.eq_ignore_ascii_case("\\Drafts"))
            }) {
                return Some(name.name().to_string());
            }
        }
        for name in names.iter() {
            let lower = name.name().to_lowercase();
            if lower == "drafts" || lower.ends_with("/drafts") || lower.ends_with(".drafts") {
                return Some(name.name().to_string());
            }
        }
    }
    None
}

/// SpaceWeb exposes only INBOX until a folder exists, so create the standard
/// `Drafts` mailbox on demand.
fn drafts_mailbox(
    session: &mut imap::Session<native_tls::TlsStream<std::net::TcpStream>>,
) -> Result<String> {
    if let Some(mailbox) = find_drafts_mailbox(session) {
        return Ok(mailbox);
    }
    if session.create("Drafts").is_ok() {
        return Ok("Drafts".to_string());
    }
    Err(anyhow!("не удалось найти или создать папку черновиков"))
}

/// Mirrors the server Drafts folder into the local store right after a draft
/// was saved or removed, so the «Черновики» view reflects it without waiting
/// for the next full folder pass.
pub fn sync_drafts(store: &Store, account: &Account, password: &str) -> Result<()> {
    let mut session = open_session(account, password)?;
    let Some(mailbox) = find_drafts_mailbox(&mut session) else {
        session.logout().ok();
        return Ok(());
    };
    let folder_id = store.upsert_folder(&account.id, &mailbox, FolderKind::Drafts, 3)?;
    let _ = sync_mailbox(&mut session, store, account, &mailbox, &folder_id, 100);
    session.logout().ok();
    Ok(())
}

fn drop_draft_copies(
    session: &mut imap::Session<native_tls::TlsStream<std::net::TcpStream>>,
    mailbox: &str,
    draft_id: &str,
) -> Result<()> {
    session.select(mailbox).context("выбор Drafts")?;
    let query = format!("HEADER X-Noct-Draft \"{draft_id}\"");
    let uids: Vec<String> = session
        .uid_search(query)
        .unwrap_or_default()
        .into_iter()
        .map(|uid| uid.to_string())
        .collect();
    if uids.is_empty() {
        return Ok(());
    }
    let set = uids.join(",");
    let _ = session.uid_store(&set, "+FLAGS (\\Deleted)");
    if session.uid_expunge(&set).is_err() {
        let _ = session.expunge();
    }
    Ok(())
}

/// Replaces the server-side copy of one draft (matched by `X-Noct-Draft`).
pub fn save_imap_draft(
    account: &Account,
    password: &str,
    input: &OutgoingMessage,
    draft_id: &str,
) -> Result<()> {
    let raw = build_draft_raw(input, account, draft_id)?;
    let mut session = open_session(account, password)?;
    let mailbox = drafts_mailbox(&mut session)?;
    drop_draft_copies(&mut session, &mailbox, draft_id)?;
    session
        .append_with_flags(mailbox.as_str(), raw.as_slice(), &[Flag::Draft])
        .context("append черновика")?;
    session.logout().ok();
    Ok(())
}

/// Removes the server-side copy when the draft is sent or discarded.
pub fn delete_imap_draft(account: &Account, password: &str, draft_id: &str) -> Result<()> {
    let mut session = open_session(account, password)?;
    let mailbox = drafts_mailbox(&mut session)?;
    drop_draft_copies(&mut session, &mailbox, draft_id)?;
    session.logout().ok();
    Ok(())
}

/// Marks messages as seen/unseen on the server, so other clients agree with
/// the local read state.
pub fn set_seen(
    account: &Account,
    password: &str,
    mailbox: &str,
    uids: &[u32],
    seen: bool,
) -> Result<()> {
    if uids.is_empty() || mailbox.is_empty() {
        return Ok(());
    }
    let mut session = open_session(account, password)?;
    session.select(mailbox).context("выбор папки для флагов")?;
    let set = uids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let operation = if seen {
        "+FLAGS (\\Seen)"
    } else {
        "-FLAGS (\\Seen)"
    };
    session.uid_store(&set, operation)?;
    session.logout().ok();
    Ok(())
}

/// Sets or clears the \Flagged (star) flag on the server.
pub fn set_flagged(
    account: &Account,
    password: &str,
    mailbox: &str,
    uids: &[u32],
    flagged: bool,
) -> Result<()> {
    if uids.is_empty() || mailbox.is_empty() {
        return Ok(());
    }
    let mut session = open_session(account, password)?;
    session.select(mailbox).context("выбор папки для флагов")?;
    let set = uids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let operation = if flagged {
        "+FLAGS (\\Flagged)"
    } else {
        "-FLAGS (\\Flagged)"
    };
    session.uid_store(&set, operation)?;
    session.logout().ok();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::FolderKind;

    #[test]
    fn draft_raw_marks_header_and_hides_placeholder() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_oauth_account("Me", "me@example.com").unwrap();
        let empty = OutgoingMessage {
            account_id: account.id.clone(),
            to: vec![],
            cc: vec![],
            bcc: vec![],
            subject: "Черновик".into(),
            body: "текст".into(),
            thread_id: None,
            attachments: vec![],
        };
        let raw = build_draft_raw(&empty, &account, "draft-42").unwrap();
        let text = String::from_utf8_lossy(&raw);
        assert!(text.contains("\r\nX-Noct-Draft: draft-42\r\n"));
        assert!(!text.contains("noctpost-draft@localhost"));

        let with_to = OutgoingMessage {
            to: vec!["ann@example.com".into()],
            ..empty
        };
        let raw2 = build_draft_raw(&with_to, &account, "draft-43").unwrap();
        let text2 = String::from_utf8_lossy(&raw2);
        assert!(text2.contains("ann@example.com"));
        assert!(text2.contains("\r\nX-Noct-Draft: draft-43\r\n"));
    }

    #[test]
    fn gmail_ingest_applies_starred_and_thread_key() {
        let store = Store::open_in_memory().unwrap();
        let account = store
            .add_oauth_account("Gmail", "me@example.com")
            .unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let raw = b"From: Ann <ann@example.com>\r\nSubject: Hi\r\nDate: Wed, 10 Dec 2026 10:00:00 +0000\r\nMessage-ID: <x@y>\r\n\r\nHello\r\n";

        let thread_id = ingest_raw(
            &store,
            &account.id,
            &folder,
            "GMAIL",
            0,
            false,
            true,
            Some("gmail-thread-1"),
            Some("gmail-msg-1"),
            raw,
        )
        .expect("ingested");

        let detail = store.get_thread(&thread_id).unwrap().unwrap();
        assert!(detail.thread.starred);
        assert_eq!(detail.messages.len(), 1);
        assert_eq!(detail.messages[0].subject, "Hi");
    }
}
