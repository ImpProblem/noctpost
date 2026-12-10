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
            name: name.to_string(),
            email: email.to_string(),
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

/// Everything the shell needs on first paint.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub accounts: Vec<Account>,
    pub folders: Vec<Folder>,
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
    pub limit: i64,
    pub offset: i64,
}

impl ThreadFilter {
    pub fn inbox() -> Self {
        Self {
            account_id: None,
            view: "unified".to_string(),
            unread_only: false,
            starred_only: false,
            limit: 200,
            offset: 0,
        }
    }
}
