//! Streaming SFTP uploads / downloads with throttled progress events,
//! cancellation and conflict policies (overwrite / skip / rename / ask).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::sftp::{self, metadata_mtime};
use super::types::{SftpConflict, SftpProgress, TransferResult};
use super::RemoteState;
use crate::commands::error::AppError;

const CHUNK_SIZE: usize = 64 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

struct ProgressState {
    last_emit: Instant,
    last_done: u64,
}

impl ProgressState {
    fn new() -> Self {
        Self {
            last_emit: Instant::now(),
            last_done: 0,
        }
    }

    fn emit(
        &mut self,
        app: &AppHandle,
        task_id: &str,
        path: &str,
        done: u64,
        total: u64,
        force: bool,
    ) {
        let now = Instant::now();
        if !force && now.duration_since(self.last_emit) < PROGRESS_INTERVAL {
            return;
        }
        let elapsed = now.duration_since(self.last_emit).as_secs_f64().max(0.001);
        let speed = (done.saturating_sub(self.last_done)) as f64 / elapsed;
        self.last_emit = now;
        self.last_done = done;
        let _ = app.emit(
            "remote://sftp-progress",
            SftpProgress {
                task_id: task_id.to_string(),
                path: path.to_string(),
                done,
                total,
                speed,
            },
        );
    }
}

fn cancelled_error() -> AppError {
    AppError::new("REMOTE.SFTP.CANCELLED", "传输已取消")
}

fn conflict_error(path: &str, name: &str, direction: &str, is_dir: bool) -> AppError {
    let info = SftpConflict {
        path: path.to_string(),
        name: name.to_string(),
        direction: direction.to_string(),
        is_dir,
    };
    AppError {
        code: "REMOTE.SFTP_CONFLICT".to_string(),
        message: format!("目标已存在：{}", name),
        detail: serde_json::to_string(&info).ok(),
    }
}

fn file_name_of(path: &str) -> String {
    path.trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .to_string()
}

fn numbered_name(name: &str, index: u32) -> String {
    if name.starts_with('.') && name[1..].find('.').is_none() {
        return format!("{} ({})", name, index);
    }
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{} ({}).{}", stem, index, ext),
        _ => format!("{} ({})", name, index),
    }
}

fn remote_join(dir: &str, name: &str) -> String {
    sftp::join_remote(dir, name)
}

async fn unique_remote_path(sftp: &SftpSession, path: &str) -> String {
    let parent = sftp::parent_remote(path);
    let name = file_name_of(path);
    for index in 1..1000u32 {
        let candidate_name = numbered_name(&name, index);
        let candidate = if parent == "/" {
            format!("/{}", candidate_name)
        } else {
            remote_join(&parent, &candidate_name)
        };
        if sftp.metadata(&candidate).await.is_err() {
            return candidate;
        }
    }
    path.to_string()
}

