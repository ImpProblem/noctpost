use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::{Context, Result};
use rusqlite::types::Value;
use rusqlite::functions::FunctionFlags;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};

use crate::model::*;
use crate::seed;

const DEMO_ACCOUNT_IDS: [&str; 2] = ["acc-studio", "acc-personal"];

const ACCOUNT_COLORS: [&str; 8] = [
    "#8b7cf6", "#2dd4bf", "#f472b6", "#60a5fa", "#f472b6", "#a3e635", "#fb923c", "#38bdf8",
];

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    provider      TEXT NOT NULL,
    email         TEXT NOT NULL,
    color         TEXT NOT NULL,
    username      TEXT NOT NULL DEFAULT '',
    imap_host     TEXT NOT NULL DEFAULT '',
    imap_port     INTEGER NOT NULL DEFAULT 993,
    imap_security TEXT NOT NULL DEFAULT 'tls',
    smtp_host     TEXT NOT NULL DEFAULT '',
    smtp_port     INTEGER NOT NULL DEFAULT 465,
    smtp_security TEXT NOT NULL DEFAULT 'tls',
    last_sync_at  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS folders (
    id         TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    position   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS threads (
    id              TEXT PRIMARY KEY,
    account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    folder_id       TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    thread_key      TEXT,
    subject         TEXT NOT NULL,
    snippet         TEXT NOT NULL DEFAULT '',
    participants    TEXT NOT NULL DEFAULT '[]',
    labels          TEXT NOT NULL DEFAULT '[]',
    last_message_at INTEGER NOT NULL,
    unread          INTEGER NOT NULL DEFAULT 0,
    starred         INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0,
    message_count   INTEGER NOT NULL DEFAULT 1,
    snoozed_until   INTEGER NOT NULL DEFAULT 0,
    archived        INTEGER NOT NULL DEFAULT 0,
    trashed         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
    id                TEXT PRIMARY KEY,
    thread_id         TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    account_id        TEXT NOT NULL,
    mailbox           TEXT NOT NULL DEFAULT '',
    uid               INTEGER NOT NULL DEFAULT 0,
    message_id_header TEXT,
    remote_id         TEXT,
    from_name         TEXT NOT NULL,
    from_email        TEXT NOT NULL,
    to_addr           TEXT NOT NULL DEFAULT '[]',
    cc_addr           TEXT NOT NULL DEFAULT '[]',
    subject           TEXT NOT NULL,
    body_text         TEXT NOT NULL DEFAULT '',
    body_html         TEXT,
    date              INTEGER NOT NULL,
    unread            INTEGER NOT NULL DEFAULT 0,
    has_attachments   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_threads_folder ON threads(folder_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_last ON threads(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_starred ON threads(starred, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, date);

CREATE TABLE IF NOT EXISTS attachments (
    id         TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    filename   TEXT NOT NULL,
    mime       TEXT NOT NULL DEFAULT 'application/octet-stream',
    size       INTEGER NOT NULL DEFAULT 0,
    data       BLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);

CREATE TABLE IF NOT EXISTS people (
    email     TEXT PRIMARY KEY,
    name      TEXT NOT NULL DEFAULT '',
    sent      INTEGER NOT NULL DEFAULT 0,
    received  INTEGER NOT NULL DEFAULT 0,
    last_seen INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS draft_map (
    draft_id   TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    remote_id  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rules (
    id         TEXT PRIMARY KEY,
    account_id TEXT,
    name       TEXT NOT NULL,
    field      TEXT NOT NULL,
    value      TEXT NOT NULL,
    action     TEXT NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1,
    position   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS gmail_state (
    account_id TEXT PRIMARY KEY,
    history_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS folder_sync (
    folder_id    TEXT PRIMARY KEY,
    uid_validity INTEGER NOT NULL DEFAULT 0,
    last_uid     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS account_stamps (
    account_id TEXT PRIMARY KEY,
    stamp      INTEGER NOT NULL DEFAULT 0
);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    message_id UNINDEXED,
    thread_id UNINDEXED,
    subject,
    body,
    sender,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(message_id, thread_id, subject, body, sender)
    VALUES (new.id, new.thread_id, new.subject, new.body_text, new.from_name || ' ' || new.from_email);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
END;

DROP TRIGGER IF EXISTS messages_au;
CREATE TRIGGER messages_au
AFTER UPDATE OF id, thread_id, subject, body_text, from_name, from_email ON messages
WHEN old.id IS NOT new.id
  OR old.thread_id IS NOT new.thread_id
  OR old.subject IS NOT new.subject
  OR old.body_text IS NOT new.body_text
  OR old.from_name IS NOT new.from_name
  OR old.from_email IS NOT new.from_email
BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
    INSERT INTO messages_fts(message_id, thread_id, subject, body, sender)
    VALUES (new.id, new.thread_id, new.subject, new.body_text, new.from_name || ' ' || new.from_email);
END;

-- Cheap account-change fingerprint for background watchers: any visible mail
-- change bumps just that account's stamp instead of scanning every message.
CREATE TRIGGER IF NOT EXISTS account_stamps_messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (new.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
END;

CREATE TRIGGER IF NOT EXISTS account_stamps_messages_ad AFTER DELETE ON messages BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (old.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
END;

CREATE TRIGGER IF NOT EXISTS account_stamps_messages_au
AFTER UPDATE OF account_id, thread_id, date, unread, has_attachments ON messages
WHEN old.account_id IS NOT new.account_id
  OR old.thread_id IS NOT new.thread_id
  OR old.date IS NOT new.date
  OR old.unread IS NOT new.unread
  OR old.has_attachments IS NOT new.has_attachments
BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (old.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
    INSERT INTO account_stamps(account_id, stamp) VALUES (new.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1
    WHERE new.account_id IS NOT old.account_id;
END;

CREATE TRIGGER IF NOT EXISTS account_stamps_threads_ai AFTER INSERT ON threads BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (new.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
END;

CREATE TRIGGER IF NOT EXISTS account_stamps_threads_ad AFTER DELETE ON threads BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (old.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
END;

CREATE TRIGGER IF NOT EXISTS account_stamps_threads_au
AFTER UPDATE OF account_id, folder_id, subject, snippet, participants, labels, last_message_at,
    unread, starred, has_attachments, message_count, snoozed_until, archived, trashed ON threads
WHEN old.account_id IS NOT new.account_id
  OR old.folder_id IS NOT new.folder_id
  OR old.subject IS NOT new.subject
  OR old.snippet IS NOT new.snippet
  OR old.participants IS NOT new.participants
  OR old.labels IS NOT new.labels
  OR old.last_message_at IS NOT new.last_message_at
  OR old.unread IS NOT new.unread
  OR old.starred IS NOT new.starred
  OR old.has_attachments IS NOT new.has_attachments
  OR old.message_count IS NOT new.message_count
  OR old.snoozed_until IS NOT new.snoozed_until
  OR old.archived IS NOT new.archived
  OR old.trashed IS NOT new.trashed
BEGIN
    INSERT INTO account_stamps(account_id, stamp) VALUES (old.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1;
    INSERT INTO account_stamps(account_id, stamp) VALUES (new.account_id, 1)
    ON CONFLICT(account_id) DO UPDATE SET stamp = stamp + 1
    WHERE new.account_id IS NOT old.account_id;
END;
"#;

const THREAD_COLUMNS: &str = "t.id, t.account_id, a.color, t.folder_id, f.kind, t.subject, \
     t.snippet, t.participants, t.labels, t.last_message_at, t.unread, t.starred, \
     t.has_attachments, t.message_count, t.snoozed_until, t.archived, t.trashed";

/// Snoozed threads disappear from every normal view until this instant.
const NOW_MS: &str = "(CAST(strftime('%s', 'now') AS INTEGER) * 1000)";

const THREAD_FROM: &str = "FROM threads t \
     JOIN accounts a ON a.id = t.account_id \
     JOIN folders f ON f.id = t.folder_id";

const ACCOUNT_COLUMNS: &str = "id, name, provider, email, color, username, imap_host, imap_port, \
     imap_security, smtp_host, smtp_port, smtp_security, last_sync_at";

pub struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        if let Some(dir) = path.as_ref().parent() {
            std::fs::create_dir_all(dir).ok();
        }
        let conn = Connection::open(path).context("open mail database")?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;",
        )
        .ok();
        conn.execute_batch(SCHEMA).context("migrate schema")?;
        migrate_columns(&conn);
        conn.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_key \
             ON threads(account_id, thread_key) \
             WHERE thread_key IS NOT NULL AND thread_key <> ''; \
             CREATE INDEX IF NOT EXISTS idx_messages_uid \
             ON messages(account_id, mailbox, uid);",
        )
        .ok();

        // SQLite's lower() is ASCII-only; Cyrillic filters need a real one.
        let _ = conn.create_scalar_function(
            "ulower",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |context| {
                let value: String = context.get(0)?;
                Ok(value.to_lowercase())
            },
        );

        let store = Self {
            conn: Mutex::new(conn),
        };
        store.seed_if_empty()?;
        store.rebuild_people_if_needed()?;
        store.reset_folder_sync_if_needed()?;
        Ok(store)
    }

    /// Creates at most one consistent SQLite backup per UTC day in `dir` and
    /// keeps the newest seven files. VACUUM INTO is safe while WAL is active.
    pub fn daily_backup(&self, dir: &Path) -> Result<Option<PathBuf>> {
        std::fs::create_dir_all(dir)?;
        let name = format!("noctpost-{}.db", chrono::Utc::now().format("%Y-%m-%d"));
        let target = dir.join(name);
        if target.exists() {
            return Ok(None);
        }
        let quoted = target.to_string_lossy().replace('\'', "''");
        {
            let conn = self.lock();
            conn.execute_batch(&format!("VACUUM INTO '{quoted}'"))?;
        }
        let mut backups: Vec<PathBuf> = std::fs::read_dir(dir)?
            .filter_map(|entry| entry.ok().map(|item| item.path()))
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| name.starts_with("noctpost-") && name.ends_with(".db"))
                    .unwrap_or(false)
            })
            .collect();
        backups.sort();
        if backups.len() > 7 {
            for old in &backups[..backups.len() - 7] {
                let _ = std::fs::remove_file(old);
            }
        }
        Ok(Some(target))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ---------------------------------------------------------------- seeding

    fn seed_if_empty(&self) -> Result<()> {
        let count: i64 = self
            .lock()
            .query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))?;
        if count > 0 {
            return Ok(());
        }
        let demo = seed::demo_mailbox()?;
        let mut conn = self.lock();
        let tx = conn.transaction()?;

        for a in &demo.accounts {
            tx.execute(
                "INSERT INTO accounts(id, name, provider, email, color, username) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?4)",
                params![a.id, a.name, a.provider, a.email, a.color],
            )?;
        }
        for f in &demo.folders {
            tx.execute(
                "INSERT INTO folders(id, account_id, name, kind, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![f.id, f.account_id, f.name, f.kind.as_str(), f.position],
            )?;
        }
        for t in &demo.threads {
            let msgs: Vec<&seed::DemoMessage> =
                demo.messages.iter().filter(|m| m.thread_id == t.id).collect();
            let unread = msgs.iter().any(|m| m.unread);
            let has_attachments = msgs.iter().any(|m| m.has_attachments);
            let last_at = msgs.iter().map(|m| m.date_ms()).max().unwrap_or(0);
            tx.execute(
                "INSERT INTO threads(id, account_id, folder_id, subject, snippet, participants, \
                 labels, last_message_at, unread, starred, has_attachments, message_count) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    t.id,
                    t.account_id,
                    t.folder_id,
                    t.subject,
                    t.snippet,
                    serde_json::to_string(&t.participants)?,
                    serde_json::to_string(&t.labels)?,
                    last_at,
                    unread as i64,
                    t.starred as i64,
                    has_attachments as i64,
                    msgs.len() as i64,
                ],
            )?;
        }
        for m in &demo.messages {
            tx.execute(
                "INSERT INTO messages(id, thread_id, account_id, from_name, from_email, to_addr, \
                 cc_addr, subject, body_text, body_html, date, unread, has_attachments) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    m.id,
                    m.thread_id,
                    m.account_id,
                    m.from.name,
                    m.from.email,
                    serde_json::to_string(&m.to)?,
                    serde_json::to_string(&m.cc)?,
                    m.subject,
                    m.body_text,
                    m.body_html,
                    m.date_ms(),
                    m.unread as i64,
                    m.has_attachments as i64,
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// One-time rebuild of address-book counters from the messages table.
    /// Earlier builds counted locally sent copies (from the Sent folder) as
    /// received, so existing people rows can be wrong.
    fn rebuild_people_if_needed(&self) -> Result<()> {
        let mut conn = self.lock();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version >= 1 {
            return Ok(());
        }
        let tx = conn.transaction()?;

        let own: HashSet<String> = {
            let mut stmt = tx.prepare("SELECT email FROM accounts")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.filter_map(|r| r.ok())
                .map(|email| email.trim().to_lowercase())
                .collect()
        };

        let rows = {
            let mut stmt =
                tx.prepare("SELECT from_name, from_email, to_addr, cc_addr, date FROM messages")?;
            let iter = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })?;
            iter.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let mut people: BTreeMap<String, PersonCount> = BTreeMap::new();
        for (from_name, from_email, to_raw, cc_raw, date) in rows {
            let from = Person::new(&from_name, &from_email);
            if own.contains(&from.email.trim().to_lowercase()) {
                for person in parse_people(to_raw) {
                    bump_person(&mut people, &person, true, date);
                }
                for person in parse_people(cc_raw) {
                    bump_person(&mut people, &person, true, date);
                }
            } else {
                bump_person(&mut people, &from, false, date);
            }
        }

        tx.execute("DELETE FROM people", [])?;
        for (email, stat) in people {
            tx.execute(
                "INSERT INTO people(email, name, sent, received, last_seen) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![email, stat.name, stat.sent, stat.received, stat.last_seen],
            )?;
        }
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
        Ok(())
    }

    /// One-time full refetch after the date fallback changed. Builds before
    /// 0.3.1 stored "now" for messages without a Date header, and incremental
    /// sync never revisits them; clearing the sync state makes the next pass
    /// read INTERNALDATE and repair those rows.
    fn reset_folder_sync_if_needed(&self) -> Result<()> {
        let mut conn = self.lock();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version >= 3 {
            return Ok(());
        }
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM folder_sync", [])?;
        tx.pragma_update(None, "user_version", 3)?;
        tx.commit()?;
        Ok(())
    }

    // ------------------------------------------------------------- read side

    pub fn bootstrap(&self) -> Result<Bootstrap> {
        let conn = self.lock();
        let mut accounts_stmt = conn.prepare(&format!(
            "SELECT {ACCOUNT_COLUMNS} FROM accounts ORDER BY rowid"
        ))?;
        let accounts = accounts_stmt
            .query_map([], row_to_account)?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut folders_stmt = conn.prepare(&format!(
            "SELECT f.id, f.account_id, f.name, f.kind, f.position, \
                    COALESCE(SUM(t.unread), 0) AS unread, COUNT(t.id) AS total \
             FROM folders f LEFT JOIN threads t ON t.folder_id = f.id \
                AND t.archived = 0 AND t.trashed = 0 \
                AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS}) \
             GROUP BY f.id ORDER BY f.account_id, f.position, f.name"
        ))?;
        let folders = folders_stmt
            .query_map([], |r| {
                Ok(Folder {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    name: r.get(2)?,
                    kind: folder_kind(&r.get::<_, String>(3)?),
                    position: r.get(4)?,
                    unread: r.get(5)?,
                    total: r.get(6)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let snoozed: i64 = conn.query_row(
            &format!("SELECT COUNT(*) FROM threads WHERE snoozed_until > {NOW_MS}"),
            [],
            |r| r.get(0),
        )?;

        let views_sql = format!(
            "SELECT t.account_id, 'starred', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE t.starred = 1 AND f.kind <> 'trash' AND t.trashed = 0 \
                   AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS}) \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'snoozed', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t WHERE t.snoozed_until > {NOW_MS} AND t.trashed = 0 \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'drafts', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE f.kind = 'drafts' AND t.trashed = 0 \
                   AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS}) \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'sent', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE f.kind = 'sent' AND t.trashed = 0 \
                   AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS}) \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'spam', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE f.kind = 'spam' AND t.trashed = 0 \
                   AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS}) \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'archive', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE (t.archived = 1 OR f.kind = 'archive') AND t.trashed = 0 \
                 GROUP BY t.account_id \
             UNION ALL SELECT t.account_id, 'trash', COALESCE(SUM(t.unread), 0), COUNT(*) \
                 FROM threads t JOIN folders f ON f.id = t.folder_id \
                 WHERE (t.trashed = 1 OR f.kind = 'trash') \
                 GROUP BY t.account_id"
        );
        let mut views_stmt = conn.prepare(&views_sql)?;
        let account_views = views_stmt
            .query_map([], |r| {
                Ok(AccountViewCount {
                    account_id: r.get(0)?,
                    view: r.get(1)?,
                    unread: r.get(2)?,
                    total: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(Bootstrap {
            accounts,
            folders,
            snoozed,
            account_views,
        })
    }

    pub fn accounts(&self) -> Result<Vec<Account>> {
        let conn = self.lock();
        let mut stmt =
            conn.prepare(&format!("SELECT {ACCOUNT_COLUMNS} FROM accounts ORDER BY rowid"))?;
        let accounts = stmt
            .query_map([], row_to_account)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(accounts)
    }

    pub fn accounts_for_sync(&self) -> Result<Vec<Account>> {
        Ok(self
            .accounts()?
            .into_iter()
            .filter(|a| a.is_configured())
            .collect())
    }

    pub fn get_account(&self, account_id: &str) -> Result<Option<Account>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                &format!("SELECT {ACCOUNT_COLUMNS} FROM accounts WHERE id = ?1"),
                params![account_id],
                row_to_account,
            )
            .optional()?)
    }

    pub fn account_exists(&self, email: &str) -> Result<bool> {
        let conn = self.lock();
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM accounts WHERE lower(email) = lower(?1)",
            params![email],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn list_threads(&self, filter: &ThreadFilter) -> Result<Vec<ThreadSummary>> {
        let mut sql = format!("SELECT {THREAD_COLUMNS} {THREAD_FROM} WHERE 1 = 1");
        let mut args: Vec<Value> = Vec::new();
        let visible = format!(" AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS})");

        match filter.view.as_str() {
            "unified" => {
                if filter.hide_archived {
                    sql.push_str(" AND f.kind = 'inbox' AND t.archived = 0 AND t.trashed = 0");
                } else {
                    sql.push_str(" AND f.kind IN ('inbox', 'archive') AND t.trashed = 0");
                }
                sql.push_str(&visible);
            }
            "snoozed" => sql.push_str(&format!(
                " AND t.snoozed_until > {NOW_MS} AND t.trashed = 0"
            )),
            "starred" => {
                // Favourites keep archived ("done") mail: starring is a
                // separate dimension from done.
                sql.push_str(" AND t.starred = 1 AND f.kind <> 'trash' AND t.trashed = 0");
                sql.push_str(&visible);
            }
            "archive" => sql.push_str(" AND (t.archived = 1 OR f.kind = 'archive') AND t.trashed = 0"),
            "trash" => sql.push_str(" AND (t.trashed = 1 OR f.kind = 'trash')"),
            "sent" => {
                sql.push_str(" AND f.kind = 'sent' AND t.trashed = 0");
                sql.push_str(&visible);
            }
            "drafts" => {
                sql.push_str(" AND f.kind = 'drafts' AND t.trashed = 0");
                sql.push_str(&visible);
            }
            "spam" => {
                sql.push_str(" AND f.kind = 'spam' AND t.trashed = 0");
                sql.push_str(&visible);
            }
            "all" => {}
            _ => {
                sql.push_str(" AND t.folder_id = ?");
                args.push(Value::Text(filter.view.clone()));
                sql.push_str(" AND t.trashed = 0");
                sql.push_str(&visible);
            }
        }

        if let Some(account) = &filter.account_id {
            sql.push_str(" AND t.account_id = ?");
            args.push(Value::Text(account.clone()));
        }
        if filter.unread_only {
            sql.push_str(" AND t.unread = 1");
        }
        if filter.starred_only {
            sql.push_str(" AND t.starred = 1");
        }

        sql.push_str(" ORDER BY t.last_message_at DESC LIMIT ? OFFSET ?");
        args.push(Value::Integer(if filter.limit <= 0 { 200 } else { filter.limit }));
        args.push(Value::Integer(filter.offset.max(0)));

        let conn = self.lock();
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(params_from_iter(args), row_to_thread)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn get_thread(&self, thread_id: &str) -> Result<Option<ThreadDetail>> {
        let conn = self.lock();
        let thread = conn
            .query_row(
                &format!("SELECT {THREAD_COLUMNS} {THREAD_FROM} WHERE t.id = ?1"),
                params![thread_id],
                row_to_thread,
            )
            .optional()?;
        let Some(thread) = thread else {
            return Ok(None);
        };

        let mut stmt = conn.prepare(
            "SELECT id, thread_id, account_id, from_name, from_email, to_addr, cc_addr, \
                    subject, body_text, body_html, date, unread, has_attachments, \
                    list_unsubscribe, list_unsubscribe_post \
             FROM messages WHERE thread_id = ?1 ORDER BY date ASC",
        )?;
        let messages = stmt
            .query_map(params![thread_id], |r| {
                Ok(Message {
                    id: r.get(0)?,
                    thread_id: r.get(1)?,
                    account_id: r.get(2)?,
                    from: Person::new(&r.get::<_, String>(3)?, &r.get::<_, String>(4)?),
                    to: parse_people(r.get::<_, String>(5)?),
                    cc: parse_people(r.get::<_, String>(6)?),
                    subject: r.get(7)?,
                    body_text: r.get(8)?,
                    body_html: r.get(9)?,
                    date: r.get(10)?,
                    unread: r.get::<_, i64>(11)? != 0,
                    has_attachments: r.get::<_, i64>(12)? != 0,
                    attachments: Vec::new(),
                    list_unsubscribe: r.get(13)?,
                    list_unsubscribe_post: r.get(14)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut by_message: std::collections::HashMap<String, Vec<Attachment>> =
            std::collections::HashMap::new();
        let mut attachment_stmt = conn.prepare(
            "SELECT a.message_id, a.id, a.filename, a.mime, a.size \
             FROM attachments a JOIN messages m ON m.id = a.message_id \
             WHERE m.thread_id = ?1 ORDER BY a.rowid",
        )?;
        let rows = attachment_stmt.query_map(params![thread_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                Attachment {
                    id: r.get(1)?,
                    filename: r.get(2)?,
                    mime: r.get(3)?,
                    size: r.get(4)?,
                },
            ))
        })?;
        for row in rows {
            let (message_id, attachment) = row?;
            by_message.entry(message_id).or_default().push(attachment);
        }
        let mut messages = messages;
        for message in &mut messages {
            message.attachments = by_message.remove(&message.id).unwrap_or_default();
        }

        Ok(Some(ThreadDetail { thread, messages }))
    }

    /// Thread metadata plus message headers, without the (potentially huge)
    /// bodies. The reader asks for visible bodies separately.
    pub fn get_thread_headers(&self, thread_id: &str) -> Result<Option<ThreadDetail>> {
        let conn = self.lock();
        let thread = conn
            .query_row(
                &format!("SELECT {THREAD_COLUMNS} {THREAD_FROM} WHERE t.id = ?1"),
                params![thread_id],
                row_to_thread,
            )
            .optional()?;
        let Some(thread) = thread else {
            return Ok(None);
        };

        let mut stmt = conn.prepare(
            "SELECT id, thread_id, account_id, from_name, from_email, to_addr, cc_addr, \
                    subject, date, unread, has_attachments, list_unsubscribe, \
                    list_unsubscribe_post \
             FROM messages WHERE thread_id = ?1 ORDER BY date ASC",
        )?;
        let mut messages = stmt
            .query_map(params![thread_id], |r| {
                Ok(Message {
                    id: r.get(0)?,
                    thread_id: r.get(1)?,
                    account_id: r.get(2)?,
                    from: Person::new(&r.get::<_, String>(3)?, &r.get::<_, String>(4)?),
                    to: parse_people(r.get::<_, String>(5)?),
                    cc: parse_people(r.get::<_, String>(6)?),
                    subject: r.get(7)?,
                    body_text: String::new(),
                    body_html: None,
                    date: r.get(8)?,
                    unread: r.get::<_, i64>(9)? != 0,
                    has_attachments: r.get::<_, i64>(10)? != 0,
                    attachments: Vec::new(),
                    list_unsubscribe: r.get(11)?,
                    list_unsubscribe_post: r.get(12)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut by_message: std::collections::HashMap<String, Vec<Attachment>> =
            std::collections::HashMap::new();
        let mut attachment_stmt = conn.prepare(
            "SELECT a.message_id, a.id, a.filename, a.mime, a.size \
             FROM attachments a JOIN messages m ON m.id = a.message_id \
             WHERE m.thread_id = ?1 ORDER BY a.rowid",
        )?;
        let rows = attachment_stmt.query_map(params![thread_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                Attachment {
                    id: r.get(1)?,
                    filename: r.get(2)?,
                    mime: r.get(3)?,
                    size: r.get(4)?,
                },
            ))
        })?;
        for row in rows {
            let (message_id, attachment) = row?;
            by_message.entry(message_id).or_default().push(attachment);
        }
        for message in &mut messages {
            message.attachments = by_message.remove(&message.id).unwrap_or_default();
        }

        Ok(Some(ThreadDetail { thread, messages }))
    }

    /// Bodies for the given message ids, used by the reader as messages scroll
    /// into view.
    pub fn message_bodies(&self, ids: &[String]) -> Result<Vec<MessageBody>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.lock();
        let mut bodies = Vec::with_capacity(ids.len());
        for chunk in ids.chunks(500) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let sql = format!(
                "SELECT id, body_text, body_html FROM messages WHERE id IN ({placeholders})"
            );
            let mut stmt = conn.prepare(&sql)?;
            let args = chunk.iter().map(|id| Value::Text(id.clone()));
            let rows = stmt.query_map(params_from_iter(args), |r| {
                Ok(MessageBody {
                    id: r.get(0)?,
                    body_text: r.get(1)?,
                    body_html: r.get(2)?,
                })
            })?;
            for row in rows {
                bodies.push(row?);
            }
        }
        Ok(bodies)
    }

    pub fn search(&self, query: &str, limit: i64) -> Result<Vec<SearchHit>> {
        let parsed = parse_search(query);
        if parsed.is_empty() {
            return Ok(Vec::new());
        }

        let mut filters: Vec<String> = Vec::new();
        let mut filter_args: Vec<Value> = Vec::new();

        if let Some(from) = parsed.from {
            filters.push(
                "(ulower(m.from_email) LIKE ? ESCAPE '\\' OR ulower(m.from_name) LIKE ? ESCAPE '\\')"
                    .to_string(),
            );
            let like = like_contains(&from);
            filter_args.push(Value::Text(like.clone()));
            filter_args.push(Value::Text(like));
        }
        if let Some(to) = parsed.to {
            filters.push("ulower(m.to_addr) LIKE ? ESCAPE '\\'".to_string());
            filter_args.push(Value::Text(like_contains(&to)));
        }
        if let Some(subject) = parsed.subject {
            filters.push("ulower(m.subject) LIKE ? ESCAPE '\\'".to_string());
            filter_args.push(Value::Text(like_contains(&subject)));
        }
        if let Some(kind) = parsed.kind {
            filters.push("fo.kind = ?".to_string());
            filter_args.push(Value::Text(kind));
        }
        if parsed.has_attachment {
            filters.push("m.has_attachments = 1".to_string());
        }
        if let Some(unread) = parsed.unread {
            filters.push(if unread { "m.unread = 1" } else { "m.unread = 0" }.to_string());
        }

        let where_extra = if filters.is_empty() {
            String::new()
        } else {
            format!(" AND {}", filters.join(" AND "))
        };

        let conn = self.lock();
        let (sql, mut args) = match parsed.match_query {
            Some(match_query) => {
                let sql = format!(
                    "SELECT m.thread_id, m.id, m.subject, \
                            snippet(messages_fts, 1, '«', '»', '…', 14), \
                            m.from_name, m.date \
                     FROM messages_fts \
                     JOIN messages m ON m.id = messages_fts.message_id \
                     JOIN threads t ON t.id = m.thread_id \
                     JOIN folders fo ON fo.id = t.folder_id \
                     WHERE messages_fts MATCH ?{where_extra} \
                     ORDER BY rank LIMIT ?"
                );
                (sql, vec![Value::Text(match_query)])
            }
            None => {
                let sql = format!(
                    "SELECT m.thread_id, m.id, m.subject, substr(m.body_text, 1, 160), \
                            m.from_name, m.date \
                     FROM messages m \
                     JOIN threads t ON t.id = m.thread_id \
                     JOIN folders fo ON fo.id = t.folder_id \
                     WHERE 1 = 1{where_extra} \
                     ORDER BY m.date DESC LIMIT ?"
                );
                (sql, Vec::new())
            }
        };

        args.extend(filter_args);
        args.push(Value::Integer(limit.max(1)));

        let mut stmt = conn.prepare(&sql)?;
        let hits = stmt
            .query_map(params_from_iter(args), |r| {
                Ok(SearchHit {
                    thread_id: r.get(0)?,
                    message_id: r.get(1)?,
                    subject: r.get(2)?,
                    snippet: r.get(3)?,
                    sender: r.get(4)?,
                    date: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(hits)
    }

    // ------------------------------------------------------------ write side

    /// Adds a configured account and drops the demo mailbox the first time a
    /// real one appears, so the inbox is never a mix of demo and live mail.
    pub fn add_account(&self, input: &NewAccount) -> Result<Account> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;

        for demo_id in DEMO_ACCOUNT_IDS {
            tx.execute("DELETE FROM accounts WHERE id = ?1", params![demo_id])?;
        }

        let existing: i64 =
            tx.query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))?;
        let color = ACCOUNT_COLORS[(existing as usize) % ACCOUNT_COLORS.len()].to_string();
        let id = format!("acc-{}", uuid::Uuid::new_v4());
        let username = input
            .username
            .clone()
            .filter(|u| !u.trim().is_empty())
            .unwrap_or_else(|| input.email.clone());

        tx.execute(
            "INSERT INTO accounts(id, name, provider, email, color, username, imap_host, imap_port, \
             imap_security, smtp_host, smtp_port, smtp_security) \
             VALUES (?1, ?2, 'imap', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                id,
                input.name.trim(),
                input.email.trim(),
                color,
                username,
                input.imap_host.trim(),
                input.imap_port,
                input.imap_security,
                input.smtp_host.trim(),
                input.smtp_port,
                input.smtp_security,
            ],
        )?;
        tx.commit()?;

        Ok(Account {
            id,
            name: input.name.trim().to_string(),
            provider: "imap".to_string(),
            email: input.email.trim().to_string(),
            color,
            username,
            imap_host: input.imap_host.trim().to_string(),
            imap_port: input.imap_port,
            imap_security: input.imap_security.clone(),
            smtp_host: input.smtp_host.trim().to_string(),
            smtp_port: input.smtp_port,
            smtp_security: input.smtp_security.clone(),
            last_sync_at: 0,
        })
    }

    pub fn update_account_settings(
        &self,
        account_id: &str,
        name: &str,
        username: &str,
        imap_host: &str,
        imap_port: i64,
        smtp_host: &str,
        smtp_port: i64,
    ) -> Result<Account> {
        let conn = self.lock();
        conn.execute(
            "UPDATE accounts SET name = ?2, username = ?3, imap_host = ?4, imap_port = ?5, \
             smtp_host = ?6, smtp_port = ?7 WHERE id = ?1",
            params![
                account_id,
                name.trim(),
                username.trim(),
                imap_host.trim(),
                imap_port,
                smtp_host.trim(),
                smtp_port
            ],
        )?;
        conn.query_row(
            &format!("SELECT {ACCOUNT_COLUMNS} FROM accounts WHERE id = ?1"),
            params![account_id],
            row_to_account,
        )
        .optional()?
        .ok_or_else(|| anyhow::anyhow!("аккаунт не найден"))
    }

    pub fn remove_account(&self, account_id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])?;
        conn.execute("DELETE FROM rules WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM draft_map WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM account_stamps WHERE account_id = ?1", params![account_id])?;
        Ok(())
    }

    pub fn upsert_folder(
        &self,
        account_id: &str,
        name: &str,
        kind: FolderKind,
        position: i64,
    ) -> Result<String> {
        let conn = self.lock();
        let id = format!("{}:{}", account_id, slug(name));
        conn.execute(
            "INSERT INTO folders(id, account_id, name, kind, position) VALUES (?1, ?2, ?3, ?4, ?5) \
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, \
             position = excluded.position",
            params![id, account_id, name, kind.as_str(), position],
        )?;
        Ok(id)
    }

    pub fn upsert_incoming(&self, incoming: &IncomingMessage) -> Result<String> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let (thread_id, is_new) = upsert_incoming_tx(&tx, incoming)?;
        tx.commit()?;
        drop(conn);

        if is_new {
            let _ = self.apply_rules(incoming, &thread_id);
        }
        Ok(thread_id)
    }

    /// Saves a fetched IMAP batch in one transaction. Thread recomputation and
    /// people counters still run per message, but the commit happens once.
    pub fn upsert_incoming_batch(&self, messages: &[IncomingMessage]) -> Result<Vec<String>> {
        if messages.is_empty() {
            return Ok(Vec::new());
        }
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let mut ids = Vec::with_capacity(messages.len());
        let mut fresh = Vec::new();
        for (index, incoming) in messages.iter().enumerate() {
            let (thread_id, is_new) = upsert_incoming_tx(&tx, incoming)?;
            if is_new {
                fresh.push(index);
            }
            ids.push(thread_id);
        }
        tx.commit()?;
        drop(conn);

        for index in fresh {
            if let Some(incoming) = messages.get(index) {
                let _ = self.apply_rules(incoming, &ids[index]);
            }
        }
        Ok(ids)
    }

    /// Stores a sent copy locally. Replies join their thread; new messages
    /// either join a thread with the same subject or create one in the local
    /// Sent folder (servers often do not expose one over IMAP).
    pub fn record_outgoing(
        &self,
        account: &Account,
        input: &OutgoingMessage,
        now_ms: i64,
    ) -> Result<String> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;

        let folder_id: String = match tx
            .query_row(
                "SELECT id FROM folders WHERE account_id = ?1 AND kind = 'sent' LIMIT 1",
                params![account.id],
                |r| r.get(0),
            )
            .optional()?
        {
            Some(id) => id,
            None => {
                let id = format!("{}:__sent", account.id);
                tx.execute(
                    "INSERT OR IGNORE INTO folders(id, account_id, name, kind, position) \
                     VALUES (?1, ?2, 'Отправленные', 'sent', 500)",
                    params![id, account.id],
                )?;
                id
            }
        };

        let key = crate::mail::thread_key(&input.subject, None);
        let by_id: Option<String> = match input.thread_id.as_ref() {
            Some(thread_id) => tx
                .query_row(
                    "SELECT id FROM threads WHERE id = ?1",
                    params![thread_id],
                    |r| r.get(0),
                )
                .optional()?,
            None => None,
        };
        let existing = match by_id {
            Some(id) => Some(id),
            None => tx
                .query_row(
                    "SELECT id FROM threads WHERE account_id = ?1 AND thread_key = ?2 AND thread_key <> ''",
                    params![account.id, key],
                    |r| r.get(0),
                )
                .optional()?,
        };

        let thread_id = match existing {
            Some(id) => id,
            None => {
                let id = format!("th-{}", uuid::Uuid::new_v4());
                tx.execute(
                    "INSERT INTO threads(id, account_id, folder_id, thread_key, subject, snippet, \
                     participants, labels, last_message_at, unread, starred, has_attachments, message_count) \
                     VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, '[]', ?7, 0, 0, 0, 1)",
                    params![
                        id,
                        account.id,
                        folder_id,
                        key,
                        input.subject,
                        serde_json::to_string(&vec![Person::new(&account.name, &account.email)])?,
                        now_ms
                    ],
                )?;
                id
            }
        };

        let message_id = format!("sent-{}", uuid::Uuid::new_v4());
        tx.execute(
            "INSERT INTO messages(id, thread_id, account_id, mailbox, uid, message_id_header, \
             from_name, from_email, to_addr, cc_addr, subject, body_text, body_html, date, unread, has_attachments) \
             VALUES (?1, ?2, ?3, '__sent', 0, NULL, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, 0, ?11)",
            params![
                message_id,
                thread_id,
                account.id,
                account.name,
                account.email,
                serde_json::to_string(
                    &input
                        .to
                        .iter()
                        .map(|email| Person::new("", email))
                        .collect::<Vec<_>>(),
                )?,
                serde_json::to_string(
                    &input
                        .cc
                        .iter()
                        .map(|email| Person::new("", email))
                        .collect::<Vec<_>>(),
                )?,
                input.subject,
                input.body,
                now_ms,
                if input.attachments.is_empty() { 0 } else { 1 }
            ],
        )?;

        for person in input.to.iter().chain(input.cc.iter()) {
            tx.execute(
                "INSERT INTO people(email, name, sent, received, last_seen) VALUES (?1, '', 1, 0, ?2) \
                 ON CONFLICT(email) DO UPDATE SET sent = people.sent + 1, \
                 last_seen = MAX(people.last_seen, excluded.last_seen)",
                params![person, now_ms],
            )?;
        }

        for (index, path) in input.attachments.iter().enumerate() {
            let data = std::fs::read(path)?;
            let filename = std::path::Path::new(path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("attachment")
                .to_string();
            let mime = mime_guess::from_path(path).first_or_octet_stream().to_string();
            tx.execute(
                "INSERT INTO attachments(id, message_id, filename, mime, size, data) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    format!("{message_id}:att:{index}"),
                    message_id,
                    filename,
                    mime,
                    data.len() as i64,
                    data
                ],
            )?;
        }

        refresh_thread(&tx, &thread_id)?;
        tx.commit()?;
        Ok(thread_id)
    }

    /// Autocomplete for the composer: people you write to or hear from.
    pub fn suggest_people(&self, query: &str, limit: i64) -> Result<Vec<PersonSuggestion>> {
        let conn = self.lock();
        let like = like_contains(query.trim());
        let mut stmt = conn.prepare(
            "SELECT email, name, sent, received, last_seen FROM people \
             WHERE ?1 = '%%' OR ulower(email) LIKE ?1 ESCAPE '\\' OR ulower(name) LIKE ?1 ESCAPE '\\' \
             ORDER BY (sent * 2 + received) DESC, last_seen DESC LIMIT ?2",
        )?;
        let rows = stmt
            .query_map(params![like, limit.max(1)], |r| {
                Ok(PersonSuggestion {
                    email: r.get(0)?,
                    name: r.get(1)?,
                    sent: r.get(2)?,
                    received: r.get(3)?,
                    last_seen: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Messages exchanged with one address. `sent` means mail from one of the
    /// configured accounts, with the contact in To or Cc; anything else is
    /// treated as received from that address.
    pub fn list_contact_messages(
        &self,
        email: &str,
        direction: &str,
        limit: i64,
    ) -> Result<Vec<ContactMessage>> {
        let email = email.trim().to_lowercase();
        if email.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.lock();
        let sql = if direction.eq_ignore_ascii_case("sent") {
            "SELECT m.thread_id, m.id, m.subject, substr(m.body_text, 1, 180), m.date, m.unread \
             FROM messages m \
             WHERE EXISTS (SELECT 1 FROM accounts a WHERE ulower(a.email) = ulower(m.from_email)) \
               AND (instr(ulower(m.to_addr), ?1) > 0 OR instr(ulower(m.cc_addr), ?1) > 0) \
             ORDER BY m.date DESC LIMIT ?2"
        } else {
            "SELECT m.thread_id, m.id, m.subject, substr(m.body_text, 1, 180), m.date, m.unread \
             FROM messages m \
             WHERE ulower(m.from_email) = ?1 \
             ORDER BY m.date DESC LIMIT ?2"
        };
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt
            .query_map(params![email, limit.clamp(1, 500)], |r| {
                Ok(ContactMessage {
                    thread_id: r.get(0)?,
                    message_id: r.get(1)?,
                    subject: r.get(2)?,
                    snippet: r.get(3)?,
                    date: r.get(4)?,
                    unread: r.get::<_, i64>(5)? != 0,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn list_rules(&self) -> Result<Vec<Rule>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, account_id, name, field, value, action, enabled, position \
             FROM rules ORDER BY position, rowid",
        )?;
        let rules = stmt
            .query_map([], |r| {
                Ok(Rule {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    name: r.get(2)?,
                    field: r.get(3)?,
                    value: r.get(4)?,
                    action: r.get(5)?,
                    enabled: r.get::<_, i64>(6)? != 0,
                    position: r.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rules)
    }

    pub fn add_rule(&self, input: &NewRule) -> Result<Rule> {
        let conn = self.lock();
        let position: i64 =
            conn.query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM rules", [], |r| r.get(0))?;
        let id = format!("rule-{}", uuid::Uuid::new_v4());
        conn.execute(
            "INSERT INTO rules(id, account_id, name, field, value, action, enabled, position) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)",
            params![
                id,
                input.account_id,
                input.name.trim(),
                input.field,
                input.value.trim(),
                input.action,
                position
            ],
        )?;
        Ok(Rule {
            id,
            account_id: input.account_id.clone(),
            name: input.name.trim().to_string(),
            field: input.field.clone(),
            value: input.value.trim().to_string(),
            action: input.action.clone(),
            enabled: true,
            position,
        })
    }

    pub fn set_rule_enabled(&self, id: &str, enabled: bool) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "UPDATE rules SET enabled = ?2 WHERE id = ?1",
            params![id, enabled as i64],
        )?;
        Ok(())
    }

    pub fn delete_rule(&self, id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute("DELETE FROM rules WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Applies enabled rules to a freshly inserted message.
    pub fn apply_rules(&self, incoming: &IncomingMessage, thread_id: &str) -> Result<usize> {
        let rules = self.list_rules()?;
        let mut applied = 0;

        for rule in rules {
            if !rule.enabled {
                continue;
            }
            if let Some(account_id) = &rule.account_id {
                if account_id != &incoming.account_id {
                    continue;
                }
            }
            let haystack = match rule.field.as_str() {
                "from" => format!("{} {}", incoming.from.name, incoming.from.email),
                "to" => incoming
                    .to
                    .iter()
                    .chain(incoming.cc.iter())
                    .map(|person| format!("{} {}", person.name, person.email))
                    .collect::<Vec<_>>()
                    .join(" "),
                _ => incoming.subject.clone(),
            };
            if !haystack
                .to_lowercase()
                .contains(&rule.value.to_lowercase())
            {
                continue;
            }

            let conn = self.lock();
            match rule.action.as_str() {
                "archive" => {
                    conn.execute(
                        "UPDATE threads SET archived = 1, trashed = 0 WHERE id = ?1",
                        params![thread_id],
                    )?;
                }
                "trash" => {
                    conn.execute(
                        "UPDATE threads SET trashed = 1, archived = 0 WHERE id = ?1",
                        params![thread_id],
                    )?;
                }
                "read" => {
                    conn.execute(
                        "UPDATE threads SET unread = 0 WHERE id = ?1",
                        params![thread_id],
                    )?;
                    conn.execute(
                        "UPDATE messages SET unread = 0 WHERE thread_id = ?1",
                        params![thread_id],
                    )?;
                }
                "star" => {
                    conn.execute(
                        "UPDATE threads SET starred = 1 WHERE id = ?1",
                        params![thread_id],
                    )?;
                }
                _ => {}
            }
            applied += 1;
        }

        Ok(applied)
    }

    pub fn draft_remote(&self, account_id: &str, draft_id: &str) -> Result<Option<String>> {
        let conn = self.lock();
        let remote = conn
            .query_row(
                "SELECT remote_id FROM draft_map WHERE account_id = ?1 AND draft_id = ?2",
                params![account_id, draft_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(remote)
    }

    pub fn set_draft_remote(&self, account_id: &str, draft_id: &str, remote_id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO draft_map(draft_id, account_id, remote_id) VALUES (?1, ?2, ?3) \
             ON CONFLICT(draft_id) DO UPDATE SET account_id = excluded.account_id, \
             remote_id = excluded.remote_id",
            params![draft_id, account_id, remote_id],
        )?;
        Ok(())
    }

    pub fn delete_draft_remote(&self, account_id: &str, draft_id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "DELETE FROM draft_map WHERE account_id = ?1 AND draft_id = ?2",
            params![account_id, draft_id],
        )?;
        Ok(())
    }

    pub fn gmail_history(&self, account_id: &str) -> Result<Option<String>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                "SELECT history_id FROM gmail_state WHERE account_id = ?1",
                params![account_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .filter(|value| !value.is_empty()))
    }

    pub fn set_gmail_history(&self, account_id: &str, history_id: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO gmail_state(account_id, history_id) VALUES (?1, ?2) \
             ON CONFLICT(account_id) DO UPDATE SET history_id = excluded.history_id",
            params![account_id, history_id],
        )?;
        Ok(())
    }

    pub fn folder_sync(&self, folder_id: &str) -> Result<Option<(i64, i64)>> {
        let conn = self.lock();
        Ok(conn
            .query_row(
                "SELECT uid_validity, last_uid FROM folder_sync WHERE folder_id = ?1",
                params![folder_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    }

    pub fn set_folder_sync(&self, folder_id: &str, uid_validity: i64, last_uid: i64) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO folder_sync(folder_id, uid_validity, last_uid) VALUES (?1, ?2, ?3) \
             ON CONFLICT(folder_id) DO UPDATE SET uid_validity = excluded.uid_validity, \
             last_uid = excluded.last_uid",
            params![folder_id, uid_validity, last_uid],
        )?;
        Ok(())
    }

    /// Clears archive/trash flags, returning threads to the inbox view.
    /// Threads that came from a provider archive/trash folder are moved back
    /// to the account inbox, otherwise the folder filter would keep them out.
    pub fn restore_threads(&self, thread_ids: &[String]) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for id in thread_ids {
            tx.execute(
                "UPDATE threads SET archived = 0, trashed = 0, \
                 folder_id = CASE \
                   WHEN (SELECT f.kind FROM folders f WHERE f.id = threads.folder_id) IN ('archive', 'trash') \
                   THEN COALESCE((SELECT f2.id FROM folders f2 \
                                  WHERE f2.account_id = threads.account_id AND f2.kind = 'inbox' LIMIT 1), threads.folder_id) \
                   ELSE folder_id END \
                 WHERE id = ?1",
                params![id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Restore the exact local flags an undo needs (archived stays archived).
    pub fn set_thread_flags(&self, thread_id: &str, archived: bool, trashed: bool) -> Result<()> {
        let conn = self.lock();
        if !archived && !trashed {
            conn.execute(
                "UPDATE threads SET archived = 0, trashed = 0, \
                 folder_id = CASE \
                   WHEN (SELECT f.kind FROM folders f WHERE f.id = threads.folder_id) IN ('archive', 'trash') \
                   THEN COALESCE((SELECT f2.id FROM folders f2 \
                                  WHERE f2.account_id = threads.account_id AND f2.kind = 'inbox' LIMIT 1), threads.folder_id) \
                   ELSE folder_id END \
                 WHERE id = ?1",
                params![thread_id],
            )?;
        } else {
            conn.execute(
                "UPDATE threads SET archived = ?2, trashed = ?3 WHERE id = ?1",
                params![thread_id, archived as i64, trashed as i64],
            )?;
        }
        Ok(())
    }

    pub fn set_thread_starred(&self, thread_id: &str, starred: bool) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "UPDATE threads SET starred = ?2 WHERE id = ?1",
            params![thread_id, starred as i64],
        )?;
        Ok(())
    }

    /// Applies a Gmail label change to an already stored message without
    /// downloading its raw body again. Returns false when the message is not
    /// local yet, so the caller can fall back to a full ingest.
    pub fn update_remote_metadata(
        &self,
        account_id: &str,
        remote_id: &str,
        folder_id: &str,
        mailbox: &str,
        unread: bool,
        starred: bool,
    ) -> Result<bool> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let found: Option<(String, String)> = tx
            .query_row(
                "SELECT id, thread_id FROM messages \
                 WHERE account_id = ?1 AND remote_id = ?2 LIMIT 1",
                params![account_id, remote_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((message_id, thread_id)) = found else {
            return Ok(false);
        };
        let folder_kind: String = tx
            .query_row(
                "SELECT kind FROM folders WHERE id = ?1",
                params![folder_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_default();
        tx.execute(
            "UPDATE messages SET mailbox = ?2, unread = ?3 WHERE id = ?1",
            params![message_id, mailbox, unread as i64],
        )?;
        // The folder is the authoritative Gmail label state: keep the local
        // archive flag in step so archive/inbox views agree with the labels.
        tx.execute(
            "UPDATE threads SET folder_id = ?2, starred = ?3, archived = ?4 WHERE id = ?1",
            params![
                thread_id,
                folder_id,
                starred as i64,
                (folder_kind == "archive") as i64
            ],
        )?;
        refresh_thread(&tx, &thread_id)?;
        tx.commit()?;
        Ok(true)
    }

    /// Drops messages by provider id (Gmail), cleaning empty threads.
    pub fn delete_messages_by_remote(&self, account_id: &str, remote_ids: &[String]) -> Result<usize> {
        if remote_ids.is_empty() {
            return Ok(0);
        }
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let placeholders = vec!["?"; remote_ids.len()].join(",");
        let sql = format!(
            "DELETE FROM messages WHERE account_id = ? AND remote_id IN ({placeholders})"
        );
        let mut args: Vec<Value> = vec![Value::Text(account_id.to_string())];
        args.extend(remote_ids.iter().map(|id| Value::Text(id.clone())));
        let removed = tx.execute(&sql, params_from_iter(args))?;
        tx.execute(
            "DELETE FROM threads WHERE id NOT IN (SELECT thread_id FROM messages)",
            [],
        )?;
        tx.commit()?;
        Ok(removed)
    }

    /// UIDs stored locally for a mailbox.
    pub fn folder_uids(&self, account_id: &str, mailbox: &str) -> Result<Vec<i64>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT uid FROM messages WHERE account_id = ?1 AND mailbox = ?2 AND uid > 0",
        )?;
        let uids = stmt
            .query_map(params![account_id, mailbox], |r| r.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(uids)
    }

    /// Cheap fingerprint of an account's local state. The background watcher
    /// compares it before and after a sync so a pass that downloaded the same
    /// data does not trigger a full UI reload.
    pub fn account_stamp(&self, account_id: &str) -> Result<i64> {
        let conn = self.lock();
        let stamp: i64 = conn
            .query_row(
                "SELECT stamp FROM account_stamps WHERE account_id = ?1",
                params![account_id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);
        Ok(stamp)
    }

    /// Removes messages that no longer exist on the server, then cleans up
    /// threads left without messages.
    pub fn delete_messages(
        &self,
        account_id: &str,
        mailbox: &str,
        uids: &[i64],
    ) -> Result<usize> {
        if uids.is_empty() {
            return Ok(0);
        }
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let placeholders = vec!["?"; uids.len()].join(",");
        let sql = format!(
            "DELETE FROM messages WHERE account_id = ? AND mailbox = ? AND uid IN ({placeholders})"
        );
        let mut args: Vec<Value> = vec![
            Value::Text(account_id.to_string()),
            Value::Text(mailbox.to_string()),
        ];
        args.extend(uids.iter().map(|uid| Value::Integer(*uid)));
        let removed = tx.execute(&sql, params_from_iter(args))?;
        tx.execute(
            "DELETE FROM threads WHERE id NOT IN (SELECT thread_id FROM messages)",
            [],
        )?;
        tx.commit()?;
        Ok(removed)
    }

    /// (account_id, mailbox, uid) for messages of the given threads.
    pub fn message_refs(
        &self,
        thread_ids: &[String],
    ) -> Result<Vec<(String, String, i64, Option<String>)>> {
        if thread_ids.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.lock();
        let placeholders = vec!["?"; thread_ids.len()].join(",");
        let sql = format!(
            "SELECT account_id, mailbox, uid, remote_id FROM messages \
             WHERE thread_id IN ({placeholders}) AND (uid > 0 OR remote_id IS NOT NULL)"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(params_from_iter(thread_ids.iter()), |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Adds an OAuth (Gmail) account: no IMAP host, password lives as a token
    /// blob in the secret store.
    pub fn add_oauth_account(&self, name: &str, email: &str) -> Result<Account> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;

        // Reconnecting Google must refresh the existing row, not add a second
        // Gmail account with the same address.
        let existing: Option<(String, String)> = tx
            .query_row(
                "SELECT id, color FROM accounts WHERE provider = 'gmail' AND lower(email) = lower(?1)",
                params![email],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((id, color)) = existing {
            tx.execute(
                "UPDATE accounts SET name = ?2, username = ?3 WHERE id = ?1",
                params![id, name, email],
            )?;
            let last_sync_at: i64 = tx.query_row(
                "SELECT last_sync_at FROM accounts WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            tx.commit()?;
            return Ok(Account {
                id,
                name: name.to_string(),
                provider: "gmail".to_string(),
                email: email.to_string(),
                color,
                username: email.to_string(),
                imap_host: String::new(),
                imap_port: 993,
                imap_security: "tls".to_string(),
                smtp_host: String::new(),
                smtp_port: 465,
                smtp_security: "tls".to_string(),
                last_sync_at,
            });
        }

        for demo_id in DEMO_ACCOUNT_IDS {
            tx.execute("DELETE FROM accounts WHERE id = ?1", params![demo_id])?;
        }
        let existing: i64 = tx.query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))?;
        let color = ACCOUNT_COLORS[(existing as usize) % ACCOUNT_COLORS.len()].to_string();
        let id = format!("acc-{}", uuid::Uuid::new_v4());
        tx.execute(
            "INSERT INTO accounts(id, name, provider, email, color, username, imap_host, imap_port, \
             imap_security, smtp_host, smtp_port, smtp_security) \
             VALUES (?1, ?2, 'gmail', ?3, ?4, ?3, '', 993, 'tls', '', 465, 'tls')",
            params![id, name, email, color],
        )?;
        tx.commit()?;
        Ok(Account {
            id,
            name: name.to_string(),
            provider: "gmail".to_string(),
            email: email.to_string(),
            color,
            username: email.to_string(),
            imap_host: String::new(),
            imap_port: 993,
            imap_security: "tls".to_string(),
            smtp_host: String::new(),
            smtp_port: 465,
            smtp_security: "tls".to_string(),
            last_sync_at: 0,
        })
    }

    /// Bytes of one stored attachment, for "save as".
    pub fn attachment_data(&self, attachment_id: &str) -> Result<Option<(String, Vec<u8>)>> {
        let conn = self.lock();
        let row = conn
            .query_row(
                "SELECT filename, data FROM attachments WHERE id = ?1",
                params![attachment_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
            )
            .optional()?;
        Ok(row)
    }

    pub fn set_last_sync(&self, account_id: &str, at_ms: i64) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "UPDATE accounts SET last_sync_at = ?2 WHERE id = ?1",
            params![account_id, at_ms],
        )?;
        Ok(())
    }

    pub fn set_thread_read(&self, thread_id: &str, read: bool) -> Result<()> {
        self.set_threads_read(&[thread_id.to_string()], read)
    }

    pub fn set_threads_read(&self, thread_ids: &[String], read: bool) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let flag = if read { 0 } else { 1 };
        for id in thread_ids {
            tx.execute(
                "UPDATE threads SET unread = ?2 WHERE id = ?1",
                params![id, flag],
            )?;
            tx.execute(
                "UPDATE messages SET unread = ?2 WHERE thread_id = ?1",
                params![id, flag],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn star_threads(&self, thread_ids: &[String], starred: bool) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let flag = if starred { 1 } else { 0 };
        for id in thread_ids {
            tx.execute(
                "UPDATE threads SET starred = ?2 WHERE id = ?1",
                params![id, flag],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn move_threads(&self, thread_ids: &[String], target_kind: &str) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;

        for id in thread_ids {
            match target_kind {
                // Archive and trash are local flags: providers disagree on
                // folders (Gmail has none at all), so the UI owns this state.
                "archive" => {
                    tx.execute(
                        "UPDATE threads SET archived = 1, trashed = 0 WHERE id = ?1",
                        params![id],
                    )?;
                }
                "trash" => {
                    tx.execute(
                        "UPDATE threads SET trashed = 1, archived = 0 WHERE id = ?1",
                        params![id],
                    )?;
                }
                "inbox" => {
                    tx.execute(
                        "UPDATE threads SET archived = 0, trashed = 0, \
                         folder_id = CASE \
                           WHEN (SELECT f.kind FROM folders f WHERE f.id = threads.folder_id) = 'archive' \
                           THEN COALESCE((SELECT f2.id FROM folders f2 \
                                          WHERE f2.account_id = threads.account_id AND f2.kind = 'inbox' LIMIT 1), threads.folder_id) \
                           ELSE folder_id END \
                         WHERE id = ?1",
                        params![id],
                    )?;
                }
                _ => {
                    tx.execute(
                        "UPDATE threads SET folder_id = ( \
                            SELECT f2.id FROM folders f2 \
                            JOIN threads t2 ON t2.id = ?1 \
                            WHERE f2.account_id = t2.account_id AND f2.kind = ?2 \
                            LIMIT 1) \
                         WHERE id = ?1 AND EXISTS ( \
                            SELECT 1 FROM folders f3 \
                            JOIN threads t3 ON t3.id = ?1 \
                            WHERE f3.account_id = t3.account_id AND f3.kind = ?2)",
                        params![id, target_kind],
                    )?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn toggle_star(&self, thread_id: &str) -> Result<bool> {
        let conn = self.lock();
        conn.execute(
            "UPDATE threads SET starred = 1 - starred WHERE id = ?1",
            params![thread_id],
        )?;
        let starred: i64 = conn.query_row(
            "SELECT starred FROM threads WHERE id = ?1",
            params![thread_id],
            |r| r.get(0),
        )?;
        Ok(starred != 0)
    }

    pub fn move_thread(&self, thread_id: &str, target_kind: &str) -> Result<()> {
        self.move_threads(&[thread_id.to_string()], target_kind)
    }

    pub fn snooze_threads(&self, thread_ids: &[String], until_ms: i64) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for id in thread_ids {
            tx.execute(
                "UPDATE threads SET snoozed_until = ?2 WHERE id = ?1",
                params![id, until_ms],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn unsnooze_threads(&self, thread_ids: &[String]) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        for id in thread_ids {
            tx.execute(
                "UPDATE threads SET snoozed_until = 0 WHERE id = ?1",
                params![id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn unread_total(&self) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            &format!(
                "SELECT COALESCE(SUM(unread), 0) FROM threads t \
                 JOIN folders f ON f.id = t.folder_id WHERE f.kind = 'inbox' \
                 AND t.archived = 0 AND t.trashed = 0 \
                 AND (t.snoozed_until = 0 OR t.snoozed_until <= {NOW_MS})"
            ),
            [],
            |r| r.get(0),
        )?)
    }
}

/// Columns added after the first schema version. SQLite has no
/// `ADD COLUMN IF NOT EXISTS`, so we check `table_info` first.
fn migrate_columns(conn: &Connection) {
    let additions: [(&str, &str, &str); 18] = [
        ("accounts", "username", "TEXT NOT NULL DEFAULT ''"),
        ("accounts", "imap_host", "TEXT NOT NULL DEFAULT ''"),
        ("accounts", "imap_port", "INTEGER NOT NULL DEFAULT 993"),
        ("accounts", "imap_security", "TEXT NOT NULL DEFAULT 'tls'"),
        ("accounts", "smtp_host", "TEXT NOT NULL DEFAULT ''"),
        ("accounts", "smtp_port", "INTEGER NOT NULL DEFAULT 465"),
        ("accounts", "smtp_security", "TEXT NOT NULL DEFAULT 'tls'"),
        ("accounts", "last_sync_at", "INTEGER NOT NULL DEFAULT 0"),
        ("threads", "thread_key", "TEXT"),
        ("threads", "snoozed_until", "INTEGER NOT NULL DEFAULT 0"),
        ("threads", "archived", "INTEGER NOT NULL DEFAULT 0"),
        ("threads", "trashed", "INTEGER NOT NULL DEFAULT 0"),
        ("messages", "mailbox", "TEXT NOT NULL DEFAULT ''"),
        ("messages", "uid", "INTEGER NOT NULL DEFAULT 0"),
        ("messages", "message_id_header", "TEXT"),
        ("messages", "remote_id", "TEXT"),
        ("messages", "list_unsubscribe", "TEXT"),
        ("messages", "list_unsubscribe_post", "TEXT"),
    ];

    for (table, column, decl) in additions {
        if !has_column(conn, table, column) {
            let sql = format!("ALTER TABLE {table} ADD COLUMN {column} {decl}");
            let _ = conn.execute(&sql, []);
        }
    }
}

fn has_column(conn: &Connection, table: &str, column: &str) -> bool {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return false;
    };
    let names: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    names.iter().any(|n| n == column)
}

fn row_to_account(r: &Row<'_>) -> rusqlite::Result<Account> {
    Ok(Account {
        id: r.get(0)?,
        name: r.get(1)?,
        provider: r.get(2)?,
        email: r.get(3)?,
        color: r.get(4)?,
        username: r.get(5)?,
        imap_host: r.get(6)?,
        imap_port: r.get(7)?,
        imap_security: r.get(8)?,
        smtp_host: r.get(9)?,
        smtp_port: r.get(10)?,
        smtp_security: r.get(11)?,
        last_sync_at: r.get(12)?,
    })
}

fn upsert_incoming_tx(
    tx: &rusqlite::Transaction<'_>,
    incoming: &IncomingMessage,
) -> Result<(String, bool)> {
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM threads WHERE account_id = ?1 AND thread_key = ?2 AND thread_key <> ''",
            params![incoming.account_id, incoming.thread_key],
            |r| r.get(0),
        )
        .optional()?;

    let was_new: i64 = tx.query_row(
        "SELECT COUNT(*) FROM messages WHERE id = ?1",
        params![incoming.id],
        |r| r.get(0),
    )?;

    let incoming_kind: String = tx
        .query_row(
            "SELECT kind FROM folders WHERE id = ?1",
            params![incoming.folder_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default();
    let incoming_archive = incoming_kind == "archive";

    let thread_id = match existing {
        Some(id) => {
            // An existing message changing labels (Gmail archive, trash,
            // move in another client) should move its thread as well.
            if was_new > 0 {
                let prev_kind: Option<String> = tx
                    .query_row(
                        "SELECT f.kind FROM threads t JOIN folders f ON f.id = t.folder_id \
                         WHERE t.id = ?1",
                        params![id],
                        |r| r.get(0),
                    )
                    .optional()?;
                tx.execute(
                    "UPDATE threads SET folder_id = ?2 WHERE id = ?1",
                    params![id, incoming.folder_id],
                )?;
                if incoming_archive {
                    tx.execute("UPDATE threads SET archived = 1 WHERE id = ?1", params![id])?;
                } else if prev_kind.as_deref() == Some("archive") {
                    tx.execute("UPDATE threads SET archived = 0 WHERE id = ?1", params![id])?;
                }
            }
            id
        }
        None => {
            let id = format!("th-{}", uuid::Uuid::new_v4());
            tx.execute(
                "INSERT INTO threads(id, account_id, folder_id, thread_key, subject, snippet, \
                 participants, labels, last_message_at, unread, starred, has_attachments, archived, message_count) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '[]', ?8, ?9, 0, ?10, ?11, 1)",
                params![
                    id,
                    incoming.account_id,
                    incoming.folder_id,
                    incoming.thread_key,
                    incoming.subject,
                    snippet_of(&incoming.body_text),
                    serde_json::to_string(&vec![incoming.from.clone()])?,
                    incoming.date,
                    incoming.unread as i64,
                    incoming.has_attachments as i64,
                    incoming_archive as i64,
                ],
            )?;
            id
        }
    };

    tx.execute(
        "INSERT INTO messages(id, thread_id, account_id, mailbox, uid, \
         message_id_header, remote_id, from_name, from_email, to_addr, cc_addr, subject, \
         body_text, body_html, date, unread, has_attachments, list_unsubscribe, \
         list_unsubscribe_post) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19) \
         ON CONFLICT(id) DO UPDATE SET \
         thread_id = excluded.thread_id, account_id = excluded.account_id, \
         mailbox = excluded.mailbox, uid = excluded.uid, \
         remote_id = excluded.remote_id, \
         date = CASE WHEN excluded.date = 0 THEN messages.date ELSE excluded.date END, \
         has_attachments = excluded.has_attachments, \
         list_unsubscribe = COALESCE(excluded.list_unsubscribe, messages.list_unsubscribe), \
         list_unsubscribe_post = COALESCE(excluded.list_unsubscribe_post, messages.list_unsubscribe_post)",
        params![
            incoming.id,
            thread_id,
            incoming.account_id,
            incoming.mailbox,
            incoming.uid,
            incoming.message_id_header,
            incoming.remote_id,
            incoming.from.name,
            incoming.from.email,
            serde_json::to_string(&incoming.to)?,
            serde_json::to_string(&incoming.cc)?,
            incoming.subject,
            incoming.body_text,
            incoming.body_html,
            incoming.date,
            incoming.unread as i64,
            incoming.has_attachments as i64,
            incoming.list_unsubscribe,
            incoming.list_unsubscribe_post,
        ],
    )?;

    if was_new == 0 {
        record_message_people(tx, incoming)?;

        for attachment in &incoming.attachments {
            tx.execute(
                "INSERT INTO attachments(id, message_id, filename, mime, size, data) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    attachment.id,
                    incoming.id,
                    attachment.filename,
                    attachment.mime,
                    attachment.data.len() as i64,
                    &attachment.data
                ],
            )?;
        }
    }

    if was_new == 0 && incoming_kind == "inbox" {
        // New mail in the conversation brings it back to the inbox: clear the
        // archive flag and repair the folder when a Gmail label-only pass had
        // left the thread in the synthetic ARCHIVE folder.
        tx.execute(
            "UPDATE threads SET folder_id = ?2, archived = 0 \
             WHERE id = ?1 AND ?3 >= last_message_at",
            params![thread_id, incoming.folder_id, incoming.date],
        )?;
    }

    refresh_thread(tx, &thread_id)?;
    Ok((thread_id, was_new == 0))
}

fn refresh_thread(tx: &Connection, thread_id: &str) -> Result<()> {
    let (count, last_at, attachments): (i64, i64, i64) = tx.query_row(
        "SELECT COUNT(*), COALESCE(MAX(date), 0), COALESCE(MAX(has_attachments), 0) \
         FROM messages WHERE thread_id = ?1",
        params![thread_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let unread: i64 = tx.query_row(
        "SELECT COALESCE(MAX(unread), 0) FROM messages WHERE thread_id = ?1",
        params![thread_id],
        |r| r.get(0),
    )?;
    let snippet: String = tx
        .query_row(
            "SELECT body_text FROM messages WHERE thread_id = ?1 ORDER BY date DESC LIMIT 1",
            params![thread_id],
            |r| r.get(0),
        )
        .unwrap_or_default();
    let mut stmt = tx.prepare(
        "SELECT DISTINCT from_name, from_email FROM messages WHERE thread_id = ?1 \
         ORDER BY date DESC LIMIT 6",
    )?;
    let people: Vec<Person> = stmt
        .query_map(params![thread_id], |r| {
            Ok(Person::new(&r.get::<_, String>(0)?, &r.get::<_, String>(1)?))
        })?
        .filter_map(|p| p.ok())
        .collect();

    tx.execute(
        "UPDATE threads SET message_count = ?2, last_message_at = ?3, has_attachments = ?4, \
         unread = ?5, snippet = ?6, participants = ?7 WHERE id = ?1",
        params![
            thread_id,
            count,
            last_at,
            attachments,
            unread,
            snippet_of(&snippet),
            serde_json::to_string(&people)?,
        ],
    )?;
    Ok(())
}

fn snippet_of(body: &str) -> String {
    let collapsed = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out: String = collapsed.chars().take(180).collect();
    if collapsed.chars().count() > 180 {
        out.push('…');
    }
    out
}

fn slug(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn folder_kind(value: &str) -> FolderKind {
    match value {
        "inbox" => FolderKind::Inbox,
        "sent" => FolderKind::Sent,
        "drafts" => FolderKind::Drafts,
        "archive" => FolderKind::Archive,
        "trash" => FolderKind::Trash,
        "spam" => FolderKind::Spam,
        _ => FolderKind::Custom,
    }
}

#[derive(Default)]
struct PersonCount {
    name: String,
    sent: i64,
    received: i64,
    last_seen: i64,
}

fn bump_person(
    people: &mut BTreeMap<String, PersonCount>,
    person: &Person,
    sent: bool,
    date: i64,
) {
    let email = person.email.trim().to_lowercase();
    if email.is_empty() {
        return;
    }
    let entry = people.entry(email).or_default();
    if entry.name.is_empty() && !person.name.trim().is_empty() {
        entry.name = person.name.trim().to_string();
    }
    if sent {
        entry.sent += 1;
    } else {
        entry.received += 1;
    }
    entry.last_seen = entry.last_seen.max(date);
}

fn record_message_people(
    tx: &rusqlite::Transaction<'_>,
    incoming: &IncomingMessage,
) -> Result<()> {
    let own: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE ulower(email) = ulower(?1)",
        params![incoming.from.email],
        |r| r.get(0),
    )?;

    if own == 0 {
        tx.execute(
            "INSERT INTO people(email, name, received, sent, last_seen) VALUES (?1, ?2, 1, 0, ?3) \
             ON CONFLICT(email) DO UPDATE SET \
             name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE people.name END, \
             received = people.received + 1, \
             last_seen = MAX(people.last_seen, excluded.last_seen)",
            params![incoming.from.email, incoming.from.name, incoming.date],
        )?;
        return Ok(());
    }

    for person in incoming.to.iter().chain(incoming.cc.iter()) {
        if person.email.trim().is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO people(email, name, sent, received, last_seen) VALUES (?1, ?2, 1, 0, ?3) \
             ON CONFLICT(email) DO UPDATE SET \
             name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE people.name END, \
             sent = people.sent + 1, \
             last_seen = MAX(people.last_seen, excluded.last_seen)",
            params![person.email, person.name, incoming.date],
        )?;
    }
    Ok(())
}

fn parse_people(raw: String) -> Vec<Person> {
    serde_json::from_str(&raw).unwrap_or_default()
}

fn row_to_thread(r: &Row<'_>) -> rusqlite::Result<ThreadSummary> {
    Ok(ThreadSummary {
        id: r.get(0)?,
        account_id: r.get(1)?,
        account_color: r.get(2)?,
        folder_id: r.get(3)?,
        folder_kind: folder_kind(&r.get::<_, String>(4)?),
        subject: r.get(5)?,
        snippet: r.get(6)?,
        participants: parse_people(r.get::<_, String>(7)?),
        labels: parse_people_labels(r.get::<_, String>(8)?),
        last_message_at: r.get(9)?,
        unread: r.get::<_, i64>(10)? != 0,
        starred: r.get::<_, i64>(11)? != 0,
        has_attachments: r.get::<_, i64>(12)? != 0,
        message_count: r.get(13)?,
        snoozed_until: r.get(14)?,
        archived: r.get::<_, i64>(15)? != 0,
        trashed: r.get::<_, i64>(16)? != 0,
    })
}

fn parse_people_labels(raw: String) -> Vec<String> {
    serde_json::from_str(&raw).unwrap_or_default()
}

/// Turn free text into a safe FTS5 query: each token becomes a prefix match.
fn build_match_query(input: &str) -> String {
    input
        .split_whitespace()
        .map(|token| {
            token
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '@' || *c == '.' || *c == '-' || *c == '_')
                .collect::<String>()
        })
        .filter(|token| !token.is_empty())
        .map(|token| format!("\"{token}\"*"))
        .collect::<Vec<_>>()
        .join(" ")
}


#[derive(Default)]
struct ParsedSearch {
    match_query: Option<String>,
    from: Option<String>,
    to: Option<String>,
    subject: Option<String>,
    kind: Option<String>,
    has_attachment: bool,
    unread: Option<bool>,
}

impl ParsedSearch {
    fn is_empty(&self) -> bool {
        self.match_query.is_none()
            && self.from.is_none()
            && self.to.is_none()
            && self.subject.is_none()
            && self.kind.is_none()
            && !self.has_attachment
            && self.unread.is_none()
    }
}

/// Builds a literal LIKE-substring pattern: user input `%`, `_` and `\`
/// must not turn into wildcards in `from:`, `subject:` or contact filters.
fn like_contains(value: &str) -> String {
    let escaped = value
        .to_lowercase()
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

fn parse_search(input: &str) -> ParsedSearch {
    let mut parsed = ParsedSearch::default();
    let mut terms: Vec<&str> = Vec::new();

    for token in input.split_whitespace() {
        if let Some(value) = token.strip_prefix("from:") {
            parsed.from = Some(value.to_string());
        } else if let Some(value) = token.strip_prefix("to:") {
            parsed.to = Some(value.to_string());
        } else if let Some(value) = token.strip_prefix("subject:") {
            parsed.subject = Some(value.to_string());
        } else if let Some(value) = token.strip_prefix("in:") {
            parsed.kind = Some(value.to_lowercase());
        } else if token.eq_ignore_ascii_case("has:attachment") {
            parsed.has_attachment = true;
        } else if token.eq_ignore_ascii_case("is:unread") {
            parsed.unread = Some(true);
        } else if token.eq_ignore_ascii_case("is:read") {
            parsed.unread = Some(false);
        } else {
            terms.push(token);
        }
    }

    let joined = terms.join(" ");
    let match_query = build_match_query(&joined);
    if !match_query.is_empty() {
        parsed.match_query = Some(match_query);
    }
    parsed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_and_lists_inbox() {
        let store = Store::open_in_memory().unwrap();
        let boot = store.bootstrap().unwrap();
        assert!(boot.accounts.len() >= 2);
        let threads = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert!(!threads.is_empty());
        assert!(threads.windows(2).all(|w| w[0].last_message_at >= w[1].last_message_at));
    }

    #[test]
    fn search_finds_russian_text() {
        let store = Store::open_in_memory().unwrap();
        let hits = store.search("смета", 10).unwrap();
        assert!(!hits.is_empty(), "expected demo data to mention смета");
    }

    #[test]
    fn contact_history_splits_sent_and_received() {
        let store = Store::open_in_memory().unwrap();

        let sent = store
            .list_contact_messages("office@rent.ru", "sent", 50)
            .unwrap();
        assert_eq!(sent.len(), 1);
        assert!(sent[0].subject.to_lowercase().contains("аренда"));

        let to_max = store
            .list_contact_messages("max@studiosever.ru", "sent", 50)
            .unwrap();
        assert_eq!(to_max.len(), 1);

        let from_max = store
            .list_contact_messages("max@studiosever.ru", "received", 50)
            .unwrap();
        assert_eq!(from_max.len(), 2);
        assert!(from_max.windows(2).all(|w| w[0].date >= w[1].date));
    }

    #[test]
    fn people_counts_match_contact_history() {
        let store = Store::open_in_memory().unwrap();
        let person = store
            .suggest_people("max@studiosever.ru", 10)
            .unwrap()
            .into_iter()
            .find(|p| p.email == "max@studiosever.ru")
            .expect("max is in the address book");
        let sent = store
            .list_contact_messages("max@studiosever.ru", "sent", 50)
            .unwrap();
        let received = store
            .list_contact_messages("max@studiosever.ru", "received", 50)
            .unwrap();
        assert_eq!(person.sent, sent.len() as i64);
        assert_eq!(person.received, received.len() as i64);
    }

    #[test]
    fn search_operators_work() {
        let store = Store::open_in_memory().unwrap();
        assert!(!store.search("from:olga", 20).unwrap().is_empty(), "from:");
        assert!(!store.search("subject:смета", 20).unwrap().is_empty(), "subject:");
        assert!(!store.search("has:attachment", 20).unwrap().is_empty(), "has:");
        let archived = store.search("in:archive", 20).unwrap();
        assert!(archived.iter().any(|hit| hit.subject.contains("Квитанция")));
        assert!(!store.search("is:unread", 20).unwrap().is_empty());
    }

    #[test]
    fn read_and_star_roundtrip() {
        let store = Store::open_in_memory().unwrap();
        let threads = store.list_threads(&ThreadFilter::inbox()).unwrap();
        let id = &threads[0].id;
        store.set_thread_read(id, true).unwrap();
        let detail = store.get_thread(id).unwrap().unwrap();
        assert!(!detail.thread.unread);
        assert!(detail.messages.iter().all(|m| !m.unread));
        let starred = store.toggle_star(id).unwrap();
        assert!(starred);
    }

    fn real_account() -> NewAccount {
        NewAccount {
            name: "Работа".to_string(),
            email: "me@example.com".to_string(),
            password: "secret".to_string(),
            username: None,
            imap_host: "imap.example.com".to_string(),
            imap_port: 993,
            imap_security: "tls".to_string(),
            smtp_host: "smtp.example.com".to_string(),
            smtp_port: 465,
            smtp_security: "tls".to_string(),
        }
    }

    #[test]
    fn adding_a_real_account_drops_the_demo() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let boot = store.bootstrap().unwrap();
        assert_eq!(boot.accounts.len(), 1);
        assert_eq!(boot.accounts[0].id, account.id);
        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());
    }

    #[test]
    fn incoming_messages_group_into_one_thread() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();

        for (uid, subject) in [(1, "Re: Отчёт"), (2, "Re: Отчёт")] {
            store
                .upsert_incoming(&IncomingMessage {
                    id: format!("{}:INBOX:{}", account.id, uid),
                    account_id: account.id.clone(),
                    folder_id: folder.clone(),
                    mailbox: "INBOX".to_string(),
                    uid,
                    thread_key: "отчёт".to_string(),
                    subject: subject.to_string(),
                    from: Person::new("Анна", "anna@example.com"),
                    to: vec![],
                    cc: vec![],
                    body_text: format!("Письмо {uid}"),
                    body_html: None,
                    date: 1_700_000_000_000 + uid,
                    unread: uid == 2,
                    has_attachments: false,
                    message_id_header: None,
                    remote_id: None,
                    attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
                })
                .unwrap();
        }

        let counters = store.bootstrap().unwrap();
        assert_eq!(counters.folders[0].unread, 1);
        let threads = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert_eq!(threads.len(), 1);
        assert_eq!(threads[0].message_count, 2);
        assert_eq!(threads[0].snippet, "Письмо 2");
    }

    #[test]
    fn outgoing_is_recorded_in_sent() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let input = OutgoingMessage {
            account_id: account.id.clone(),
            to: vec!["anna@example.com".to_string()],
            cc: vec![],
            bcc: vec![],
            subject: "Привет".to_string(),
            body: "Текст письма".to_string(),
            thread_id: None,
            attachments: vec![],
                    
        };
        let thread_id = store
            .record_outgoing(&account, &input, 1_700_000_000_000)
            .unwrap();

        let sent_view = ThreadFilter {
            view: "sent".to_string(),
            ..ThreadFilter::inbox()
        };
        let threads = store.list_threads(&sent_view).unwrap();
        assert_eq!(threads.len(), 1);
        assert_eq!(threads[0].id, thread_id);
        assert_eq!(threads[0].snippet, "Текст письма");

        let detail = store.get_thread(&thread_id).unwrap().unwrap();
        assert_eq!(detail.messages.len(), 1);
        assert_eq!(detail.messages[0].to[0].email, "anna@example.com");
    }

    #[test]
    fn deleting_messages_cleans_empty_threads() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        for (uid, key) in [(1, "один"), (2, "два")] {
            store
                .upsert_incoming(&IncomingMessage {
                    id: format!("{}:INBOX:{}", account.id, uid),
                    account_id: account.id.clone(),
                    folder_id: folder.clone(),
                    mailbox: "INBOX".to_string(),
                    uid,
                    thread_key: key.to_string(),
                    subject: key.to_string(),
                    from: Person::new("Анна", "anna@example.com"),
                    to: vec![],
                    cc: vec![],
                    body_text: "Текст".to_string(),
                    body_html: None,
                    date: 1_700_000_000_000 + uid,
                    unread: false,
                    has_attachments: false,
                    message_id_header: None,
                    remote_id: None,
                    attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
                })
                .unwrap();
        }
        assert_eq!(store.list_threads(&ThreadFilter::inbox()).unwrap().len(), 2);
        store.delete_messages(&account.id, "INBOX", &[1]).unwrap();
        assert_eq!(store.list_threads(&ThreadFilter::inbox()).unwrap().len(), 1);
    }

    #[test]
    fn starred_mail_stays_in_favorites_after_archive() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let thread_id = store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:21", account.id),
                account_id: account.id.clone(),
                folder_id: folder,
                mailbox: "INBOX".to_string(),
                uid: 21,
                thread_key: "избранное".to_string(),
                subject: "Избранное".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: false,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
            })
            .unwrap();

        store.set_thread_starred(&thread_id, true).unwrap();
        store.move_threads(&[thread_id], "archive").unwrap();

        let starred = ThreadFilter {
            view: "starred".to_string(),
            ..ThreadFilter::inbox()
        };
        let threads = store.list_threads(&starred).unwrap();
        assert_eq!(threads.len(), 1);
        assert!(threads[0].starred);

        let counts = store.bootstrap().unwrap();
        let starred_total = counts
            .account_views
            .iter()
            .find(|view| view.view == "starred")
            .map(|view| view.total)
            .unwrap_or_default();
        assert_eq!(starred_total, 1);
    }

    #[test]
    fn archive_flag_hides_from_inbox_and_shows_in_archive() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:9", account.id),
                account_id: account.id.clone(),
                folder_id: folder,
                mailbox: "INBOX".to_string(),
                uid: 9,
                thread_key: "готово".to_string(),
                subject: "Готово".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Сделано".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: true,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
            })
            .unwrap();

        let ids: Vec<String> = store
            .list_threads(&ThreadFilter::inbox())
            .unwrap()
            .iter()
            .map(|t| t.id.clone())
            .collect();
        store.move_threads(&ids, "archive").unwrap();

        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());
        let archive_view = ThreadFilter {
            view: "archive".to_string(),
            ..ThreadFilter::inbox()
        };
        assert_eq!(store.list_threads(&archive_view).unwrap().len(), 1);

        let boot = store.bootstrap().unwrap();
        assert_eq!(boot.snoozed, 0);
        let archive_count = boot
            .account_views
            .iter()
            .find(|v| v.view == "archive")
            .map(|v| v.total)
            .unwrap_or_default();
        assert_eq!(archive_count, 1);

        // Back to the inbox restores it.
        store.move_threads(&ids, "inbox").unwrap();
        assert_eq!(store.list_threads(&ThreadFilter::inbox()).unwrap().len(), 1);
    }

    #[test]
    fn rule_archives_new_mail() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        store
            .add_rule(&NewRule {
                account_id: None,
                name: "От Анны".to_string(),
                field: "from".to_string(),
                value: "anna".to_string(),
                action: "archive".to_string(),
            })
            .unwrap();

        store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:11", account.id),
                account_id: account.id.clone(),
                folder_id: folder,
                mailbox: "INBOX".to_string(),
                uid: 11,
                thread_key: "правило".to_string(),
                subject: "Новое письмо".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: true,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
            })
            .unwrap();

        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());
        let archive_view = ThreadFilter {
            view: "archive".to_string(),
            ..ThreadFilter::inbox()
        };
        assert_eq!(store.list_threads(&archive_view).unwrap().len(), 1);
    }

    #[test]
    fn snoozed_threads_leave_inbox_until_later() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:1", account.id),
                account_id: account.id.clone(),
                folder_id: folder,
                mailbox: "INBOX".to_string(),
                uid: 1,
                thread_key: "позже".to_string(),
                subject: "Позже".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Отложи меня".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: true,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
            })
            .unwrap();

        let ids: Vec<String> = store
            .list_threads(&ThreadFilter::inbox())
            .unwrap()
            .iter()
            .map(|t| t.id.clone())
            .collect();
        assert_eq!(ids.len(), 1);

        let until = chrono::Utc::now().timestamp_millis() + 3_600_000;
        store.snooze_threads(&ids, until).unwrap();

        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());
        let boot = store.bootstrap().unwrap();
        assert_eq!(boot.snoozed, 1);
        assert_eq!(boot.folders[0].total, 0);

        let snoozed_filter = ThreadFilter {
            view: "snoozed".to_string(),
            ..ThreadFilter::inbox()
        };
        assert_eq!(store.list_threads(&snoozed_filter).unwrap().len(), 1);

        store.unsnooze_threads(&ids).unwrap();
        assert_eq!(store.list_threads(&ThreadFilter::inbox()).unwrap().len(), 1);
    }

    #[test]
    fn unread_survives_reinsert_without_duplicates() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let folder = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let build = || IncomingMessage {
            id: format!("{}:INBOX:7", account.id),
            account_id: account.id.clone(),
            folder_id: folder.clone(),
            mailbox: "INBOX".to_string(),
            uid: 7,
            thread_key: "один".to_string(),
            subject: "Один".to_string(),
            from: Person::new("Анна", "anna@example.com"),
            to: vec![],
            cc: vec![],
            body_text: "Привет".to_string(),
            body_html: None,
            date: 1_700_000_000_000,
            unread: true,
            has_attachments: false,
            message_id_header: None,
            remote_id: None,
            attachments: vec![],
                    list_unsubscribe: None,
                    list_unsubscribe_post: None,
        };
        store.upsert_incoming(&build()).unwrap();
        store.upsert_incoming(&build()).unwrap();
        let threads = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert_eq!(threads.len(), 1);
        assert_eq!(threads[0].message_count, 1);
    }

    #[test]
    fn unarchive_from_provider_archive_folder_returns_to_inbox() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let inbox = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let archive = store
            .upsert_folder(&account.id, "ARCHIVE", FolderKind::Archive, 1)
            .unwrap();
        let thread_id = store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:gmail:old", account.id),
                account_id: account.id.clone(),
                folder_id: archive,
                mailbox: "GMAIL".to_string(),
                uid: 0,
                thread_key: "gmail-thread-1".to_string(),
                subject: "Старое письмо".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: false,
                has_attachments: false,
                message_id_header: None,
                remote_id: Some("old".to_string()),
                attachments: vec![],
                list_unsubscribe: None,
                list_unsubscribe_post: None,
            })
            .unwrap();
        let archive_view = ThreadFilter {
            view: "archive".to_string(),
            ..ThreadFilter::inbox()
        };
        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());
        let archived = store.list_threads(&archive_view).unwrap();
        assert_eq!(archived.len(), 1);
        assert!(archived[0].archived);

        store.move_threads(&[thread_id.clone()], "inbox").unwrap();
        let inbox_items = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert_eq!(inbox_items.len(), 1);
        assert_eq!(inbox_items[0].folder_id, inbox);
        assert!(!inbox_items[0].archived);
        assert!(store.list_threads(&archive_view).unwrap().is_empty());
    }

    #[test]
    fn new_inbox_message_revives_archived_thread() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let inbox = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let archive = store
            .upsert_folder(&account.id, "ARCHIVE", FolderKind::Archive, 1)
            .unwrap();
        let base = |id: String, uid: i64, folder: String, date: i64| IncomingMessage {
            id,
            account_id: account.id.clone(),
            folder_id: folder,
            mailbox: "INBOX".to_string(),
            uid,
            thread_key: "thread-revive".to_string(),
            subject: "Диалог".to_string(),
            from: Person::new("Анна", "anna@example.com"),
            to: vec![],
            cc: vec![],
            body_text: "Текст".to_string(),
            body_html: None,
            date,
            unread: true,
            has_attachments: false,
            message_id_header: None,
            remote_id: None,
            attachments: vec![],
            list_unsubscribe: None,
            list_unsubscribe_post: None,
        };
        let thread_id = store
            .upsert_incoming(&base(
                format!("{}:INBOX:1", account.id),
                1,
                inbox.clone(),
                1_700_000_000_000,
            ))
            .unwrap();
        store.move_threads(&[thread_id.clone()], "archive").unwrap();
        // Simulate a provider label pass that put the thread in ARCHIVE.
        store
            .upsert_folder(&account.id, "ARCHIVE", FolderKind::Archive, 1)
            .unwrap();
        let conn = store.lock();
        conn.execute(
            "UPDATE threads SET folder_id = ?2, archived = 0 WHERE id = ?1",
            params![thread_id, archive],
        )
        .unwrap();
        drop(conn);
        let archive_view = ThreadFilter {
            view: "archive".to_string(),
            ..ThreadFilter::inbox()
        };
        assert_eq!(store.list_threads(&archive_view).unwrap().len(), 1);

        store
            .upsert_incoming(&base(
                format!("{}:INBOX:2", account.id),
                2,
                inbox.clone(),
                1_700_000_100_000,
            ))
            .unwrap();
        let inbox_items = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert_eq!(inbox_items.len(), 1);
        assert_eq!(inbox_items[0].folder_id, inbox);
        assert!(!inbox_items[0].archived);
        assert!(store.list_threads(&archive_view).unwrap().is_empty());
    }

    #[test]
    fn gmail_label_refresh_updates_folder_and_archive_flag() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let inbox = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let archive = store
            .upsert_folder(&account.id, "ARCHIVE", FolderKind::Archive, 1)
            .unwrap();
        let thread_id = store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:gmail:g1", account.id),
                account_id: account.id.clone(),
                folder_id: inbox.clone(),
                mailbox: "GMAIL".to_string(),
                uid: 0,
                thread_key: "gmail-thread-label".to_string(),
                subject: "Метки".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: false,
                has_attachments: false,
                message_id_header: None,
                remote_id: Some("g1".to_string()),
                attachments: vec![],
                list_unsubscribe: None,
                list_unsubscribe_post: None,
            })
            .unwrap();
        let archive_view = ThreadFilter {
            view: "archive".to_string(),
            ..ThreadFilter::inbox()
        };

        assert!(store
            .update_remote_metadata(&account.id, "g1", &archive, "ARCHIVE", false, false)
            .unwrap());
        let archived = store.list_threads(&archive_view).unwrap();
        assert_eq!(archived.len(), 1);
        assert_eq!(archived[0].id, thread_id);
        assert!(archived[0].archived);
        assert!(store.list_threads(&ThreadFilter::inbox()).unwrap().is_empty());

        assert!(store
            .update_remote_metadata(&account.id, "g1", &inbox, "INBOX", false, false)
            .unwrap());
        let inbox_items = store.list_threads(&ThreadFilter::inbox()).unwrap();
        assert_eq!(inbox_items.len(), 1);
        assert!(!inbox_items[0].archived);
        assert!(store.list_threads(&archive_view).unwrap().is_empty());
    }

    #[test]
    fn search_prefix_wildcards_are_literal() {
        let store = Store::open_in_memory().unwrap();
        // A lone SQL wildcard must not match every seeded message.
        assert!(store.search("subject:%", 50).unwrap().is_empty());
        assert!(store.search("subject:_", 50).unwrap().is_empty());
        assert!(store.search("from:%", 50).unwrap().is_empty());
        assert!(store.search("to:%", 50).unwrap().is_empty());
    }

    #[test]
    fn account_stamp_tracks_only_changed_account() {
        use crate::model::NewAccount;
        let store = Store::open_in_memory().unwrap();
        let input = |name: &str, email: &str| NewAccount {
            name: name.to_string(),
            email: email.to_string(),
            password: "secret".to_string(),
            username: None,
            imap_host: "imap.example.com".to_string(),
            imap_port: 993,
            imap_security: "tls".to_string(),
            smtp_host: "smtp.example.com".to_string(),
            smtp_port: 465,
            smtp_security: "tls".to_string(),
        };
        let a1 = store.add_account(&input("One", "one@example.com")).unwrap();
        let a2 = store.add_account(&input("Two", "two@example.com")).unwrap();
        assert_eq!(store.account_stamp(&a1.id).unwrap(), 0);
        let folder = store
            .upsert_folder(&a1.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        let thread_id = store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:1", a1.id),
                account_id: a1.id.clone(),
                folder_id: folder,
                mailbox: "INBOX".to_string(),
                uid: 1,
                thread_key: "stamp-thread".to_string(),
                subject: "Тема".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: true,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                list_unsubscribe: None,
                list_unsubscribe_post: None,
            })
            .unwrap();
        let s1 = store.account_stamp(&a1.id).unwrap();
        assert!(s1 > 0);
        assert_eq!(store.account_stamp(&a2.id).unwrap(), 0);

        // Repeated identical metadata update must not bump the stamp.
        store.set_thread_starred(&thread_id, false).unwrap();
        assert_eq!(store.account_stamp(&a1.id).unwrap(), s1);

        store.set_thread_read(&thread_id, true).unwrap();
        let s2 = store.account_stamp(&a1.id).unwrap();
        assert!(s2 > s1);
        assert_eq!(store.account_stamp(&a2.id).unwrap(), 0);

        store.move_threads(&[thread_id], "archive").unwrap();
        assert!(store.account_stamp(&a1.id).unwrap() > s2);
    }

    #[test]
    fn daily_backup_creates_consistent_copy_once_per_day() {
        let store = Store::open_in_memory().unwrap();
        let account = store.add_account(&real_account()).unwrap();
        let inbox = store
            .upsert_folder(&account.id, "INBOX", FolderKind::Inbox, 0)
            .unwrap();
        store
            .upsert_incoming(&IncomingMessage {
                id: format!("{}:INBOX:1", account.id),
                account_id: account.id.clone(),
                folder_id: inbox,
                mailbox: "INBOX".to_string(),
                uid: 1,
                thread_key: "backup-thread".to_string(),
                subject: "Бэкап".to_string(),
                from: Person::new("Анна", "anna@example.com"),
                to: vec![],
                cc: vec![],
                body_text: "Текст".to_string(),
                body_html: None,
                date: 1_700_000_000_000,
                unread: true,
                has_attachments: false,
                message_id_header: None,
                remote_id: None,
                attachments: vec![],
                list_unsubscribe: None,
                list_unsubscribe_post: None,
            })
            .unwrap();
        let dir = std::env::temp_dir().join(format!("noct-backup-{}", uuid::Uuid::new_v4()));
        let backup = store.daily_backup(&dir).unwrap().expect("backup path");
        assert!(backup.exists());
        let copy = Store::open(&backup).unwrap();
        assert_eq!(copy.bootstrap().unwrap().accounts.len(), 1);
        assert_eq!(copy.list_threads(&ThreadFilter::inbox()).unwrap().len(), 1);
        assert!(store.daily_backup(&dir).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
