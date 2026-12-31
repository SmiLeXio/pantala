//! Optional SSH / SFTP / script module (M21).
//!
//! All state is created lazily on first connection; when the module is turned
//! off the frontend calls `remote_shutdown`, which closes every SSH / SFTP
//! session and cancels running transfers. No background watchers or timers are
//! registered while the module is disabled.

pub mod known_hosts;
pub mod scripts;
pub mod sftp;
pub mod ssh;
pub mod store;
pub mod transfer;
pub mod types;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use tauri::AppHandle;
use tokio::sync::{mpsc, Mutex as AsyncMutex};

use types::{
    HistoryEntry, HistoryInput, HostInput, HostView, RemoteScript, ScriptInput, SftpConnectResult,
    SftpList, SftpReadText, SftpWriteResult, SshConnectResult, TemplateParam, TransferResult,
};
use crate::commands::error::AppError;

pub struct RemoteState {
    /// SSH terminal ids start at 1_000_000 so they never collide with the
    /// local PTY session counter in `terminal.rs` (both feed `terminal://*`).
    next_id: AtomicU32,
    ssh: Arc<AsyncMutex<HashMap<u32, mpsc::UnboundedSender<ssh::SshCommand>>>>,
    sftp: AsyncMutex<HashMap<u32, Arc<sftp::SftpConn>>>,
    transfers: StdMutex<HashMap<String, Arc<std::sync::atomic::AtomicBool>>>,
}

impl Default for RemoteState {
    fn default() -> Self {
        Self {
            next_id: AtomicU32::new(1_000_000),
            ssh: Arc::new(AsyncMutex::new(HashMap::new())),
            sftp: AsyncMutex::new(HashMap::new()),
            transfers: StdMutex::new(HashMap::new()),
        }
    }
}

impl RemoteState {
    pub fn alloc_id(&self) -> u32 {
        self.next_id.fetch_add(1, Ordering::SeqCst) + 1
    }
}

// ---------------------------------------------------------------------------
// Host vault
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_hosts_load(app: AppHandle) -> Result<Vec<HostView>, AppError> {
    store::hosts_load(&app)
}

#[tauri::command]
pub async fn remote_host_save(app: AppHandle, input: HostInput) -> Result<HostView, AppError> {
    store::host_save(&app, input)
}

#[tauri::command]
pub async fn remote_host_delete(app: AppHandle, host_id: String) -> Result<(), AppError> {
    store::host_delete(&app, &host_id)
}

#[tauri::command]
pub async fn remote_host_set_secret(
    host_id: String,
    kind: String,
    value: String,
) -> Result<(), AppError> {
    store::host_set_secret(&host_id, &kind, &value)
}

#[tauri::command]
pub async fn remote_host_clear_secret(host_id: String, kind: String) -> Result<(), AppError> {
    store::host_clear_secret(&host_id, &kind)
}

// ---------------------------------------------------------------------------
// SSH terminal sessions
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_ssh_connect(
    app: AppHandle,
    state: tauri::State<'_, RemoteState>,
    host_id: String,
    cols: Option<u16>,
    rows: Option<u16>,
    options: Option<ssh::ConnectOptions>,
) -> Result<SshConnectResult, AppError> {
    let host = store::host_get(&app, &host_id)?;
    ssh::open_terminal(
        app,
        &state,
        host,
        options.unwrap_or_default(),
        cols.unwrap_or(100),
        rows.unwrap_or(28),
    )
    .await
}

#[tauri::command]
pub async fn remote_ssh_write(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    data: String,
) -> Result<(), AppError> {
    ssh::write(&state, session_id, data).await
}

#[tauri::command]
pub async fn remote_ssh_resize(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), AppError> {
    ssh::resize(&state, session_id, cols, rows).await
}

#[tauri::command]
pub async fn remote_ssh_disconnect(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
) -> Result<(), AppError> {
    ssh::disconnect(&state, session_id).await
}

// ---------------------------------------------------------------------------
// SFTP
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_sftp_connect(
    app: AppHandle,
    state: tauri::State<'_, RemoteState>,
    host_id: String,
    options: Option<ssh::ConnectOptions>,
) -> Result<SftpConnectResult, AppError> {
    sftp::connect(&app, &state, &host_id, options.unwrap_or_default()).await
}

#[tauri::command]
pub async fn remote_sftp_list(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
) -> Result<SftpList, AppError> {
    sftp::list(&state, session_id, &path).await
}

#[tauri::command]
pub async fn remote_sftp_realpath(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
) -> Result<String, AppError> {
    sftp::realpath(&state, session_id, &path).await
}

#[tauri::command]
pub async fn remote_sftp_mkdir(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
) -> Result<(), AppError> {
    sftp::mkdir(&state, session_id, &path).await
}

#[tauri::command]
pub async fn remote_sftp_rename(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    old_path: String,
    new_path: String,
) -> Result<(), AppError> {
    sftp::rename(&state, session_id, &old_path, &new_path).await
}

#[tauri::command]
pub async fn remote_sftp_remove(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
    is_dir: bool,
) -> Result<(), AppError> {
    sftp::remove(&state, session_id, &path, is_dir).await
}

#[tauri::command]
pub async fn remote_sftp_chmod(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
    mode: u32,
) -> Result<(), AppError> {
    sftp::chmod(&state, session_id, &path, mode).await
}

