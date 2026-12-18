//! Gmail over OAuth 2.0 + Google REST API.
//!
//! The user consents in the system browser; a loopback redirect catches the
//! code. Tokens live in the same secret store as passwords, as JSON.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use noct_core::{Account, FolderKind, OutgoingMessage, Store, SyncReport};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Public desktop OAuth client. Can be overridden with `GOOGLE_CLIENT_ID`.
pub const DEFAULT_CLIENT_ID: &str =
    "518231149959-08fho2etfk74th748plbr315b3fbh53h.apps.googleusercontent.com";

/// Installed-app clients still have to send this on the token endpoint.
/// Set `GOOGLE_CLIENT_SECRET` to override.
pub const DEFAULT_CLIENT_SECRET: &str = env!("GOOGLE_CLIENT_SECRET");

static SYNCING: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static QUOTA_HIT: AtomicBool = AtomicBool::new(false);

struct SyncGuard(String);

impl Drop for SyncGuard {
    fn drop(&mut self) {
        if let Some(lock) = SYNCING.get() {
            if let Ok(mut set) = lock.lock() {
                set.remove(&self.0);
            }
        }
    }
}

fn acquire_sync(account_id: &str) -> Option<SyncGuard> {
    let lock = SYNCING.get_or_init(|| Mutex::new(HashSet::new()));
    let mut set = lock.lock().ok()?;
    if set.insert(account_id.to_string()) {
        Some(SyncGuard(account_id.to_string()))
    } else {
        None
    }
}

const SCOPES: &str = "https://www.googleapis.com/auth/gmail.modify \
                      https://www.googleapis.com/auth/gmail.send \
                      https://www.googleapis.com/auth/userinfo.email \
                      https://www.googleapis.com/auth/userinfo.profile";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub email: String,
    pub name: String,
    pub client_id: String,
}

/// Parsed OAuth tokens are cached in memory so the 15-second Gmail poll does
/// not read Keychain on every tick. Refreshes update both Keychain and cache.
static TOKEN_CACHE: OnceLock<Mutex<HashMap<String, Tokens>>> = OnceLock::new();

fn token_cache() -> &'static Mutex<HashMap<String, Tokens>> {
    TOKEN_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn token_key(email: &str) -> String {
    email.trim().to_lowercase()
}

