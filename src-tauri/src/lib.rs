use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use noct_core::{
    Account, Bootstrap, NewAccount, NewRule, OutgoingMessage, Rule, SearchHit, Store, SyncReport,
    PersonSuggestion, ThreadDetail, ThreadFilter, ThreadSummary,
};
mod gmail;

use tauri::{Emitter, Manager, State};

/// Keychain service name. Passwords live here, never in the database.
const KEYCHAIN_SERVICE: &str = "dev.noctpost.app";

struct AppState {
    store: Arc<Store>,
    /// Background mail check interval in seconds; 0 means manual only.
    sync_interval: Arc<AtomicU64>,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Dev-only escape hatch: when `NOCTPOST_SECRETS_FILE` points to a 0600 JSON
/// file of `email -> password`, reads come from there and the macOS Keychain
/// stops asking for permission after every rebuild. Release builds keep using
/// the Keychain.
fn dev_secrets_path() -> Option<std::path::PathBuf> {
    if let Ok(path) = std::env::var("NOCTPOST_SECRETS_FILE") {
        return Some(path.into());
    }
    // Debug builds pick the local vault automatically, so a rebuild never
    // triggers the macOS Keychain prompt.
    if cfg!(debug_assertions) {
        if let Some(home) = std::env::var_os("HOME") {
            let path = std::path::PathBuf::from(home).join(".config/noctpost/secrets.json");
            if path.exists() {
                return Some(path);
            }
        }
    }
    None
}

fn dev_secrets() -> std::collections::HashMap<String, String> {
    dev_secrets_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

/// All passwords live in one keychain item, so macOS asks once instead of
/// once per account. Legacy per-account items are migrated on first read.
const KEYCHAIN_VAULT: &str = "__noctpost_accounts__";

fn read_keychain_vault() -> std::collections::HashMap<String, String> {
    secret_entry(KEYCHAIN_VAULT)
        .and_then(|entry| entry.get_password().map_err(err))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_keychain_vault(map: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let raw = serde_json::to_string(map).map_err(err)?;
    secret_entry(KEYCHAIN_VAULT)?
        .set_password(&raw)
        .map_err(err)
}

fn password_for(email: &str) -> Result<String, String> {
    if let Some(password) = dev_secrets().get(email) {
        return Ok(password.clone());
    }

    let mut vault = read_keychain_vault();
    if let Some(password) = vault.get(email) {
        return Ok(password.clone());
    }

    let legacy = secret_entry(email)?.get_password().map_err(err)?;
    vault.insert(email.to_string(), legacy.clone());
    write_keychain_vault(&vault)?;
    if let Ok(entry) = secret_entry(email) {
        let _ = entry.delete_credential();
    }
    Ok(legacy)
}

fn forget_password(email: &str) {
    gmail::evict_tokens(email);
    let mut vault = read_keychain_vault();
    if vault.remove(email).is_some() {
        let _ = write_keychain_vault(&vault);
    }
    if let Ok(entry) = secret_entry(email) {
        let _ = entry.delete_credential();
    }
}

fn remember_password(email: &str, password: &str) -> Result<(), String> {
    gmail::evict_tokens(email);
    let mut vault = read_keychain_vault();
    vault.insert(email.to_string(), password.to_string());
    write_keychain_vault(&vault)?;
    if let Ok(entry) = secret_entry(email) {
        let _ = entry.delete_credential();
    }
    if let Some(path) = dev_secrets_path() {
        let mut map = dev_secrets();
        map.insert(email.to_string(), password.to_string());
        if let Ok(raw) = serde_json::to_string_pretty(&map) {
            let _ = std::fs::write(&path, raw);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
    }
    Ok(())
}

fn secret_entry(email: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, email).map_err(err)
}


/// Best-effort: mirror the local read state to the server so other clients
/// (and the next sync) agree with us.

/// Every Gmail account touched by the threads, without duplicates.
fn gmail_accounts_for(store: &Store, thread_ids: &[String]) -> Result<Vec<Account>, ()> {
    let refs = store.message_refs(thread_ids).map_err(|_| ())?;
    let mut seen = std::collections::HashSet::new();
    let mut accounts = Vec::new();
    for (account_id, _, _, _) in refs {
        if !seen.insert(account_id.clone()) {
            continue;
        }
        if let Ok(Some(account)) = store.get_account(&account_id) {
            if account.provider == "gmail" {
                accounts.push(account);
            }
        }
    }
    Ok(accounts)
}

/// Mirror archive/trash/inbox moves to every affected Gmail account.
fn push_move(store: Arc<Store>, thread_ids: Vec<String>, kind: String) {
    std::thread::spawn(move || {
        let Ok(accounts) = gmail_accounts_for(&store, &thread_ids) else {
            return;
        };
        for account in accounts {
            let _ = match kind.as_str() {
                "archive" => gmail::archive(&store, &account, &thread_ids),
                "trash" => gmail::trash(&store, &account, &thread_ids),
                "inbox" => gmail::unarchive(&store, &account, &thread_ids),
                _ => Ok(()),
            };
        }
    });
}

/// Mirror an undo to every affected Gmail account.
fn push_restore(store: Arc<Store>, thread_ids: Vec<String>) {
    std::thread::spawn(move || {
        let Ok(accounts) = gmail_accounts_for(&store, &thread_ids) else {
            return;
        };
        for account in accounts {
            let _ = gmail::restore(&store, &account, &thread_ids);
        }
    });
}

/// Restore each thread to the archived/trashed combination it had before undo.
fn push_restore_flags(store: Arc<Store>, states: Vec<(String, bool, bool)>) {
    std::thread::spawn(move || {
        let mut groups: std::collections::HashMap<(String, bool, bool), Vec<String>> =
            std::collections::HashMap::new();
        for (thread_id, archived, trashed) in states {
            let ids = vec![thread_id.clone()];
            let Ok(accounts) = gmail_accounts_for(&store, &ids) else {
                continue;
            };
            for account in accounts {
                groups
                    .entry((account.id.clone(), archived, trashed))
                    .or_default()
                    .push(thread_id.clone());
            }
        }

        for ((account_id, archived, trashed), ids) in groups {
            let Ok(Some(account)) = store.get_account(&account_id) else {
                continue;
            };
            if trashed {
                let _ = gmail::trash(&store, &account, &ids);
            } else {
                let _ = gmail::untrash(&store, &account, &ids);
                if archived {
                    let _ = gmail::archive(&store, &account, &ids);
                } else {
                    let _ = gmail::unarchive(&store, &account, &ids);
                }
            }
        }
    });
}

fn push_flags(store: Arc<Store>, thread_ids: Vec<String>, kind: FlagKind, value: bool) {
    std::thread::spawn(move || {
        let refs = match store.message_refs(&thread_ids) {
            Ok(refs) => refs,
            Err(_) => return,
        };

        let mut gmail_accounts = std::collections::HashSet::new();
        let mut groups: std::collections::HashMap<(String, String), Vec<u32>> =
            std::collections::HashMap::new();
        for (account_id, mailbox, uid, _remote) in refs {
            match store.get_account(&account_id) {
                Ok(Some(account)) if account.provider == "gmail" => {
                    gmail_accounts.insert(account_id);
                }
                Ok(Some(_)) => {
                    groups
                        .entry((account_id, mailbox))
                        .or_default()
                        .push(uid as u32);
                }
                _ => {}
            }
        }

        let (add, remove): (&[&str], &[&str]) = match (kind, value) {
            (FlagKind::Seen, true) => (&[], &["UNREAD"]),
            (FlagKind::Seen, false) => (&["UNREAD"], &[]),
            (FlagKind::Flagged, true) => (&["STARRED"], &[]),
            (FlagKind::Flagged, false) => (&[], &["STARRED"]),
        };
        for account_id in gmail_accounts {
            let Ok(Some(account)) = store.get_account(&account_id) else {
                continue;
            };
            let _ = gmail::set_labels(&store, &account, &thread_ids, add, remove);
        }

        for ((account_id, mailbox), uids) in groups {
            let Ok(Some(account)) = store.get_account(&account_id) else {
                continue;
            };
            let Ok(password) = password_for(&account.email) else {
                continue;
            };
            let _ = match kind {
                FlagKind::Seen => {
                    noct_core::mail::set_seen(&account, &password, &mailbox, &uids, value)
                }
                FlagKind::Flagged => {
                    noct_core::mail::set_flagged(&account, &password, &mailbox, &uids, value)
                }
            };
        }
    });
}

#[derive(Clone, Copy)]
enum FlagKind {
    Seen,
    Flagged,
}

#[tauri::command]
async fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    state.store.bootstrap().map_err(err)
}

#[tauri::command]
async fn list_threads(
    state: State<'_, AppState>,
    filter: ThreadFilter,
) -> Result<Vec<ThreadSummary>, String> {
    state.store.list_threads(&filter).map_err(err)
}

#[tauri::command]
async fn get_thread(
    state: State<'_, AppState>,
    thread_id: String,
) -> Result<Option<ThreadDetail>, String> {
    state.store.get_thread(&thread_id).map_err(err)
}

#[tauri::command]
async fn get_thread_headers(
    state: State<'_, AppState>,
    thread_id: String,
) -> Result<Option<ThreadDetail>, String> {
    state.store.get_thread_headers(&thread_id).map_err(err)
}

#[tauri::command]
async fn get_message_bodies(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<Vec<noct_core::MessageBody>, String> {
    state.store.message_bodies(&ids).map_err(err)
}

#[tauri::command]
async fn search_mail(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<SearchHit>, String> {
    state
        .store
        .search(&query, limit.unwrap_or(60))
        .map_err(err)
}

#[tauri::command]
async fn set_thread_read(
    state: State<'_, AppState>,
    thread_id: String,
    read: bool,
) -> Result<(), String> {
    state
        .store
        .set_thread_read(&thread_id, read)
        .map_err(err)?;
    push_flags(state.store.clone(), vec![thread_id], FlagKind::Seen, read);
    Ok(())
}

#[tauri::command]
async fn set_threads_read(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
    read: bool,
) -> Result<(), String> {
    state
        .store
        .set_threads_read(&thread_ids, read)
        .map_err(err)?;
    push_flags(state.store.clone(), thread_ids, FlagKind::Seen, read);
    Ok(())
}

#[tauri::command]
async fn star_threads(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
    starred: bool,
) -> Result<(), String> {
    state
        .store
        .star_threads(&thread_ids, starred)
        .map_err(err)?;
    push_flags(state.store.clone(), thread_ids, FlagKind::Flagged, starred);
    Ok(())
}

#[tauri::command]
async fn move_threads(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
    target_kind: String,
) -> Result<(), String> {
    state
        .store
        .move_threads(&thread_ids, &target_kind)
        .map_err(err)?;
    push_move(state.store.clone(), thread_ids, target_kind);
    Ok(())
}

#[tauri::command]
async fn snooze_threads(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
    until: i64,
) -> Result<(), String> {
    state
        .store
        .snooze_threads(&thread_ids, until)
        .map_err(err)
}

#[tauri::command]
async fn unsnooze_threads(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
) -> Result<(), String> {
    state.store.unsnooze_threads(&thread_ids).map_err(err)
}

#[tauri::command]
async fn toggle_star(state: State<'_, AppState>, thread_id: String) -> Result<bool, String> {
    let starred = state.store.toggle_star(&thread_id).map_err(err)?;
    push_flags(
        state.store.clone(),
        vec![thread_id],
        FlagKind::Flagged,
        starred,
    );
    Ok(starred)
}

#[tauri::command]
async fn move_thread(
    state: State<'_, AppState>,
    thread_id: String,
    target_kind: String,
) -> Result<(), String> {
    state
        .store
        .move_thread(&thread_id, &target_kind)
        .map_err(err)?;
    push_move(state.store.clone(), vec![thread_id], target_kind);
    Ok(())
}

#[tauri::command]
async fn unread_total(state: State<'_, AppState>) -> Result<i64, String> {
    state.store.unread_total().map_err(err)
}

/// Validates credentials against the real server, stores the account and puts
/// the password into the system keychain.
#[tauri::command]
async fn add_account(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: NewAccount,
) -> Result<Account, String> {
    let probe = input.clone();
    tauri::async_runtime::spawn_blocking(move || noct_core::mail::verify_login(&probe))
        .await
        .map_err(err)?
        .map_err(|e| format!("IMAP: {e}"))?;

    let store = state.store.clone();
    let account = store.add_account(&input).map_err(err)?;
    remember_password(&account.email, &input.password)?;
    spawn_account_watcher(app, store, account.clone());
    Ok(account)
}

#[tauri::command]
async fn set_account_password(
    state: State<'_, AppState>,
    account_id: String,
    password: String,
) -> Result<(), String> {
    let account = state
        .store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if account.provider == "gmail" {
        return Err("Gmail подключается через OAuth, пароль не нужен".to_string());
    }
    let probe = NewAccount {
        name: account.name.clone(),
        email: account.email.clone(),
        password: password.clone(),
        username: Some(account.username.clone()),
        imap_host: account.imap_host.clone(),
        imap_port: account.imap_port,
        imap_security: account.imap_security.clone(),
        smtp_host: account.smtp_host.clone(),
        smtp_port: account.smtp_port,
        smtp_security: account.smtp_security.clone(),
    };
    tauri::async_runtime::spawn_blocking(move || noct_core::mail::verify_login(&probe))
        .await
        .map_err(err)?
        .map_err(|e| format!("IMAP: {e}"))?;
    remember_password(&account.email, &password)?;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountSettingsInput {
    name: String,
    username: Option<String>,
    imap_host: String,
    imap_port: i64,
    smtp_host: String,
    smtp_port: i64,
    password: Option<String>,
}

#[tauri::command]
async fn update_account(
    state: State<'_, AppState>,
    account_id: String,
    input: AccountSettingsInput,
) -> Result<Account, String> {
    let account = state
        .store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if account.provider == "gmail" {
        return Err("Gmail настраивается через OAuth".to_string());
    }

    let new_password = input
        .password
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let password = match new_password.clone() {
        Some(password) => password,
        None => password_for(&account.email)
            .map_err(|_| "Сначала задайте пароль для этого аккаунта".to_string())?,
    };
    let username = input
        .username
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| account.email.clone());
    let probe = NewAccount {
        name: input.name.clone(),
        email: account.email.clone(),
        password: password.clone(),
        username: Some(username.clone()),
        imap_host: input.imap_host.clone(),
        imap_port: input.imap_port,
        imap_security: account.imap_security.clone(),
        smtp_host: input.smtp_host.clone(),
        smtp_port: input.smtp_port,
        smtp_security: account.smtp_security.clone(),
    };
    tauri::async_runtime::spawn_blocking(move || noct_core::mail::verify_login(&probe))
        .await
        .map_err(err)?
        .map_err(|e| format!("IMAP: {e}"))?;

    let updated = state
        .store
        .update_account_settings(
            &account_id,
            &input.name,
            &username,
            &input.imap_host,
            input.imap_port,
            &input.smtp_host,
            input.smtp_port,
        )
        .map_err(err)?;
    if let Some(password) = new_password {
        remember_password(&updated.email, &password)?;
    }
    Ok(updated)
}

#[tauri::command]
async fn sync_all(state: State<'_, AppState>) -> Result<Vec<SyncReport>, String> {
    let store = state.store.clone();
    let accounts = store.accounts_for_sync().map_err(err)?;
    let mut reports = Vec::with_capacity(accounts.len());
    let mut jobs = Vec::new();

    for account in accounts {
        let account_id = account.id.clone();
        let email = account.email.clone();

        let password = match password_for(&email) {
            Ok(password) => password,
            Err(error) => {
                reports.push(SyncReport::failed(&account_id, &email, error));
                continue;
            }
        };

        let worker_store = store.clone();
        // Start all jobs immediately; the IMAP gate limits real concurrency to
        // three, so a slow server no longer holds up the whole refresh.
        let handle = tauri::async_runtime::spawn_blocking(move || {
            if account.provider == "gmail" {
                gmail::sync_account(&worker_store, &account)
            } else {
                let _gate = acquire_imap_gate();
                noct_core::mail::sync_account(&worker_store, &account, &password)
            }
        });
        jobs.push((account_id, email, handle));
    }

    for (account_id, email, handle) in jobs {
        match handle.await {
            Ok(Ok(report)) => reports.push(report),
            Ok(Err(error)) => reports.push(SyncReport::failed(&account_id, &email, error)),
            Err(error) => reports.push(SyncReport::failed(&account_id, &email, error)),
        }
    }

    Ok(reports)
}

#[tauri::command]
async fn sync_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<SyncReport, String> {
    let store = state.store.clone();
    let account = store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    let password = password_for(&account.email)?;

    tauri::async_runtime::spawn_blocking(move || {
        if account.provider == "gmail" {
            gmail::sync_account(&store, &account)
        } else {
            let _gate = acquire_imap_gate();
            noct_core::mail::sync_account(&store, &account, &password)
        }
    })
    .await
    .map_err(err)?
    .map_err(err)
}

/// Restart after an update without showing a second Dock tile on macOS.
///
/// Tauri 2.12.2+ runs `open -n` while the old process is still alive, and the
/// Dock puts that instance on its own tile. Here a detached waiter starts the
/// new copy only after this process has exited, so the pinned tile is reused.
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;

        let bundle = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|p| p.to_path_buf()))
            .and_then(|macos| macos.parent().map(|p| p.to_path_buf()))
            .and_then(|contents| contents.parent().map(|p| p.to_path_buf()))
            .filter(|path| {
                path.extension()
                    .map(|ext| ext.to_string_lossy().as_ref() == "app")
                    .unwrap_or(false)
            });

        if let Some(bundle) = bundle {
            let pid = std::process::id();
            let path = shell_quote(&bundle.display().to_string());
            let script = format!(
                "for _ in $(seq 1 300); do kill -0 {pid} 2>/dev/null || break; sleep 0.1; done; \
                 /usr/bin/open {path}"
            );
            let detached = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(script)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .process_group(0)
                .spawn()
                .is_ok();
            if detached {
                app.exit(0);
                return;
            }
        }
    }

