use chrono::DateTime;
use serde::Deserialize;

use crate::model::{FolderKind, Person};

const DEMO: &str = include_str!("../../../data/demo.json");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoMailbox {
    pub accounts: Vec<DemoAccount>,
    pub folders: Vec<DemoFolder>,
    pub threads: Vec<DemoThread>,
    pub messages: Vec<DemoMessage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoAccount {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub email: String,
    pub color: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoFolder {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub kind: FolderKind,
    pub position: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoThread {
    pub id: String,
    pub account_id: String,
    pub folder_id: String,
    pub subject: String,
    pub snippet: String,
    pub participants: Vec<Person>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub starred: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoMessage {
    pub id: String,
    pub thread_id: String,
    pub account_id: String,
    pub from: Person,
    #[serde(default)]
    pub to: Vec<Person>,
    #[serde(default)]
    pub cc: Vec<Person>,
    pub subject: String,
    pub body_text: String,
    #[serde(default)]
    pub body_html: Option<String>,
    /// RFC 3339 timestamp, converted to Unix ms when seeding.
    pub date: String,
    #[serde(default)]
    pub unread: bool,
    #[serde(default)]
    pub has_attachments: bool,
}

impl DemoMessage {
    pub fn date_ms(&self) -> i64 {
        parse_rfc3339_ms(&self.date).unwrap_or(0)
    }
}

pub fn parse_rfc3339_ms(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|dt| dt.timestamp_millis())
}

/// Parse the embedded fixture used both by the Rust store and by the
/// browser-only UI preview (`npm run dev` without Tauri).
pub fn demo_mailbox() -> anyhow::Result<DemoMailbox> {
    Ok(serde_json::from_str(DEMO)?)
}
