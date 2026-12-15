use serde::{Deserialize, Serialize};

/// Address book entry used in headers and thread participant lists.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub name: String,
    pub email: String,
}

impl Person {
    pub fn new(name: &str, email: &str) -> Self {
        Self {
            name: name.trim().to_string(),
            email: email.trim().to_string(),
        }
    }

    pub fn display(&self) -> &str {
        if self.name.is_empty() {
            &self.email
        } else {
            &self.name
        }
    }
}

/// How a folder behaves. Drives unified views and default actions.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FolderKind {
    Inbox,
    Sent,
    Drafts,
    Archive,
    Trash,
    Spam,
    Custom,
}

impl FolderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            FolderKind::Inbox => "inbox",
            FolderKind::Sent => "sent",
            FolderKind::Drafts => "drafts",
            FolderKind::Archive => "archive",
            FolderKind::Trash => "trash",
            FolderKind::Spam => "spam",
            FolderKind::Custom => "custom",
        }
    }

    /// Map a server mailbox name onto a semantic folder kind.
    pub fn from_mailbox_name(name: &str) -> Self {
        let lower = name.to_lowercase();
        if lower.contains("inbox") || lower.contains("входящ") {
            FolderKind::Inbox
        } else if lower.contains("sent") || lower.contains("отправ") {
            FolderKind::Sent
        } else if lower.contains("draft") || lower.contains("чернов") {
            FolderKind::Drafts
        } else if lower.contains("trash")
            || lower.contains("deleted")
            || lower.contains("корзин")
            || lower.contains("удал")
        {
            FolderKind::Trash
        } else if lower.contains("spam")
            || lower.contains("junk")
            || lower.contains("спам")
            || lower.contains("нежелат")
        {
            FolderKind::Spam
        } else if lower.contains("archive") || lower.contains("архив") {
            FolderKind::Archive
        } else {
            FolderKind::Custom
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    /// Free-form provider hint: `imap`, `gmail`, `microsoft`, `jmap`.
    pub provider: String,
    pub email: String,
    /// Hex color used for the dot/badge in the unified inbox.
    pub color: String,
    pub username: String,
    pub imap_host: String,
    pub imap_port: i64,
    /// `tls` (implicit TLS). `starttls` arrives with the next milestone.
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: i64,
    pub smtp_security: String,
    /// Unix ms of the last successful sync, 0 when never synced.
    pub last_sync_at: i64,
}

impl Account {
    pub fn is_configured(&self) -> bool {
        if self.provider == "gmail" {
            return !self.username.is_empty();
        }
        !self.imap_host.is_empty() && !self.username.is_empty()
    }
}

/// Manual account setup coming from the UI (or a local import file).
/// The password never touches the database: it goes straight to the keychain.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAccount {
    pub name: String,
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub username: Option<String>,
    pub imap_host: String,
    pub imap_port: i64,
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: i64,
    pub smtp_security: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub kind: FolderKind,
    pub position: i64,
    pub unread: i64,
    pub total: i64,
}

/// A conversation, flattened for list rendering. This is what the list pane
/// renders, so it must stay cheap to fetch in bulk.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSummary {
    pub id: String,
    pub account_id: String,
    pub account_color: String,
    pub folder_id: String,
    pub folder_kind: FolderKind,
    pub subject: String,
    pub snippet: String,
    pub participants: Vec<Person>,
    pub labels: Vec<String>,
    /// Unix milliseconds of the newest message.
    pub last_message_at: i64,
    pub unread: bool,
    pub starred: bool,
    pub has_attachments: bool,
    pub message_count: i64,
    /// Unix ms while the thread is snoozed, 0 when it is not.
    pub snoozed_until: i64,
    /// Local "done" flag: archived threads leave the inbox without touching IMAP.
    pub archived: bool,
    /// Local trash flag.
    pub trashed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub filename: String,
    pub mime: String,
    pub size: i64,
}