    app.request_restart();
}

#[cfg(target_os = "macos")]
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[tauri::command]
async fn set_sync_interval(state: State<'_, AppState>, seconds: u64) -> Result<(), String> {
    state.sync_interval.store(seconds, Ordering::Relaxed);
    Ok(())
}

/// Puts a verification code into the system clipboard without requiring a JS
/// user gesture (WKWebView blocks navigator.clipboard for background writes).
#[tauri::command]
async fn copy_to_clipboard(text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
        use anyhow::Context as _;
        use std::io::Write;
        use std::process::{Command, Stdio};

        #[cfg(target_os = "macos")]
        let mut command = Command::new("/usr/bin/pbcopy");
        #[cfg(target_os = "windows")]
        let mut command = {
            let mut c = Command::new("cmd");
            c.args(["/C", "clip"]);
            c
        };
        #[cfg(all(unix, not(target_os = "macos")))]
        let mut command = {
            let mut c = Command::new("sh");
            c.args([
                "-c",
                "if command -v wl-copy >/dev/null 2>&1; then wl-copy; elif command -v xclip >/dev/null 2>&1; then xclip -selection clipboard; elif command -v xsel >/dev/null 2>&1; then xsel --clipboard --input; else exit 127; fi",
            ]);
            c
        };

        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .context("буфер обмена недоступен")?;
        {
            let stdin = child
                .stdin
                .as_mut()
                .ok_or_else(|| anyhow::anyhow!("буфер обмена недоступен"))?;
            stdin.write_all(text.as_bytes())?;
        }
        drop(child.stdin.take());
        let status = child.wait()?;
        if !status.success() {
            anyhow::bail!("не удалось записать в буфер обмена");
        }
        Ok(())
    })
    .await
    .map_err(err)?
    .map_err(err)
}