#[tauri::command]
pub async fn remote_sftp_read_text(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
) -> Result<SftpReadText, AppError> {
    sftp::read_text(&state, session_id, &path).await
}

#[tauri::command]
pub async fn remote_sftp_write_text(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    path: String,
    content: String,
    eol: String,
    expected_mtime: Option<i64>,
) -> Result<SftpWriteResult, AppError> {
    sftp::write_text(&state, session_id, &path, &content, &eol, expected_mtime).await
}

#[tauri::command]
pub async fn remote_sftp_close(
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
) -> Result<(), AppError> {
    sftp::close(&state, session_id).await
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_sftp_upload(
    app: AppHandle,
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    task_id: String,
    local_path: String,
    remote_path: String,
    conflict: Option<String>,
) -> Result<TransferResult, AppError> {
    transfer::upload(
        app,
        &state,
        session_id,
        &task_id,
        &local_path,
        &remote_path,
        conflict.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn remote_sftp_upload_bytes(
    app: AppHandle,
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    task_id: String,
    remote_dir: String,
    file_name: String,
    conflict: Option<String>,
    data_base64: String,
) -> Result<TransferResult, AppError> {
    use base64::Engine as _;
    let data = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| AppError::new("REMOTE.TRANSFER.ENCODING", format!("拖入的文件数据无效：{}", e)))?;
    transfer::upload_bytes(
        app,
        &state,
        session_id,
        &task_id,
        &remote_dir,
        &file_name,
        &data,
        conflict.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn remote_sftp_download(
    app: AppHandle,
    state: tauri::State<'_, RemoteState>,
    session_id: u32,
    task_id: String,
    remote_path: String,
    local_path: String,
    conflict: Option<String>,
) -> Result<TransferResult, AppError> {
    transfer::download(
        app,
        &state,
        session_id,
        &task_id,
        &remote_path,
        &local_path,
        conflict.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn remote_sftp_cancel_transfer(
    state: tauri::State<'_, RemoteState>,
    task_id: String,
) -> Result<bool, AppError> {
    Ok(transfer::cancel(&state, &task_id))
}

// ---------------------------------------------------------------------------
// Scripts library & template helpers
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_scripts_load(app: AppHandle) -> Result<Vec<RemoteScript>, AppError> {
    store::scripts_load(&app)
}

#[tauri::command]
pub async fn remote_script_save(app: AppHandle, input: ScriptInput) -> Result<RemoteScript, AppError> {
    store::script_save(&app, input)
}

#[tauri::command]
pub async fn remote_script_delete(app: AppHandle, id: String) -> Result<(), AppError> {
    store::script_delete(&app, &id)
}

#[tauri::command]
pub async fn remote_scripts_import(app: AppHandle, source: String) -> Result<Vec<RemoteScript>, AppError> {
    store::scripts_import(&app, &source)
}

#[tauri::command]
pub async fn remote_scripts_export(
    app: AppHandle,
    path: String,
    ids: Option<Vec<String>>,
) -> Result<usize, AppError> {
    let scripts = store::scripts_export(&app, ids)?;
    let payload = serde_json::json!({
        "version": 1,
        "exportedAt": chrono::Utc::now().timestamp_millis(),
        "scripts": scripts,
    });
    let text = serde_json::to_string_pretty(&payload)
        .map_err(|e| AppError::new("REMOTE.EXPORT", format!("序列化脚本失败：{}", e)))?;
    let path_buf = std::path::PathBuf::from(&path);
    if let Some(parent) = path_buf.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path_buf, text)
        .map_err(|e| AppError::new("REMOTE.EXPORT", format!("写入导出文件失败：{}", e)))?;
    Ok(payload["scripts"].as_array().map(|a| a.len()).unwrap_or(0))
}

#[tauri::command]
pub async fn remote_history_load(app: AppHandle) -> Result<Vec<HistoryEntry>, AppError> {
    store::history_load(&app)
}

#[tauri::command]
pub async fn remote_history_append(
    app: AppHandle,
    entry: HistoryInput,
) -> Result<Vec<HistoryEntry>, AppError> {
    store::history_append(&app, entry)
}

#[tauri::command]
pub async fn remote_history_clear(app: AppHandle) -> Result<(), AppError> {
    store::history_clear(&app)
}

#[tauri::command]
pub async fn remote_template_params(command: String) -> Result<Vec<TemplateParam>, AppError> {
    Ok(scripts::params(&command))
}

#[tauri::command]
pub async fn remote_template_expand(
    command: String,
    values: HashMap<String, String>,
) -> Result<String, AppError> {
    scripts::expand(&command, &values)
}

// ---------------------------------------------------------------------------
// Module shutdown
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_shutdown(state: tauri::State<'_, RemoteState>) -> Result<(), AppError> {
    if let Ok(mut map) = state.transfers.lock() {
        for (_, flag) in map.drain() {
            flag.store(true, Ordering::Relaxed);
        }
    }
    let senders: Vec<_> = state.ssh.lock().await.drain().map(|(_, tx)| tx).collect();
    for tx in senders {
        let _ = tx.send(ssh::SshCommand::Close);
    }
    sftp::close_all(&state).await;
    Ok(())
}