/// Attachment bytes on the way from IMAP into the local store.
#[derive(Debug, Clone)]
pub struct IncomingAttachment {
    pub id: String,
    pub filename: String,
    pub mime: String,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub thread_id: String,
    pub account_id: String,
    pub from: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub subject: String,
    pub body_text: String,
    /// Untrusted HTML from the sender. The UI must sandbox it.
    pub body_html: Option<String>,
    /// Unix milliseconds.
    pub date: i64,
    pub unread: bool,
    pub has_attachments: bool,
    pub attachments: Vec<Attachment>,
    /// RFC 2369 List-Unsubscribe header, raw value.
    #[serde(default)]
    pub list_unsubscribe: Option<String>,
    /// RFC 8058 List-Unsubscribe-Post header, raw value.
    #[serde(default)]
    pub list_unsubscribe_post: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageBody {
    pub id: String,
    pub body_text: String,
    pub body_html: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadDetail {
    pub thread: ThreadSummary,
    pub messages: Vec<Message>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub thread_id: String,
    pub message_id: String,
    pub subject: String,
    pub sender: String,
    pub snippet: String,
    pub date: i64,
}

/// One message in a contact's correspondence, used by the address book.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactMessage {
    pub thread_id: String,
    pub message_id: String,
    pub subject: String,
    pub snippet: String,
    pub date: i64,
    pub unread: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountViewCount {
    pub account_id: String,
    pub view: String,
    pub unread: i64,
    pub total: i64,
}

/// Everything the shell needs on first paint.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub accounts: Vec<Account>,
    pub folders: Vec<Folder>,
    /// How many threads are hidden until a later time.
    pub snoozed: i64,
    /// Counters for `starred`, `snoozed`, `drafts`, `sent`, `spam`, `archive`,
    /// `trash` per account, so every sidebar row can show its own badge.
    pub account_views: Vec<AccountViewCount>,
}

/// Pane selection coming from the UI.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadFilter {
    /// `None` means every account.
    pub account_id: Option<String>,
    /// Semantic views first (`unified`, `starred`, `snoozed`), then folder ids.
    pub view: String,
    pub unread_only: bool,
    pub starred_only: bool,
    /// `true` (default) keeps archived threads out of the unified inbox.
    #[serde(default = "default_true")]
    pub hide_archived: bool,
    pub limit: i64,
    pub offset: i64,
}

fn default_true() -> bool {
    true
}

impl ThreadFilter {
    pub fn inbox() -> Self {
        Self {
            account_id: None,
            view: "unified".to_string(),
            unread_only: false,
            starred_only: false,
            hide_archived: true,
            limit: 200,
            offset: 0,
        }
    }
}

/// A message the user is sending through SMTP.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutgoingMessage {
    pub account_id: String,
    pub to: Vec<String>,
    #[serde(default)]
    pub cc: Vec<String>,
    #[serde(default)]
    pub bcc: Vec<String>,
    pub subject: String,
    pub body: String,
    /// Set when replying, so the sent copy joins the existing thread.
    #[serde(default)]
    pub thread_id: Option<String>,
    /// Local file paths to attach (read when sending).
    #[serde(default)]
    pub attachments: Vec<String>,
}

/// One parsed server message on its way into the local store.
#[derive(Debug, Clone)]
pub struct IncomingMessage {    pub id: String,
    pub account_id: String,
    pub folder_id: String,
    pub mailbox: String,
    pub uid: i64,
    pub thread_key: String,
    pub subject: String,
    pub from: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub body_text: String,
    pub body_html: Option<String>,
    pub date: i64,
    pub unread: bool,
    pub has_attachments: bool,
    pub message_id_header: Option<String>,
    /// Provider-specific message id (Gmail uses its own).
    pub remote_id: Option<String>,
    pub attachments: Vec<IncomingAttachment>,
    pub list_unsubscribe: Option<String>,
    pub list_unsubscribe_post: Option<String>,
}

/// Result of syncing a single account, surfaced to the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub account_id: String,
    pub email: String,
    pub fetched: i64,
    pub inbox_total: i64,
    pub folders: i64,
    pub error: Option<String>,
}

impl SyncReport {
    pub fn failed(account_id: &str, email: &str, error: impl std::fmt::Display) -> Self {
        Self {
            account_id: account_id.to_string(),
            email: email.to_string(),
            fetched: 0,
            inbox_total: 0,
            folders: 0,
            error: Some(error.to_string()),
        }
    }
}

/// A simple auto-sort rule: one match field, one action.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    /// `None` means every account.
    pub account_id: Option<String>,
    pub name: String,
    /// `from`, `subject` or `to`.
    pub field: String,
    pub value: String,
    /// `archive`, `trash`, `read` or `star`.
    pub action: String,
    pub enabled: bool,
    pub position: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRule {
    #[serde(default)]
    pub account_id: Option<String>,
    pub name: String,
    pub field: String,
    pub value: String,
    pub action: String,
}

/// A person harvested from correspondence, used for autocomplete.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonSuggestion {
    pub email: String,
    pub name: String,
    pub sent: i64,
    pub received: i64,
    pub last_seen: i64,
}
