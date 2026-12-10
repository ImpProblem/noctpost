//! noctpost core: domain model, local store, search and the IMAP sync engine.
//!
//! Everything in this crate is UI-agnostic. The Tauri layer only maps these
//! types onto IPC commands.

pub mod mail;
pub mod model;
pub mod seed;
pub mod store;

pub use model::*;
pub use store::Store;