/// RFC 8058 one-click unsubscribe: the sender's endpoint expects a form POST
/// with `List-Unsubscribe=One-Click`; a browser cannot send it cross-origin.
#[tauri::command]
async fn unsubscribe_one_click(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(err)?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Неподдерживаемая ссылка для отписки".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()?;
        let response = client
            .post(parsed)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body("List-Unsubscribe=One-Click")
            .send()?;
        let status = response.status();
        if status.is_success() || status.is_redirection() {
            Ok(())
        } else {
            Err(anyhow::anyhow!("сервер ответил {status}"))
        }
    })
    .await
    .map_err(err)?
    .map_err(err)
}

/// Open http(s)/mailto/tel links in the user's default app. Kept in Rust so
/// email links do not depend on the webview's window.open or on a JS plugin
/// chunk loading inside the sandboxed message frame.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let allowed = ["http://", "https://", "mailto:", "tel:"];
    if !allowed.iter().any(|prefix| url.starts_with(prefix)) {
        return Err("unsupported link".to_string());
    }

    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("/usr/bin/open").arg(&url).spawn();
    #[cfg(target_os = "windows")]
    let spawned = std::process::Command::new("cmd")
        .args(["/C", "start", "", &url])
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(&url).spawn();

    spawned.map(|_| ()).map_err(err)
}