pub fn evict_tokens(email: &str) {
    if let Ok(mut cache) = token_cache().lock() {
        cache.remove(&token_key(email));
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    expires_in: i64,
}

#[derive(Deserialize)]
struct UserInfo {
    #[serde(default)]
    email: String,
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MessageRef {
    id: String,
    #[serde(default)]
    thread_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MessageList {
    #[serde(default)]
    messages: Vec<MessageRef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FullMessage {
    id: String,
    thread_id: String,
    #[serde(default)]
    label_ids: Vec<String>,
    #[serde(default)]
    raw: Option<String>,
}

fn client_id() -> String {
    std::env::var("GOOGLE_CLIENT_ID").unwrap_or_else(|_| DEFAULT_CLIENT_ID.to_string())
}

fn client_secret() -> String {
    std::env::var("GOOGLE_CLIENT_SECRET").unwrap_or_else(|_| DEFAULT_CLIENT_SECRET.to_string())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn random_string(len: usize) -> String {
    use rand::distributions::Alphanumeric;
    use rand::Rng;
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn open_browser(url: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", "start", ""]);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");

    command.arg(url).spawn().context("открыть браузер")?;
    Ok(())
}

fn query_param(url: &str, key: &str) -> Option<String> {
    let query = url.split_once('?')?.1;
    for pair in query.split('&') {
        let Some((name, value)) = pair.split_once('=') else {
            continue;
        };
        if name == key {
            return urlencoding::decode(value).ok().map(|value| value.into_owned());
        }
    }
    None
}

/// Runs the loopback OAuth flow and returns fresh tokens.
pub fn authorize() -> Result<Tokens> {
    let client_id = client_id();
    let verifier = random_string(64);
    let challenge = pkce_challenge(&verifier);
    let state = random_string(24);

    let server = tiny_http::Server::http(("127.0.0.1", 0))
        .map_err(|e| anyhow!("локальный сервер OAuth: {e}"))?;
    let port = server
        .server_addr()
        .to_ip()
        .ok_or_else(|| anyhow!("не удалось определить порт"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}");

    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent&state={}",
        urlencoding::encode(&client_id),
        urlencoding::encode(&redirect_uri),
        urlencoding::encode(SCOPES),
        urlencoding::encode(&challenge),
        urlencoding::encode(&state),
    );
    open_browser(&auth_url)?;

    let mut code = None;
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    while std::time::Instant::now() < deadline {
        let request = server
            .recv_timeout(Duration::from_secs(2))
            .map_err(|e| anyhow!("ожидание ответа OAuth: {e}"))?;
        let Some(request) = request else {
            continue;
        };
        let url = request.url().to_string();
        if let Some(returned_state) = query_param(&url, "state") {
            if returned_state != state {
                let _ = request.respond(tiny_http::Response::from_string("state mismatch"));
                continue;
            }
        }
        if let Some(error) = query_param(&url, "error") {
            let _ = request.respond(tiny_http::Response::from_string(
                "Доступ не выдан, окно можно закрыть.",
            ));
            return Err(anyhow!("Google OAuth: {error}"));
        }
        if let Some(value) = query_param(&url, "code") {
            let _ = request.respond(tiny_http::Response::from_string(
                "<h3>noctpost подключён</h3><p>Окно можно закрыть.</p>",
            ));
            code = Some(value);
            break;
        }
        let _ = request.respond(tiny_http::Response::from_string("noctpost"));
    }

    let code = code.ok_or_else(|| anyhow!("вход не завершён (таймаут)"))?;

    let http = http_client();
    let secret = client_secret();
    let mut form = vec![
        ("client_id".to_string(), client_id.clone()),
        ("code".to_string(), code.clone()),
        ("code_verifier".to_string(), verifier.clone()),
        ("grant_type".to_string(), "authorization_code".to_string()),
        ("redirect_uri".to_string(), redirect_uri.clone()),
    ];
    if !secret.is_empty() {
        form.push(("client_secret".to_string(), secret));
    }
    let raw_response = http
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .context("обмен кода на токены")?;
    let status = raw_response.status();
    let text = raw_response.text().unwrap_or_default();
    if !status.is_success() {
        return Err(anyhow!("token endpoint {status}: {text}"));
    }
    let response: TokenResponse = serde_json::from_str(&text).context("разбор ответа токенов")?;

    let refresh_token = response
        .refresh_token
        .ok_or_else(|| anyhow!("Google не выдал refresh_token (нужен prompt=consent)"))?;

    let profile: UserInfo = http
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(&response.access_token)
        .send()
        .context("профиль Google")?
        .error_for_status()?
        .json()
        .context("разбор профиля")?;

    Ok(Tokens {
        access_token: response.access_token,
        refresh_token,
        expires_at: now_ms() + (response.expires_in - 60) * 1000,
        email: profile.email,
        name: profile.name,
        client_id,
    })
}

/// Persist freshly issued/refreshed OAuth tokens and update the memory cache.
pub fn remember_tokens(tokens: &Tokens) -> Result<()> {
    let raw = serde_json::to_string(tokens)?;
    crate::remember_password(&tokens.email, &raw).map_err(|e| anyhow!(e))?;
    if let Ok(mut cache) = token_cache().lock() {
        cache.insert(token_key(&tokens.email), tokens.clone());
    }
    Ok(())
}

fn save_tokens(tokens: &Tokens) -> Result<()> {
    remember_tokens(tokens)
}

pub fn load_tokens(account: &Account) -> Result<Tokens> {
    let key = token_key(&account.email);
    if let Ok(cache) = token_cache().lock() {
        if let Some(tokens) = cache.get(&key) {
            return Ok(tokens.clone());
        }
    }
    let raw = crate::password_for(&account.email).map_err(|e| anyhow!(e))?;
    let tokens: Tokens = serde_json::from_str(&raw).context("токены Gmail")?;
    if let Ok(mut cache) = token_cache().lock() {
        cache.insert(key, tokens.clone());
    }
    Ok(tokens)
}

fn refresh_tokens(tokens: &mut Tokens) -> Result<()> {
    let http = http_client();
    let secret = client_secret();
    let mut form = vec![
        ("client_id".to_string(), tokens.client_id.clone()),
        ("refresh_token".to_string(), tokens.refresh_token.clone()),
        ("grant_type".to_string(), "refresh_token".to_string()),
    ];
    if !secret.is_empty() {
        form.push(("client_secret".to_string(), secret));
    }
    let raw_response = http
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .context("обновление токена")?;
    let status = raw_response.status();
    let text = raw_response.text().unwrap_or_default();
    if !status.is_success() {
        return Err(anyhow!("refresh {status}: {text}"));
    }
    let response: TokenResponse = serde_json::from_str(&text).context("разбор refresh")?;

    tokens.access_token = response.access_token;
    tokens.expires_at = now_ms() + (response.expires_in - 60) * 1000;
    save_tokens(tokens)?;
    Ok(())
}

fn valid_tokens(account: &Account) -> Result<Tokens> {
    let mut tokens = load_tokens(account)?;
    if tokens.expires_at <= now_ms() {
        refresh_tokens(&mut tokens)?;
    }
    Ok(tokens)
}

/// One shared HTTP client: reusing pooled connections avoids a fresh TCP/TLS
/// handshake for every Gmail request.
fn http_client() -> &'static reqwest::blocking::Client {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::blocking::Client::new())
    })
}

fn api<T: DeserializeOwned>(
    tokens: &mut Tokens,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<T> {
    let http = http_client();
    let url = format!("https://gmail.googleapis.com/gmail/v1/users/me{path}");

    let mut attempt = 0;
    loop {
        let mut request = http
            .request(method.clone(), &url)
            .bearer_auth(&tokens.access_token);
        if let Some(body) = &body {
            request = request.json(body);
        }
        let response = request.send().context("запрос Gmail")?;
        if response.status().as_u16() == 401 && attempt == 0 {
            refresh_tokens(tokens)?;
            attempt += 1;
            continue;
        }
        if !response.status().is_success() {
            let status = response.status();
            let text = response.text().unwrap_or_default();
            return Err(anyhow!("Gmail {path}: {status} {text}"));
        }
        return response.json().context("разбор ответа Gmail");
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    #[serde(default)]
    history_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryResponse {
    #[serde(default)]
    history: Vec<HistoryEntry>,
    #[serde(default)]
    history_id: String,
    #[serde(default)]
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryEntry {
    #[serde(default)]
    messages_added: Vec<HistoryMessageAdded>,
    #[serde(default)]
    labels_added: Vec<HistoryLabelChange>,
    #[serde(default)]
    labels_removed: Vec<HistoryLabelChange>,
    #[serde(default)]
    messages_deleted: Vec<HistoryMessageAdded>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryMessageAdded {
    message: MessageRef,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryLabelChange {
    message: MessageRef,
}

fn profile(tokens: &mut Tokens) -> Result<Profile> {
    api(tokens, reqwest::Method::GET, "/profile", None)
}

fn list_by_label(tokens: &mut Tokens, label: &str, limit: usize) -> Result<Vec<MessageRef>> {
    let list: MessageList = api(
        tokens,
        reqwest::Method::GET,
        &format!("/messages?labelIds={label}&maxResults={limit}"),
        None,
    )?;
    Ok(list.messages)
}

fn list_by_query(tokens: &mut Tokens, query: &str, limit: usize) -> Result<Vec<MessageRef>> {
    let list: MessageList = api(
        tokens,
        reqwest::Method::GET,
        &format!(
            "/messages?q={}&maxResults={limit}",
            urlencoding::encode(query)
        ),
        None,
    )?;
    Ok(list.messages)
}

fn full_message(tokens: &mut Tokens, id: &str) -> Result<FullMessage> {
    api(
        tokens,
        reqwest::Method::GET,
        &format!("/messages/{id}?format=raw"),
        None,
    )
}

fn batch_labels(
    tokens: &mut Tokens,
    ids: &[String],
    add: &[&str],
    remove: &[&str],
) -> Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let body = serde_json::json!({
        "ids": ids,
        "addLabelIds": add,
        "removeLabelIds": remove,
    });
    let _: serde_json::Value = api(
        tokens,
        reqwest::Method::POST,
        "/messages/batchModify",
        Some(body),
    )?;
    Ok(())
}

fn trash_messages(tokens: &mut Tokens, ids: &[String]) -> Result<()> {
    for id in ids {
        let _: serde_json::Value = api(
            tokens,
            reqwest::Method::POST,
            &format!("/messages/{id}/trash"),
            None,
        )?;
    }
    Ok(())
}

fn untrash_messages(tokens: &mut Tokens, ids: &[String]) -> Result<()> {
    for id in ids {
        // Untrashing a message that is not in the trash answers 400; undo must
        // still put it back into the inbox afterwards.
        let result: Result<serde_json::Value> = api(
            tokens,
            reqwest::Method::POST,
            &format!("/messages/{id}/untrash"),
            None,
        );
        let _ = result;
    }
    Ok(())
}

fn remote_ids(store: &Store, account_id: &str, thread_ids: &[String]) -> Result<Vec<String>> {
    let refs = store.message_refs(thread_ids)?;
    Ok(refs
        .into_iter()
        .filter(|(account, _, _, remote)| account == account_id && remote.is_some())
        .filter_map(|(_, _, _, remote)| remote)
        .collect())
}

fn folder_for_labels(store: &Store, account: &Account) -> HashMap<String, (String, FolderKind)> {
    let mut map = HashMap::new();
    for (name, kind) in [
        ("INBOX", FolderKind::Inbox),
        ("SENT", FolderKind::Sent),
        ("SPAM", FolderKind::Spam),
        ("TRASH", FolderKind::Trash),
        ("DRAFT", FolderKind::Drafts),
        ("ARCHIVE", FolderKind::Archive),
    ] {
        if let Ok(id) = store.upsert_folder(&account.id, name, kind, 0) {
            map.insert(name.to_string(), (id, kind));
        }
    }
    map
}

fn ingest_full(
    store: &Store,
    account: &Account,
    folders: &HashMap<String, (String, FolderKind)>,
    folder_name: &str,
    full: FullMessage,
) -> Option<String> {
    let folder = match folders.get(folder_name) {
        Some((id, _)) => id.clone(),
        None => return None,
    };
    let raw_len = full.raw.as_deref().map(str::len).unwrap_or(0);
    let Some(raw) = full.raw else { return None };
    let bytes = URL_SAFE_NO_PAD
        .decode(raw.as_bytes())
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(raw.as_bytes()))
        .or_else(|_| base64::engine::general_purpose::STANDARD.decode(raw.as_bytes()))
        .unwrap_or_default();
    if bytes.is_empty() {
        eprintln!("gmail decode {}: empty (raw len {raw_len})", full.id);
        return None;
    }

    let unread = full.label_ids.iter().any(|label| label == "UNREAD");
    let starred = full.label_ids.iter().any(|label| label == "STARRED");
    let thread_key = if full.thread_id.is_empty() {
        None
    } else {
        Some(full.thread_id.as_str())
    };

    noct_core::mail::ingest_raw(
        store,
        &account.id,
        &folder,
        "GMAIL",
        0,
        unread,
        starred,
        thread_key,
        Some(full.id.as_str()),
        &bytes,
    )
}

fn pick_folder(labels: &[String]) -> &'static str {
    if labels.iter().any(|label| label == "SENT") {
        "SENT"
    } else if labels.iter().any(|label| label == "SPAM") {
        "SPAM"
    } else if labels.iter().any(|label| label == "TRASH") {
        "TRASH"
    } else if labels.iter().any(|label| label == "DRAFT") {
        "DRAFT"
    } else if labels.iter().any(|label| label == "INBOX") {
        "INBOX"
    } else {
        "ARCHIVE"
    }
}

fn ingest(
    tokens: &mut Tokens,
    store: &Store,
    account: &Account,
    folders: &HashMap<String, (String, FolderKind)>,
    folder_name: &str,
    id: &str,
) -> Option<String> {
    let mut full = match full_message(tokens, id) {
        Ok(full) => full,
        Err(error) => {
            if error.to_string().contains("Quota exceeded") {
                std::thread::sleep(std::time::Duration::from_secs(62));
                match full_message(tokens, id) {
                    Ok(full) => full,
                    Err(second) => {
                        eprintln!("gmail get {id}: {second}");
                        QUOTA_HIT.store(true, Ordering::Relaxed);
                        return None;
                    }
                }
            } else {
                eprintln!("gmail get {id}: {error}");
                return None;
            }
        }
    };
    if full.id.is_empty() {
        full.id = id.to_string();
    }
    ingest_full(store, account, folders, folder_name, full)
}

fn sync_full(
    tokens: &mut Tokens,
    store: &Store,
    account: &Account,
    folders: &HashMap<String, (String, FolderKind)>,
) -> Result<i64> {
    let mut fetched = 0i64;

    for (label, folder, limit) in [
        ("INBOX", "INBOX", 10usize),
        ("SENT", "SENT", 6),
        ("SPAM", "SPAM", 4),
        ("TRASH", "TRASH", 3),
        ("DRAFT", "DRAFT", 2),
    ] {
        match list_by_label(tokens, label, limit) {
            Ok(refs) => {
                for item in refs {
                    if ingest(tokens, store, account, folders, folder, &item.id).is_some() {
                        fetched += 1;
                    }
                    // Gmail counts each get against a per-minute query budget.
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
            }
            Err(error) => eprintln!("gmail list {label}: {error}"),
        }
    }

    // Archived mail: not in the inbox and not in the other special folders.
    if let Ok(refs) = list_by_query(
        tokens,
        "-in:inbox -in:sent -in:trash -in:spam -in:draft",
        10,
    ) {
        for item in refs {
            if ingest(tokens, store, account, folders, "ARCHIVE", &item.id).is_some() {
                fetched += 1;
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
        }
    }

    Ok(fetched)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MinimalMessage {
    #[serde(default)]
    label_ids: Vec<String>,
}

/// Label-only Gmail change: update folder/flags locally without pulling the
/// full raw message and its attachments again.
fn refresh_labels(
    tokens: &mut Tokens,
    store: &Store,
    account: &Account,
    folders: &HashMap<String, (String, FolderKind)>,
    id: &str,
) -> bool {
    let Ok(meta) = api::<MinimalMessage>(
        tokens,
        reqwest::Method::GET,
        &format!("/messages/{id}?format=minimal"),
        None,
    ) else {
        return false;
    };
    let folder = pick_folder(&meta.label_ids);
    let Some((folder_id, _)) = folders.get(folder) else {
        return false;
    };
    let unread = meta.label_ids.iter().any(|label| label == "UNREAD");
    let starred = meta.label_ids.iter().any(|label| label == "STARRED");
    store
        .update_remote_metadata(&account.id, id, folder_id, folder, unread, starred)
        .unwrap_or(false)
}

fn sync_incremental(
    tokens: &mut Tokens,
    store: &Store,
    account: &Account,
    folders: &HashMap<String, (String, FolderKind)>,
    start_history: &str,
) -> Result<Option<i64>> {
    let mut added_ids: Vec<String> = Vec::new();
    let mut touched_ids: Vec<String> = Vec::new();
    let mut deleted: Vec<String> = Vec::new();
    let mut page_token: Option<String> = None;
    let mut latest_history = String::new();
    loop {
        let path = match &page_token {
            Some(token) => format!(
                "/history?startHistoryId={start_history}&maxResults=100&pageToken={token}"
            ),
            None => format!("/history?startHistoryId={start_history}&maxResults=100"),
        };
        let response = match api::<HistoryResponse>(tokens, reqwest::Method::GET, &path, None) {
            Ok(response) => response,
            // Only an expired/unknown history cursor asks for a full pass.
            // Transient network and quota errors must not trigger one.
            Err(error) if error.to_string().contains(": 404") => return Ok(None),
            Err(error) => return Err(error),
        };
        for entry in response.history {
            for added in entry.messages_added {
                added_ids.push(added.message.id);
            }
            for change in entry.labels_added {
                touched_ids.push(change.message.id);
            }
            for change in entry.labels_removed {
                touched_ids.push(change.message.id);
            }
            for gone in entry.messages_deleted {
                deleted.push(gone.message.id);
            }
        }
        if !response.history_id.is_empty() {
            latest_history = response.history_id;
        }
        match response.next_page_token {
            Some(token) if !token.is_empty() => page_token = Some(token),
            _ => break,
        }
    }

    if !deleted.is_empty() {
        let _ = store.delete_messages_by_remote(&account.id, &deleted);
    }

    // Existing messages that only changed labels are refreshed from the
    // minimal representation; unknown ids still need a full fetch.
    for id in touched_ids {
        if !refresh_labels(tokens, store, account, folders, &id) {
            added_ids.push(id);
        }
    }

    let mut seen = std::collections::HashSet::new();
    let mut fetched = 0i64;
    for id in added_ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        // One fetch decides the folder, body and flags.
        let full = match full_message(tokens, &id) {
            Ok(full) => full,
            Err(_) => continue,
        };
        let folder = pick_folder(&full.label_ids);
        if ingest_full(store, account, folders, folder, full).is_some() {
            fetched += 1;
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
    }

    if !latest_history.is_empty() {
        store.set_gmail_history(&account.id, &latest_history)?;
    }
    Ok(Some(fetched))
}

/// Pulls Gmail into the local store: a full labeled pass once, then history.
pub fn sync_account(store: &Store, account: &Account) -> Result<SyncReport> {
    let Some(_guard) = acquire_sync(&account.id) else {
        return Ok(SyncReport {
            account_id: account.id.clone(),
            email: account.email.clone(),
            fetched: 0,
            inbox_total: 0,
            folders: 0,
            error: None,
        });
    };
    QUOTA_HIT.store(false, Ordering::Relaxed);

    let mut tokens = valid_tokens(account)?;
    let folders = folder_for_labels(store, account);

    let history = store.gmail_history(&account.id)?;
    let fetched = match history {
        Some(start) => match sync_incremental(&mut tokens, store, account, &folders, &start)? {
            Some(fetched) => fetched,
            None => {
                // The old cursor expired: rebuild the window and remember the
                // fresh one, otherwise every cycle would start with a 404.
                let fetched = sync_full(&mut tokens, store, account, &folders)?;
                if !QUOTA_HIT.load(Ordering::Relaxed) {
                    if let Ok(fresh) = profile(&mut tokens) {
                        if !fresh.history_id.is_empty() {
                            store.set_gmail_history(&account.id, &fresh.history_id)?;
                        }
                    }
                }
                fetched
            }
        },
        None => {
            // Only the first pass needs the profile: it seeds the history cursor.
            let profile = profile(&mut tokens)?;
            let fetched = sync_full(&mut tokens, store, account, &folders)?;
            if !QUOTA_HIT.load(Ordering::Relaxed)
                && !profile.history_id.is_empty()
                && store.gmail_history(&account.id)?.is_none()
            {
                store.set_gmail_history(&account.id, &profile.history_id)?;
            }
            fetched
        }
    };

    if QUOTA_HIT.load(Ordering::Relaxed) {
        store.set_last_sync(&account.id, now_ms())?;
        return Ok(SyncReport {
            account_id: account.id.clone(),
            email: account.email.clone(),
            fetched,
            inbox_total: 0,
            folders: folders.len() as i64,
            error: Some("квота Gmail: синхронизация продолжится позже".to_string()),
        });
    }

    store.set_last_sync(&account.id, now_ms())?;

    let inbox_total = store
        .folder_uids(&account.id, "GMAIL")
        .map(|uids| uids.len() as i64)
        .unwrap_or(0);

    Ok(SyncReport {
        account_id: account.id.clone(),
        email: account.email.clone(),
        fetched,
        inbox_total,
        folders: folders.len() as i64,
        error: None,
    })
}

#[derive(Deserialize)]
struct SentRef {
    id: String,
}

pub fn send(store: &Store, account: &Account, input: &OutgoingMessage) -> Result<String> {
    let mut tokens = valid_tokens(account)?;
    let raw = noct_core::mail::build_raw(input, account)?;
    let encoded = URL_SAFE_NO_PAD.encode(raw);
    let body = serde_json::json!({ "raw": encoded });
    let sent: SentRef = api(
        &mut tokens,
        reqwest::Method::POST,
        "/messages/send",
        Some(body),
    )?;

    // Store the copy that actually exists in Gmail: this keeps one thread and
    // avoids a duplicate when the next history sync sees the SENT message.
    let folders = folder_for_labels(store, account);
    if let Ok(full) = full_message(&mut tokens, &sent.id) {
        if let Some(thread_id) = ingest_full(store, account, &folders, "SENT", full) {
            return Ok(thread_id);
        }
    }

    // The mail is already sent; never fail the UI because the copy could not
    // be read back. Fall back to a local record.
    store.record_outgoing(account, input, now_ms())
}

#[derive(Deserialize)]
struct DraftRef {
    id: String,
}

fn delete_api(tokens: &mut Tokens, path: &str) -> Result<()> {
    let http = http_client();
    let url = format!("https://gmail.googleapis.com/gmail/v1/users/me{path}");
    let mut attempt = 0;
    loop {
        let response = http
            .delete(&url)
            .bearer_auth(&tokens.access_token)
            .send()
            .context("запрос Gmail")?;
        if response.status().as_u16() == 401 && attempt == 0 {
            refresh_tokens(tokens)?;
            attempt += 1;
            continue;
        }
        if !response.status().is_success() {
            let status = response.status();
            let text = response.text().unwrap_or_default();
            return Err(anyhow!("Gmail {path}: {status} {text}"));
        }
        return Ok(());
    }
}

/// Creates or updates the Gmail draft behind a local composer draft.
pub fn save_draft(
    store: &Store,
    account: &Account,
    input: &OutgoingMessage,
    draft_id: &str,
) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let raw = noct_core::mail::build_draft_raw(input, account, draft_id)?;
    let encoded = URL_SAFE_NO_PAD.encode(raw);
    let body = serde_json::json!({ "message": { "raw": encoded } });

    if let Some(remote) = store.draft_remote(&account.id, draft_id)? {
        if api::<DraftRef>(
            &mut tokens,
            reqwest::Method::PUT,
            &format!("/drafts/{remote}"),
            Some(body.clone()),
        )
        .is_ok()
        {
            return Ok(());
        }
        // The draft was removed in another client: fall through to create it.
        let _ = store.delete_draft_remote(&account.id, draft_id);
    }

    let created: DraftRef = api(&mut tokens, reqwest::Method::POST, "/drafts", Some(body))?;
    store.set_draft_remote(&account.id, draft_id, &created.id)?;
    Ok(())
}

pub fn delete_draft(store: &Store, account: &Account, draft_id: &str) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    if let Some(remote) = store.draft_remote(&account.id, draft_id)? {
        match delete_api(&mut tokens, &format!("/drafts/{remote}")) {
            Ok(()) => {}
            Err(error) if error.to_string().contains(": 404") => {}
            Err(error) => return Err(error),
        }
        store.delete_draft_remote(&account.id, draft_id)?;
    }
    Ok(())
}

pub fn set_labels(
    store: &Store,
    account: &Account,
    thread_ids: &[String],
    add: &[&str],
    remove: &[&str],
) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    batch_labels(&mut tokens, &ids, add, remove)
}

pub fn archive(store: &Store, account: &Account, thread_ids: &[String]) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    batch_labels(&mut tokens, &ids, &[], &["INBOX"])
}

pub fn unarchive(store: &Store, account: &Account, thread_ids: &[String]) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    batch_labels(&mut tokens, &ids, &["INBOX"], &[])
}

pub fn trash(store: &Store, account: &Account, thread_ids: &[String]) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    trash_messages(&mut tokens, &ids)
}

pub fn untrash(store: &Store, account: &Account, thread_ids: &[String]) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    untrash_messages(&mut tokens, &ids)
}

/// Undo for Gmail: untrash and put the conversation back into the inbox.
pub fn restore(store: &Store, account: &Account, thread_ids: &[String]) -> Result<()> {
    let mut tokens = valid_tokens(account)?;
    let ids = remote_ids(store, &account.id, thread_ids)?;
    untrash_messages(&mut tokens, &ids)?;
    batch_labels(&mut tokens, &ids, &["INBOX"], &[])
}
