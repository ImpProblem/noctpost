use noct_core::{Bootstrap, SearchHit, Store, ThreadDetail, ThreadFilter, ThreadSummary};
use tauri::{Manager, State};

struct AppState {
    store: Store,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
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
    state.store.set_thread_read(&thread_id, read).map_err(err)
}

#[tauri::command]
async fn toggle_star(state: State<'_, AppState>, thread_id: String) -> Result<bool, String> {
    state.store.toggle_star(&thread_id).map_err(err)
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
        .map_err(err)
}

#[tauri::command]
async fn unread_total(state: State<'_, AppState>) -> Result<i64, String> {
    state.store.unread_total().map_err(err)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = Store::open(dir.join("noctpost.db"))?;
            app.manage(AppState { store });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            list_threads,
            get_thread,
            search_mail,
            set_thread_read,
            toggle_star,
            move_thread,
            unread_total,
            queue_outgoing,
        ])
        .run(tauri::generate_context!())
        .expect("error while running noctpost");
}