/// Install the pending update the same way the plugin does, except that on
/// macOS the new files are copied *into* the existing bundle. Renaming a whole
/// `.app` changes its file id; a Dock pin keeps the old one and macOS then
/// shows the running app as a second, "recent" tile next to the pinned icon.
#[tauri::command]
async fn install_update_now(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;

    let update = app
        .updater()
        .map_err(err)?
        .check()
        .await
        .map_err(err)?
        .ok_or_else(|| "обновление не найдено".to_string())?;
    let bytes = update.download(|_, _| {}, || {}).await.map_err(err)?;
    update.verify(&bytes).map_err(err)?;

    #[cfg(target_os = "macos")]
    {
        install_bundle_in_place(&bytes)?;
        restart_app(app);
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = &app;
        update.install(&bytes).map_err(err)?;
        #[cfg(target_os = "linux")]
        app.restart();
        Ok(())
    }
}

/// Unpack the updater tarball and copy its `Contents` over the running bundle
/// without touching the outer `.app` directory, so LaunchServices and any Dock
/// pin keep pointing at the same file.
#[cfg(target_os = "macos")]
fn install_bundle_in_place(bytes: &[u8]) -> Result<(), String> {
    let bundle = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|p| p.to_path_buf()))
        .and_then(|macos| macos.parent().map(|p| p.to_path_buf()))
        .and_then(|contents| contents.parent().map(|p| p.to_path_buf()))
        .filter(|path| {
            path.extension()
                .map(|ext| ext.to_string_lossy().as_ref() == "app")
                .unwrap_or(false)
        })
        .ok_or_else(|| "не удалось найти каталог приложения".to_string())?;

    let temp = tempfile::Builder::new()
        .prefix("noctpost-update")
        .tempdir()
        .map_err(err)?;

    // The archive has the bundle as its first path component; strip it so the
    // files land as `Contents/...`.
    let decoder = flate2::read::GzDecoder::new(std::io::Cursor::new(bytes));
    let mut archive = tar::Archive::new(decoder);
    for entry in archive.entries().map_err(err)? {
        let mut entry = entry.map_err(err)?;
        let relative: std::path::PathBuf = entry.path().map_err(err)?.iter().skip(1).collect();
        if relative.as_os_str().is_empty() {
            continue;
        }
        let out = temp.path().join(relative);
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(err)?;
        }
        entry.unpack(&out).map_err(err)?;
    }

    let staged = temp.path().join("Contents");
    if !staged.join("MacOS").is_dir() {
        return Err("в обновлении нет каталога Contents/MacOS".to_string());
    }

    let contents = bundle.join("Contents");
    let backup = bundle.join("Contents.noct-before-update");
    if backup.exists() {
        std::fs::remove_dir_all(&backup).map_err(err)?;
    }
    std::fs::rename(&contents, &backup).map_err(err)?;

    // ditto keeps symlinks, modes and extended attributes intact.
    let copied = std::process::Command::new("/usr/bin/ditto")
        .arg(&staged)
        .arg(&contents)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);

    if !copied {
        let _ = std::fs::remove_dir_all(&contents);
        let _ = std::fs::rename(&backup, &contents);
        return Err("не удалось заменить содержимое приложения".to_string());
    }

    let _ = std::fs::remove_dir_all(&backup);
    Ok(())
}

