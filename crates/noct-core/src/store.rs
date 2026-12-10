use std::path::Path;
use std::sync::Mutex;

use anyhow::{Context, Result};
use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};

use crate::model::*;
use crate::seed;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    provider TEXT NOT NULL,
    email    TEXT NOT NULL,
    color    TEXT NOT NULL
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
    subject         TEXT NOT NULL,
    snippet         TEXT NOT NULL DEFAULT '',
    participants    TEXT NOT NULL DEFAULT '[]',
    labels          TEXT NOT NULL DEFAULT '[]',
    last_message_at INTEGER NOT NULL,
    unread          INTEGER NOT NULL DEFAULT 0,
    starred         INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0,
    message_count   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    thread_id       TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    account_id      TEXT NOT NULL,
    from_name       TEXT NOT NULL,
    from_email      TEXT NOT NULL,
    to_addr         TEXT NOT NULL DEFAULT '[]',
    cc_addr         TEXT NOT NULL DEFAULT '[]',
    subject         TEXT NOT NULL,
    body_text       TEXT NOT NULL DEFAULT '',
    body_html       TEXT,
    date            INTEGER NOT NULL,
    unread          INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_threads_folder ON threads(folder_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_last ON threads(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_starred ON threads(starred, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, date);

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

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
    INSERT INTO messages_fts(message_id, thread_id, subject, body, sender)
    VALUES (new.id, new.thread_id, new.subject, new.body_text, new.from_name || ' ' || new.from_email);
END;
"#;

const THREAD_COLUMNS: &str = "t.id, t.account_id, a.color, t.folder_id, f.kind, t.subject, \
     t.snippet, t.participants, t.labels, t.last_message_at, t.unread, t.starred, \
     t.has_attachments, t.message_count";

const THREAD_FROM: &str = "FROM threads t \
     JOIN accounts a ON a.id = t.account_id \
     JOIN folders f ON f.id = t.folder_id";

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
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;")
            .ok();
        conn.execute_batch(SCHEMA).context("migrate schema")?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.seed_if_empty()?;
        Ok(store)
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
                "INSERT INTO accounts(id, name, provider, email, color) VALUES (?1, ?2, ?3, ?4, ?5)",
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

    // ------------------------------------------------------------- read side

    pub fn bootstrap(&self) -> Result<Bootstrap> {
        let conn = self.lock();
        let mut accounts_stmt =
            conn.prepare("SELECT id, name, provider, email, color FROM accounts ORDER BY id")?;
        let accounts = accounts_stmt
            .query_map([], |r| {
                Ok(Account {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    provider: r.get(2)?,
                    email: r.get(3)?,
                    color: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut folders_stmt = conn.prepare(
            "SELECT f.id, f.account_id, f.name, f.kind, f.position, \
                    COALESCE(SUM(t.unread), 0) AS unread, COUNT(t.id) AS total \
             FROM folders f LEFT JOIN threads t ON t.folder_id = f.id \
             GROUP BY f.id ORDER BY f.account_id, f.position, f.name",
        )?;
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

        Ok(Bootstrap { accounts, folders })
    }

    pub fn list_threads(&self, filter: &ThreadFilter) -> Result<Vec<ThreadSummary>> {
        let mut sql = format!("SELECT {THREAD_COLUMNS} {THREAD_FROM} WHERE 1 = 1");
        let mut args: Vec<Value> = Vec::new();

        match filter.view.as_str() {
            "unified" => sql.push_str(" AND f.kind = 'inbox'"),
            "starred" => sql.push_str(" AND t.starred = 1 AND f.kind <> 'trash'"),
            "sent" => sql.push_str(" AND f.kind = 'sent'"),
            "drafts" => sql.push_str(" AND f.kind = 'drafts'"),
            "archive" => sql.push_str(" AND f.kind = 'archive'"),
            "trash" => sql.push_str(" AND f.kind = 'trash'"),
            "spam" => sql.push_str(" AND f.kind = 'spam'"),
            "all" => {}
            _ => {
                sql.push_str(" AND t.folder_id = ?");
                args.push(Value::Text(filter.view.clone()));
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
                    subject, body_text, body_html, date, unread, has_attachments \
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
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(Some(ThreadDetail { thread, messages }))
    }

    pub fn search(&self, query: &str, limit: i64) -> Result<Vec<SearchHit>> {
        let match_query = build_match_query(query);
        if match_query.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT f.thread_id, f.message_id, f.subject, \
                    snippet(messages_fts, 1, '«', '»', '…', 14), \
                    m.from_name, m.date \
             FROM messages_fts f \
             JOIN messages m ON m.id = f.message_id \
             WHERE messages_fts MATCH ?1 \
             ORDER BY rank LIMIT ?2",
        )?;
        let hits = stmt
            .query_map(params![match_query, limit.max(1)], |r| {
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

    pub fn set_thread_read(&self, thread_id: &str, read: bool) -> Result<()> {
        let conn = self.lock();
        let flag = if read { 0 } else { 1 };
        conn.execute(
            "UPDATE threads SET unread = ?2 WHERE id = ?1",
            params![thread_id, flag],
        )?;
        conn.execute(
            "UPDATE messages SET unread = ?2 WHERE thread_id = ?1",
            params![thread_id, flag],
        )?;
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

    /// Move a thread to the same-kind folder of its own account.
    pub fn move_thread(&self, thread_id: &str, target_kind: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "UPDATE threads SET folder_id = ( \
                SELECT f2.id FROM folders f2 \
                JOIN threads t2 ON t2.id = ?1 \
                WHERE f2.account_id = t2.account_id AND f2.kind = ?2 \
                LIMIT 1) \
             WHERE id = ?1 AND EXISTS ( \
                SELECT 1 FROM folders f3 \
                JOIN threads t3 ON t3.id = ?1 \
                WHERE f3.account_id = t3.account_id AND f3.kind = ?2)",
            params![thread_id, target_kind],
        )?;
        Ok(())
    }

    pub fn unread_total(&self) -> Result<i64> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COALESCE(SUM(unread), 0) FROM threads t \
             JOIN folders f ON f.id = t.folder_id WHERE f.kind = 'inbox'",
            [],
            |r| r.get(0),
        )?)
    }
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
}