fn unique_local_path(path: &Path) -> PathBuf {
    let parent = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    for index in 1..1000u32 {
        let candidate = parent.join(numbered_name(&name, index));
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

fn register_cancel(state: &RemoteState, task_id: &str) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.transfers.lock() {
        map.insert(task_id.to_string(), flag.clone());
    }
    flag
}

fn unregister_cancel(state: &RemoteState, task_id: &str) {
    if let Ok(mut map) = state.transfers.lock() {
        map.remove(task_id);
    }
}

pub fn cancel(state: &RemoteState, task_id: &str) -> bool {
    let flag = state
        .transfers
        .lock()
        .ok()
        .and_then(|map| map.get(task_id).cloned());
    if let Some(flag) = flag {
        flag.store(true, Ordering::Relaxed);
        true
    } else {
        false
    }
}

pub async fn upload(
    app: AppHandle,
    state: &RemoteState,
    session_id: u32,
    task_id: &str,
    local_path: &str,
    remote_path: &str,
    conflict: Option<&str>,
) -> Result<TransferResult, AppError> {
    let flag = register_cancel(state, task_id);
    let result = upload_inner(
        &app,
        state,
        session_id,
        task_id,
        local_path,
        remote_path,
        conflict,
        flag,
    )
    .await;
    unregister_cancel(state, task_id);
    result
}

#[allow(clippy::too_many_arguments)]
async fn upload_inner(
    app: &AppHandle,
    state: &RemoteState,
    session_id: u32,
    task_id: &str,
    local_path: &str,
    remote_path: &str,
    conflict: Option<&str>,
    flag: Arc<AtomicBool>,
) -> Result<TransferResult, AppError> {
    let local_meta = tokio::fs::metadata(local_path).await.map_err(|e| AppError {
        code: "REMOTE.TRANSFER.LOCAL".to_string(),
        message: "无法读取本地文件".to_string(),
        detail: Some(e.to_string()),
    })?;
    if local_meta.is_dir() {
        return Err(AppError::new(
            "REMOTE.TRANSFER.LOCAL",
            "暂不支持上传文件夹，请选择具体文件",
        ));
    }
    let total = local_meta.len();
    let conn = sftp::get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;

    let mut target = remote_path.to_string();
    let existing = sftp.metadata(remote_path).await.ok();
    if existing.is_some() {
        match conflict {
            Some("overwrite") => {}
            Some("skip") => {
                return Ok(TransferResult {
                    path: remote_path.to_string(),
                    size: existing
                        .as_ref()
                        .and_then(|m| m.size)
                        .unwrap_or(total),
                    skipped: true,
                })
            }
            Some("rename") => target = unique_remote_path(&sftp, remote_path).await,
            _ => {
                return Err(conflict_error(
                    remote_path,
                    &file_name_of(remote_path),
                    "upload",
                    false,
                ))
            }
        }
    }

    let mut reader = tokio::fs::File::open(local_path).await.map_err(|e| AppError {
        code: "REMOTE.TRANSFER.LOCAL".to_string(),
        message: "无法打开本地文件".to_string(),
        detail: Some(e.to_string()),
    })?;
    let mut file = sftp
        .open_with_flags(
            &target,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| AppError {
            code: "REMOTE.SFTP.FAILED".to_string(),
            message: "创建远程文件失败".to_string(),
            detail: Some(e.to_string()),
        })?;

    let mut progress = ProgressState::new();
    let mut buf = vec![0u8; CHUNK_SIZE];
    let mut done: u64 = 0;
    progress.emit(app, task_id, &target, 0, total, true);
    loop {
        if flag.load(Ordering::Relaxed) {
            drop(file);
            let _ = sftp.remove_file(&target).await;
            return Err(cancelled_error());
        }
        let n = reader.read(&mut buf).await.map_err(|e| AppError {
            code: "REMOTE.TRANSFER.LOCAL".to_string(),
            message: "读取本地文件失败".to_string(),
            detail: Some(e.to_string()),
        })?;
        if n == 0 {
            break;
        }
        if let Err(e) = file.write_all(&buf[..n]).await {
            drop(file);
            let _ = sftp.remove_file(&target).await;
            return Err(AppError {
                code: "REMOTE.SFTP.FAILED".to_string(),
                message: "上传失败".to_string(),
                detail: Some(e.to_string()),
            });
        }
        done += n as u64;
        progress.emit(app, task_id, &target, done, total.max(done), false);
    }
    if let Err(e) = file.flush().await {
        drop(file);
        let _ = sftp.remove_file(&target).await;
        return Err(AppError {
            code: "REMOTE.SFTP.FAILED".to_string(),
            message: "上传失败".to_string(),
            detail: Some(e.to_string()),
        });
    }
    drop(file);
    progress.emit(app, task_id, &target, done, done.max(1), true);
    Ok(TransferResult {
        path: target,
        size: done,
        skipped: false,
    })
}


/// Upload bytes supplied by the frontend (HTML5 file drop). The payload is
/// spooled to a temporary local file and then streamed through the regular
/// upload path, so progress, cancellation and conflict policies behave the
/// same as file-picker uploads.
#[allow(clippy::too_many_arguments)]
pub async fn upload_bytes(
    app: AppHandle,
    state: &RemoteState,
    session_id: u32,
    task_id: &str,
    remote_dir: &str,
    file_name: &str,
    data: &[u8],
    conflict: Option<&str>,
) -> Result<TransferResult, AppError> {
    let safe_task: String = task_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let temp_path = std::env::temp_dir().join(format!(
        "pantala-drop-{}-{}.bin",
        std::process::id(),
        safe_task
    ));
    tokio::fs::write(&temp_path, data)
        .await
        .map_err(|e| AppError {
            code: "REMOTE.TRANSFER.LOCAL".to_string(),
            message: "无法缓存拖入的文件".to_string(),
            detail: Some(e.to_string()),
        })?;
    let remote_path = remote_join(remote_dir, file_name);
    let result = upload(
        app,
        state,
        session_id,
        task_id,
        &temp_path.to_string_lossy(),
        &remote_path,
        conflict,
    )
    .await;
    let _ = tokio::fs::remove_file(&temp_path).await;
    result
}

pub async fn download(
    app: AppHandle,
    state: &RemoteState,
    session_id: u32,
    task_id: &str,
    remote_path: &str,
    local_path: &str,
    conflict: Option<&str>,
) -> Result<TransferResult, AppError> {
    let flag = register_cancel(state, task_id);
    let result = download_inner(
        &app,
        state,
        session_id,
        task_id,
        remote_path,
        local_path,
        conflict,
        flag,
    )
    .await;
    unregister_cancel(state, task_id);
    result
}

#[allow(clippy::too_many_arguments)]
async fn download_inner(
    app: &AppHandle,
    state: &RemoteState,
    session_id: u32,
    task_id: &str,
    remote_path: &str,
    local_path: &str,
    conflict: Option<&str>,
    flag: Arc<AtomicBool>,
) -> Result<TransferResult, AppError> {
    let conn = sftp::get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    let meta = sftp.metadata(remote_path).await.map_err(|e| AppError {
        code: "REMOTE.SFTP.NOT_FOUND".to_string(),
        message: "无法读取远程文件信息".to_string(),
        detail: Some(e.to_string()),
    })?;
    if meta.permissions.map(|p| p & 0o170000 == 0o040000).unwrap_or(false) {
        return Err(AppError::new(
            "REMOTE.SFTP.FAILED",
            "不能直接下载文件夹",
        ));
    }
    let total = meta.size.unwrap_or(0);
    let _ = metadata_mtime(&meta);

    let mut target = PathBuf::from(local_path);
    if tokio::fs::metadata(&target).await.is_ok() {
        match conflict {
            Some("overwrite") => {}
            Some("skip") => {
                return Ok(TransferResult {
                    path: local_path.to_string(),
                    size: tokio::fs::metadata(&target).await.map(|m| m.len()).unwrap_or(0),
                    skipped: true,
                })
            }
            Some("rename") => target = unique_local_path(&target),
            _ => {
                return Err(conflict_error(
                    local_path,
                    &file_name_of(local_path),
                    "download",
                    false,
                ))
            }
        }
    }
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
    }
    let temp = {
        let mut name = target.clone().into_os_string();
        name.push(format!(".part-{}", task_id));
        PathBuf::from(name)
    };

    let mut file = sftp
        .open(remote_path)
        .await
        .map_err(|e| AppError {
            code: "REMOTE.SFTP.FAILED".to_string(),
            message: "打开远程文件失败".to_string(),
            detail: Some(e.to_string()),
        })?;
    let mut writer = tokio::fs::File::create(&temp).await.map_err(|e| AppError {
        code: "REMOTE.TRANSFER.LOCAL".to_string(),
        message: "无法创建本地文件".to_string(),
        detail: Some(e.to_string()),
    })?;

    let mut progress = ProgressState::new();
    let mut buf = vec![0u8; CHUNK_SIZE];
    let mut done: u64 = 0;
    let target_display = target.to_string_lossy().to_string();
    progress.emit(app, task_id, &target_display, 0, total, true);
    loop {
        if flag.load(Ordering::Relaxed) {
            drop(writer);
            let _ = tokio::fs::remove_file(&temp).await;
            return Err(cancelled_error());
        }
        let n = match file.read(&mut buf).await {
            Ok(n) => n,
            Err(e) => {
                drop(writer);
                let _ = tokio::fs::remove_file(&temp).await;
                return Err(AppError {
                    code: "REMOTE.SFTP.FAILED".to_string(),
                    message: "下载失败".to_string(),
                    detail: Some(e.to_string()),
                });
            }
        };
        if n == 0 {
            break;
        }
        if let Err(e) = writer.write_all(&buf[..n]).await {
            drop(writer);
            let _ = tokio::fs::remove_file(&temp).await;
            return Err(AppError {
                code: "REMOTE.TRANSFER.LOCAL".to_string(),
                message: "写入本地文件失败".to_string(),
                detail: Some(e.to_string()),
            });
        }
        done += n as u64;
        let shown_total = if total == 0 { done } else { total };
        progress.emit(app, task_id, &target_display, done, shown_total, false);
    }
    if let Err(e) = writer.flush().await {
        drop(writer);
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(AppError {
            code: "REMOTE.TRANSFER.LOCAL".to_string(),
            message: "写入本地文件失败".to_string(),
            detail: Some(e.to_string()),
        });
    }
    drop(writer);
    drop(file);
    if tokio::fs::metadata(&target).await.is_ok() {
        let _ = tokio::fs::remove_file(&target).await;
    }
    if let Err(e) = tokio::fs::rename(&temp, &target).await {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(AppError {
            code: "REMOTE.TRANSFER.LOCAL".to_string(),
            message: "无法写入本地目标文件".to_string(),
            detail: Some(e.to_string()),
        });
    }
    progress.emit(app, task_id, &target_display, done, done.max(1), true);
    Ok(TransferResult {
        path: target_display,
        size: done,
        skipped: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbered_name_keeps_extension() {
        assert_eq!(numbered_name("report.txt", 1), "report (1).txt");
        assert_eq!(numbered_name("archive.tar.gz", 2), "archive.tar (2).gz");
        assert_eq!(numbered_name("README", 1), "README (1)");
        assert_eq!(numbered_name(".env", 1), ".env (1)");
        assert_eq!(numbered_name(".env.local", 1), ".env (1).local");
    }

    #[test]
    fn file_name_of_handles_posix_and_windows_paths() {
        assert_eq!(file_name_of("/a/b/c.txt"), "c.txt");
        assert_eq!(file_name_of("/a/b/"), "b");
        assert_eq!(file_name_of("C:\\dir\\x.bin"), "x.bin");
    }
}