/// One-time recovery: merge `~/.config/noctpost/secrets.json` into the
/// Keychain vault. Used when a release build has accounts whose passwords only
/// exist in the dev vault.
#[tauri::command]
fn import_dev_secrets() -> Result<usize, String> {
    let path = local_dev_secrets_path()
        .ok_or_else(|| "Файл ~/.config/noctpost/secrets.json не найден".to_string())?;
    let raw = std::fs::read_to_string(&path).map_err(err)?;
    let file: std::collections::HashMap<String, String> =
        serde_json::from_str(&raw).map_err(err)?;
    let mut vault = read_keychain_vault();
    let mut added = 0;
    for (email, password) in file {
        if !password.is_empty() && !vault.contains_key(&email) {
            vault.insert(email, password);
            added += 1;
        }
    }
    if added > 0 {
        write_keychain_vault(&vault)?;
    }
    Ok(added)
}

fn local_dev_secrets_path() -> Option<std::path::PathBuf> {
    if let Ok(path) = std::env::var("NOCTPOST_SECRETS_FILE") {
        let path = std::path::PathBuf::from(path);
        if path.exists() {
            return Some(path);
        }
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let path = std::path::PathBuf::from(home).join(".config/noctpost/secrets.json");
    path.exists().then_some(path)
}

/// Dev convenience: `NOCTPOST_IMPORT=/path/accounts.json` adds accounts on
/// launch (settings and passwords included). The file stays outside the repo.
fn import_accounts(store: &Store, path: &str) {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(items) = serde_json::from_str::<Vec<NewAccount>>(&raw) else {
        return;
    };
    for input in items {
        if store.account_exists(&input.email).unwrap_or(true) {
            continue;
        }
        let Ok(account) = store.add_account(&input) else {
            continue;
        };
        let _ = remember_password(&account.email, &input.password);
    }
}


#[tauri::command]
async fn send_message(state: State<'_, AppState>, input: OutgoingMessage) -> Result<String, String> {
    let store = state.store.clone();
    let account = store
        .get_account(&input.account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if account.provider == "gmail" {
        let worker_store = store.clone();
        let worker_account = account.clone();
        let worker_input = input.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            gmail::send(&worker_store, &worker_account, &worker_input)
        })
        .await
        .map_err(err)?
        .map_err(err);
    }

    let password = password_for(&account.email)?;

    let worker_input = input.clone();
    let worker_account = account.clone();
    tauri::async_runtime::spawn_blocking(move || {
        noct_core::mail::send_outgoing(&worker_input, &worker_account, &password)
    })
    .await
    .map_err(err)?
    .map_err(err)?;

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    store
        .record_outgoing(&account, &input, now)
        .map_err(err)
}


#[tauri::command]
async fn save_draft(
    state: State<'_, AppState>,
    account_id: String,
    draft_id: String,
    input: OutgoingMessage,
) -> Result<(), String> {
    let store = state.store.clone();
    let account = store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if account.provider == "gmail" {
        return tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
            gmail::save_draft(&store, &account, &input, &draft_id)?;
            let _ = gmail::sync_account(&store, &account);
            Ok(())
        })
        .await
        .map_err(err)?
        .map_err(err);
    }
    let password = password_for(&account.email)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = acquire_imap_gate();
        noct_core::mail::save_imap_draft(&account, &password, &input, &draft_id)?;
        noct_core::mail::sync_drafts(&store, &account, &password)
    })
    .await
    .map_err(err)?
    .map_err(err)
}

#[tauri::command]
async fn delete_draft(
    state: State<'_, AppState>,
    account_id: String,
    draft_id: String,
) -> Result<(), String> {
    let store = state.store.clone();
    let account = store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if account.provider == "gmail" {
        return tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
            gmail::delete_draft(&store, &account, &draft_id)?;
            let _ = gmail::sync_account(&store, &account);
            Ok(())
        })
        .await
        .map_err(err)?
        .map_err(err);
    }
    let password = password_for(&account.email)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = acquire_imap_gate();
        noct_core::mail::delete_imap_draft(&account, &password, &draft_id)?;
        noct_core::mail::sync_drafts(&store, &account, &password)
    })
    .await
    .map_err(err)?
    .map_err(err)
}

#[tauri::command]
async fn save_attachment(
    state: State<'_, AppState>,
    attachment_id: String,
    path: String,
) -> Result<(), String> {
    let (_filename, data) = state
        .store
        .attachment_data(&attachment_id)
        .map_err(err)?
        .ok_or_else(|| "вложение не найдено".to_string())?;
    std::fs::write(path, data).map_err(err)?;
    Ok(())
}


#[tauri::command]
async fn list_rules(state: State<'_, AppState>) -> Result<Vec<Rule>, String> {
    state.store.list_rules().map_err(err)
}

#[tauri::command]
async fn add_rule(state: State<'_, AppState>, input: NewRule) -> Result<Rule, String> {
    state.store.add_rule(&input).map_err(err)
}

#[tauri::command]
async fn set_rule_enabled(
    state: State<'_, AppState>,
    rule_id: String,
    enabled: bool,
) -> Result<(), String> {
    state
        .store
        .set_rule_enabled(&rule_id, enabled)
        .map_err(err)
}

#[tauri::command]
async fn delete_rule(state: State<'_, AppState>, rule_id: String) -> Result<(), String> {
    state.store.delete_rule(&rule_id).map_err(err)
}


#[tauri::command]
async fn remove_account(state: State<'_, AppState>, account_id: String) -> Result<(), String> {
    let account = state
        .store
        .get_account(&account_id)
        .map_err(err)?
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    state.store.remove_account(&account_id).map_err(err)?;
    forget_password(&account.email);
    Ok(())
}


#[tauri::command]
async fn suggest_people(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<PersonSuggestion>, String> {
    state
        .store
        .suggest_people(&query, limit.unwrap_or(100))
        .map_err(err)
}

#[tauri::command]
async fn list_contact_messages(
    state: State<'_, AppState>,
    email: String,
    direction: String,
    limit: Option<i64>,
) -> Result<Vec<noct_core::ContactMessage>, String> {
    state
        .store
        .list_contact_messages(&email, &direction, limit.unwrap_or(200))
        .map_err(err)
}


#[tauri::command]
async fn gmail_auth(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Account, String> {
    let tokens = tauri::async_runtime::spawn_blocking(gmail::authorize)
        .await
        .map_err(err)?
        .map_err(err)?;

    let store = state.store.clone();
    let name = if tokens.name.trim().is_empty() {
        tokens.email.split('@').next().unwrap_or("Gmail").to_string()
    } else {
        tokens.name.clone()
    };
    let account = store
        .add_oauth_account(&name, &tokens.email)
        .map_err(err)?;
    gmail::remember_tokens(&tokens).map_err(err)?;

    let worker_store = store.clone();
    let worker_account = account.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        gmail::sync_account(&worker_store, &worker_account)
    })
    .await;

    spawn_account_watcher(app, store, account.clone());
    Ok(account)
}


#[tauri::command]
async fn restore_threads(
    state: State<'_, AppState>,
    thread_ids: Vec<String>,
) -> Result<(), String> {
    state
        .store
        .restore_threads(&thread_ids)
        .map_err(err)?;
    push_restore(state.store.clone(), thread_ids);
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThreadFlags {
    thread_id: String,
    archived: bool,
    trashed: bool,
}

#[tauri::command]
async fn restore_threads_exact(
    state: State<'_, AppState>,
    states: Vec<ThreadFlags>,
) -> Result<(), String> {
    let mut flags = Vec::with_capacity(states.len());
    for item in &states {
        state
            .store
            .set_thread_flags(&item.thread_id, item.archived, item.trashed)
            .map_err(err)?;
        flags.push((item.thread_id.clone(), item.archived, item.trashed));
    }
    push_restore_flags(state.store.clone(), flags);
    Ok(())
}

/// Kept for the composer milestone: this is where a real SMTP submission will
/// live. For now it only validates and echoes the draft back.
#[tauri::command]
async fn queue_outgoing(draft: serde_json::Value) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "queued": false,
        "reason": "smtp not wired yet",
        "draft": draft,
    }))
}


/// One detached thread per account: IDLE on INBOX, and whenever the server
/// reports a change we pull the mailbox and tell the UI to refresh.
/// IMAP syncs share a small pool: a manual refresh and several wakeups at once
/// would otherwise open a burst of TLS sessions and hammer SQLite together.
/// Three slots keep startup responsive without flooding the servers.
struct SyncGate {
    active: Mutex<usize>,
    changed: std::sync::Condvar,
}

struct SyncSlot;

impl Drop for SyncSlot {
    fn drop(&mut self) {
        if let Some(gate) = SYNC_GATE.get() {
            if let Ok(mut active) = gate.active.lock() {
                *active = active.saturating_sub(1);
                gate.changed.notify_one();
            }
        }
    }
}

static SYNC_GATE: OnceLock<SyncGate> = OnceLock::new();

fn acquire_imap_gate() -> SyncSlot {
    const LIMIT: usize = 3;
    let gate = SYNC_GATE.get_or_init(|| SyncGate {
        active: Mutex::new(0),
        changed: std::sync::Condvar::new(),
    });
    let mut active = gate.active.lock().unwrap_or_else(|e| e.into_inner());
    while *active >= LIMIT {
        active = gate
            .changed
            .wait(active)
            .unwrap_or_else(|e| e.into_inner());
    }
    *active += 1;
    SyncSlot
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Gmail has no IDLE session: poll history cheaply instead of waiting for the
/// full fallback interval (which stays for IMAP keepalive fallback). 15s feels
/// near-instant while still costing only ~2 quota units per request.
const GMAIL_POLL_SECONDS: u64 = 15;

/// Sleep until the next Gmail poll. A zero interval means "manual only": keep
/// checking the setting until the user changes it.
fn wait_for_interval(interval: Arc<AtomicU64>) {
    let mut waited = 0u64;
    loop {
        let target = interval.load(Ordering::Relaxed);
        if target == 0 {
            std::thread::sleep(Duration::from_secs(15));
            waited = 0;
            continue;
        }
        let effective = target.min(GMAIL_POLL_SECONDS);
        if waited >= effective {
            return;
        }
        let step = (effective - waited).min(5);
        std::thread::sleep(Duration::from_secs(step));
        waited += step;
    }
}

fn watcher_ids() -> &'static Mutex<std::collections::HashSet<String>> {
    static IDS: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    IDS.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

fn report_sync_error(
    app: &tauri::AppHandle,
    account_id: &str,
    email: &str,
    error: &str,
    last: &mut Option<std::time::Instant>,
) {
    eprintln!("sync {email}: {error}");
    let due = last
        .map(|at| at.elapsed() >= Duration::from_secs(300))
        .unwrap_or(true);
    if due {
        *last = Some(std::time::Instant::now());
        let _ = app.emit(
            "sync:error",
            serde_json::json!({
                "accountId": account_id,
                "email": email,
                "error": error,
            }),
        );
    }
}

fn spawn_account_watcher(handle: tauri::AppHandle, store: Arc<Store>, initial: Account) {
    {
        let mut ids = watcher_ids().lock().unwrap_or_else(|e| e.into_inner());
        if !ids.insert(initial.id.clone()) {
            return;
        }
    }
    let account_id = initial.id.clone();
    let app = handle;
    std::thread::spawn(move || {
        let mut first = true;
        let mut gmail_failures: u32 = 0;
        let mut last_gmail_error: Option<std::time::Instant> = None;
        let mut last_imap_error: Option<std::time::Instant> = None;
        loop {
            // Re-read the account every round: settings can be edited and the
            // account can disappear while this thread is waiting in IDLE.
            let Some(account) = store.get_account(&account_id).ok().flatten() else {
                break;
            };
            let interval_handle = app.state::<AppState>().sync_interval.clone();

            if account.provider == "gmail" {
                // Sync once right after launch when background mail is enabled,
                // then poll every GMAIL_POLL_SECONDS. Manual mode (0) waits
                // until the user enables checking again.
                if interval_handle.load(Ordering::Relaxed) == 0 {
                    wait_for_interval(interval_handle);
                    continue;
                }
                if first {
                    first = false;
                } else {
                    wait_for_interval(interval_handle);
                }
                let before = store.account_stamp(&account.id).unwrap_or(0);
                match gmail::sync_account(&store, &account) {
                    Ok(_) => {
                        gmail_failures = 0;
                        last_gmail_error = None;
                        let after = store.account_stamp(&account.id).unwrap_or(0);
                        if after != before {
                            let _ = app.emit("mail:changed", account.id.clone());
                        }
                    }
                    Err(error) => {
                        gmail_failures = gmail_failures.saturating_add(1);
                        let message = format!("{error:#}");
                        eprintln!("gmail sync {}: {message}", account.email);
                        let due = last_gmail_error
                            .map(|at| at.elapsed() >= Duration::from_secs(300))
                            .unwrap_or(true);
                        if due {
                            last_gmail_error = Some(std::time::Instant::now());
                            let _ = app.emit(
                                "sync:error",
                                serde_json::json!({
                                    "accountId": account.id,
                                    "email": account.email,
                                    "error": message,
                                }),
                            );
                        }
                        // Back off on repeated failures (expired token, quota,
                        // offline) instead of hammering Gmail every 15s.
                        let backoff = 15u64
                            .saturating_mul(1u64 << (gmail_failures.min(4) - 1))
                            .min(240);
                        std::thread::sleep(Duration::from_secs(backoff));
                    }
                }
                continue;
            }

            let password = match password_for(&account.email) {
                Ok(password) => password,
                Err(_) => {
                    std::thread::sleep(Duration::from_secs(60));
                    continue;
                }
            };

            let interval = interval_handle.load(Ordering::Relaxed);
            // Catch up after a restart or a dropped connection: IDLE only
            // reports changes that happen while we are listening. In manual
            // mode this only happens once on launch.
            let stale = first || (interval > 0 && {
                now_ms() - account.last_sync_at > 20_000
            });
            first = false;
            if stale {
                let before = store.account_stamp(&account.id).unwrap_or(0);
                let synced = {
                    let _gate = acquire_imap_gate();
                    noct_core::mail::sync_account(&store, &account, &password)
                };
                match synced {
                    Ok(_) => {
                        last_imap_error = None;
                        let after = store.account_stamp(&account.id).unwrap_or(0);
                        if after != before {
                            let _ = app.emit("mail:changed", account.id.clone());
                        }
                    }
                    Err(error) => report_sync_error(
                        &app,
                        &account.id,
                        &account.email,
                        &format!("{error:#}"),
                        &mut last_imap_error,
                    ),
                }
            }

            // IMAP push stays instant; the interval only caps how long a
            // connection waits before a fallback catch-up pass.
            let timeout = Duration::from_secs(if interval == 0 {
                1740
            } else {
                interval.max(60)
            });
            match noct_core::mail::wait_for_change(&account, &password, timeout) {
                Ok(true) => {
                    let before = store.account_stamp(&account.id).unwrap_or(0);
                    let synced = {
                        let _gate = acquire_imap_gate();
                        noct_core::mail::sync_inbox(&store, &account, &password)
                    };
                    match synced {
                        Ok(_) => {
                            last_imap_error = None;
                            let after = store.account_stamp(&account.id).unwrap_or(0);
                            if after != before {
                                let _ = app.emit("mail:changed", account.id.clone());
                            }
                        }
                        Err(error) => report_sync_error(
                            &app,
                            &account.id,
                            &account.email,
                            &format!("{error:#}"),
                            &mut last_imap_error,
                        ),
                    }
                }
                Ok(false) => {
                    // Timed out waiting: refresh only when background sync is on.
                    if interval > 0 {
                        let before = store.account_stamp(&account.id).unwrap_or(0);
                        let synced = {
                            let _gate = acquire_imap_gate();
                            noct_core::mail::sync_inbox(&store, &account, &password)
                        };
                        match synced {
                            Ok(_) => {
                                last_imap_error = None;
                                let after = store.account_stamp(&account.id).unwrap_or(0);
                                if after != before {
                                    let _ = app.emit("mail:changed", account.id.clone());
                                }
                            }
                            Err(error) => report_sync_error(
                                &app,
                                &account.id,
                                &account.email,
                                &format!("{error:#}"),
                                &mut last_imap_error,
                            ),
                        }
                    }
                }
                Err(error) => {
                    report_sync_error(
                        &app,
                        &account.id,
                        &account.email,
                        &format!("IMAP IDLE: {error:#}"),
                        &mut last_imap_error,
                    );
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
        }
        if let Ok(mut ids) = watcher_ids().lock() {
            ids.remove(&account_id);
        }
    });
}

/// Fallback for IMAP when the server keeps the IDLE session alive with
/// "* OK Still here" lines: `wait_with_timeout` keeps reading those, so its
/// timeout may never fire. This ticker guarantees the configured interval is
/// honoured even without a single mailbox event.
fn spawn_periodic_sync(handle: tauri::AppHandle, store: Arc<Store>) {
    let app = handle;
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        let interval = app.state::<AppState>().sync_interval.load(Ordering::Relaxed);
        if interval == 0 {
            continue;
        }
        let accounts = match store.accounts_for_sync() {
            Ok(accounts) => accounts,
            Err(_) => continue,
        };
        let now = now_ms();
        for account in accounts {
            // Gmail has its own polling watcher.
            if account.provider == "gmail" {
                continue;
            }
            if now - account.last_sync_at < interval as i64 * 1000 {
                continue;
            }
            let Ok(password) = password_for(&account.email) else {
                continue;
            };
            let before = store.account_stamp(&account.id).unwrap_or(0);
            let synced = {
                let _gate = acquire_imap_gate();
                noct_core::mail::sync_inbox(&store, &account, &password)
            };
            if synced.is_ok() {
                let after = store.account_stamp(&account.id).unwrap_or(0);
                if after != before {
                    let _ = app.emit("mail:changed", account.id.clone());
                }
            }
        }
    });
}

fn spawn_watchers(handle: tauri::AppHandle, store: Arc<Store>) {
    let accounts = match store.accounts_for_sync() {
        Ok(accounts) => accounts,
        Err(_) => return,
    };
    for account in accounts {
        spawn_account_watcher(handle.clone(), store.clone(), account);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = Arc::new(Store::open(dir.join("noctpost.db"))?);
            if let Err(error) = store.daily_backup(&dir.join("backups")) {
                eprintln!("daily backup: {error:#}");
            }

            if let Ok(path) = std::env::var("NOCTPOST_IMPORT") {
                import_accounts(&store, &path);
            }

            app.manage(AppState {
                store: store.clone(),
                sync_interval: Arc::new(AtomicU64::new(300)),
            });
            spawn_watchers(app.handle().clone(), store.clone());
            spawn_periodic_sync(app.handle().clone(), store.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            list_threads,
            get_thread,
            get_thread_headers,
            get_message_bodies,
            search_mail,
            set_thread_read,
            set_threads_read,
            star_threads,
            move_threads,
            snooze_threads,
            unsnooze_threads,
            toggle_star,
            move_thread,
            unread_total,
            add_account,
            set_account_password,
            update_account,
            remove_account,
            suggest_people,
            list_contact_messages,
            gmail_auth,
            restore_threads,
            restore_threads_exact,
            sync_all,
            sync_account,
            import_dev_secrets,
            restart_app,
            install_update_now,
            open_external,
            copy_to_clipboard,
            unsubscribe_one_click,
            set_sync_interval,
            send_message,
            save_draft,
            delete_draft,
            save_attachment,
            list_rules,
            add_rule,
            set_rule_enabled,
            delete_rule,
            queue_outgoing,
        ])
        .build(tauri::generate_context!())
        .expect("error while building noctpost")
        .run(|app, event| {
            // Clicking the Dock icon while the window is hidden (close to
            // background) brings it back instead of doing nothing.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
