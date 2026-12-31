//! SFTP browsing and file operations on top of a dedicated SSH connection.

use std::sync::Arc;

use russh::client::Handle;
use russh_sftp::client::error::Error as SftpError;
use russh_sftp::client::SftpSession;
use russh_sftp::client::fs::Metadata;
use russh_sftp::protocol::OpenFlags;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::ssh::{self, ConnectOptions, SshHandler};
use super::store;
use super::types::{
    SftpConnectResult, SftpEntry, SftpList, SftpReadText, SftpWriteResult,
};
use super::RemoteState;
use crate::commands::error::AppError;

const MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;

pub struct SftpConn {
    #[allow(dead_code)]
    pub host_id: String,
    #[allow(dead_code)]
    pub handle: Handle<SshHandler>,
    pub sftp: Arc<tokio::sync::Mutex<SftpSession>>,
    #[allow(dead_code)]
    pub home_dir: String,
}

fn sftp_error(action: &str, err: SftpError) -> AppError {
    let text = err.to_string();
    let lower = text.to_lowercase();
    let (code, message) = if lower.contains("no such file") || lower.contains("no such file or directory") {
        ("REMOTE.SFTP.NOT_FOUND", format!("{}：文件或目录不存在", action))
    } else if lower.contains("permission denied") {
        ("REMOTE.SFTP.DENIED", format!("{}：权限不足", action))
    } else if lower.contains("failure") && lower.contains("exists") {
        ("REMOTE.SFTP.EXISTS", format!("{}：目标已存在", action))
    } else if lower.contains("timeout") {
        ("REMOTE.SFTP.TIMEOUT", format!("{}：SFTP 请求超时", action))
    } else if lower.contains("connection lost") || lower.contains("no connection") {
        ("REMOTE.SFTP.DISCONNECTED", format!("{}：SFTP 连接已断开", action))
    } else {
        ("REMOTE.SFTP.FAILED", format!("{}失败", action))
    };
    AppError {
        code: code.to_string(),
        message,
        detail: Some(text),
    }
}

fn remote_error(action: &str, detail: impl Into<String>) -> AppError {
    AppError {
        code: "REMOTE.SFTP.FAILED".to_string(),
        message: format!("{}失败", action),
        detail: Some(detail.into()),
    }
}

pub async fn connect(
    _app: &AppHandle,
    state: &RemoteState,
    host_id: &str,
    options: ConnectOptions,
) -> Result<SftpConnectResult, AppError> {
    let host = store::host_get(_app, host_id)?;
    let session_id = state.alloc_id();
    let (handle, fingerprint) = ssh::establish(&host, &options).await?;
    let result = async {
        let channel = handle
            .channel_open_session()
            .await
            .map_err(|e| remote_error("打开 SFTP 会话", e.to_string()))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| remote_error("启动 SFTP 子系统", e.to_string()))?;
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| sftp_error("初始化 SFTP", e))?;
        let home_dir = sftp
            .canonicalize(".")
            .await
            .map(|p| p.to_string())
            .unwrap_or_else(|_| "/".to_string());
        Ok::<SftpConn, AppError>(SftpConn {
            host_id: host.id.clone(),
            handle,
            sftp: Arc::new(tokio::sync::Mutex::new(sftp)),
            home_dir: home_dir.clone(),
        })
        .map(|conn| (conn, home_dir))
    }
    .await;
    match result {
        Ok((conn, home_dir)) => {
            state.sftp.lock().await.insert(session_id, Arc::new(conn));
            Ok(SftpConnectResult {
                session_id,
                host_id: host.id,
                home_dir,
                fingerprint,
            })
        }
        Err(err) => Err(err),
    }
}

pub async fn get_conn(state: &RemoteState, session_id: u32) -> Result<Arc<SftpConn>, AppError> {
    state
        .sftp
        .lock()
        .await
        .get(&session_id)
        .cloned()
        .ok_or_else(|| AppError::new("REMOTE.SFTP_NO_SESSION", "SFTP 会话不存在或已断开"))
}

pub async fn close(state: &RemoteState, session_id: u32) -> Result<(), AppError> {
    let conn = state.sftp.lock().await.remove(&session_id);
    if let Some(conn) = conn {
        let _ = conn.sftp.lock().await.close().await;
    }
    Ok(())
}

pub async fn close_all(state: &RemoteState) {
    let conns: Vec<_> = state.sftp.lock().await.drain().map(|(_, v)| v).collect();
    for conn in conns {
        let _ = conn.sftp.lock().await.close().await;
    }
}

pub fn join_remote(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        return name.to_string();
    }
    if dir.ends_with('/') {
        format!("{}{}", dir, name)
    } else {
        format!("{}/{}", dir, name)
    }
}

pub fn parent_remote(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        return "/".to_string();
    }
    match trimmed.rsplit_once('/') {
        Some((prefix, _)) if prefix.is_empty() => "/".to_string(),
        Some((prefix, _)) => prefix.to_string(),
        None => ".".to_string(),
    }
}

pub fn format_mode(mode: u32) -> String {
    let bits = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    bits.iter()
        .map(|(mask, ch)| if mode & mask != 0 { *ch } else { '-' })
        .collect()
}

pub fn metadata_mtime(meta: &Metadata) -> Option<i64> {
    meta.mtime.map(|v| v as i64)
}

pub async fn list(state: &RemoteState, session_id: u32, path: &str) -> Result<SftpList, AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    let target = if path.trim().is_empty() { "." } else { path };
    let resolved = sftp
        .canonicalize(target)
        .await
        .map(|p| p.to_string())
        .unwrap_or_else(|_| target.to_string());
    let dir = sftp.read_dir(&resolved).await.map_err(|e| sftp_error("读取远程目录", e))?;
    let mut entries = Vec::new();
    for entry in dir {
        let name = entry.file_name().to_string();
        if name == "." || name == ".." || name.is_empty() {
            continue;
        }
        let meta = entry.metadata();
        let file_type = entry.file_type();
        let permissions = meta.permissions.unwrap_or(0) & 0o7777;
        entries.push(SftpEntry {
            path: entry.path().to_string(),
            is_dir: file_type.is_dir(),
            is_symlink: file_type.is_symlink(),
            name: name.clone(),
            size: meta.size.unwrap_or(0),
            permissions,
            permissions_text: format_mode(permissions),
            modified: meta.mtime.map(|v| v as i64),
            hidden: name.starts_with('.'),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(SftpList {
        path: resolved,
        entries,
    })
}

pub async fn realpath(state: &RemoteState, session_id: u32, path: &str) -> Result<String, AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    let target = if path.trim().is_empty() { "." } else { path };
    sftp.canonicalize(target)
        .await
        .map(|p| p.to_string())
        .map_err(|e| sftp_error("解析远程路径", e))
}

pub async fn mkdir(state: &RemoteState, session_id: u32, path: &str) -> Result<(), AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    sftp.create_dir(path).await.map_err(|e| sftp_error("创建远程目录", e))
}

pub async fn rename(
    state: &RemoteState,
    session_id: u32,
    old_path: &str,
    new_path: &str,
) -> Result<(), AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    sftp.rename(old_path, new_path)
        .await
        .map_err(|e| sftp_error("重命名远程文件", e))
}

pub async fn remove(
    state: &RemoteState,
    session_id: u32,
    path: &str,
    is_dir: bool,
) -> Result<(), AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    if is_dir {
        sftp.remove_dir(path)
            .await
            .map_err(|e| sftp_error("删除远程目录", e))
    } else {
        sftp.remove_file(path)
            .await
            .map_err(|e| sftp_error("删除远程文件", e))
    }
}

pub async fn chmod(
    state: &RemoteState,
    session_id: u32,
    path: &str,
    mode: u32,
) -> Result<(), AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    let attrs = Metadata {
        permissions: Some(mode & 0o7777),
        ..Default::default()
    };
    sftp.set_metadata(path, attrs)
        .await
        .map_err(|e| sftp_error("修改权限", e))
}

pub async fn read_text(
    state: &RemoteState,
    session_id: u32,
    path: &str,
) -> Result<SftpReadText, AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    let meta = sftp
        .metadata(path)
        .await
        .map_err(|e| sftp_error("读取远程文件信息", e))?;
    let size = meta.size.unwrap_or(0);
    if size as usize > MAX_TEXT_BYTES {
        return Err(AppError::new(
            "REMOTE.SFTP.TOO_LARGE",
            format!("文件过大（{} 字节），无法在编辑器中直接打开", size),
        ));
    }
    let mut file = sftp
        .open(path)
        .await
        .map_err(|e| sftp_error("打开远程文件", e))?;
    let mut buf = Vec::with_capacity(size as usize);
    file.read_to_end(&mut buf)
        .await
        .map_err(|e| remote_error("读取远程文件", e.to_string()))?;
    if buf.iter().take(8192).any(|b| *b == 0) {
        return Err(AppError::new(
            "REMOTE.SFTP.BINARY",
            "这是二进制文件，无法在文本编辑器中打开",
        ));
    }
    let text = String::from_utf8(buf).map_err(|_| {
        AppError::new(
            "REMOTE.SFTP.ENCODING",
            "远程文件不是有效的 UTF-8 文本，暂不支持直接编辑",
        )
    })?;
    let (content, eol) = if text.contains("\r\n") {
        (text.replace("\r\n", "\n"), "\r\n".to_string())
    } else {
        (text, "\n".to_string())
    };
    Ok(SftpReadText {
        content,
        eol,
        mtime: metadata_mtime(&meta),
        size,
    })
}

pub async fn write_text(
    state: &RemoteState,
    session_id: u32,
    path: &str,
    content: &str,
    eol: &str,
    expected_mtime: Option<i64>,
) -> Result<SftpWriteResult, AppError> {
    let conn = get_conn(state, session_id).await?;
    let sftp = conn.sftp.lock().await;
    if let Some(expected) = expected_mtime {
        if let Ok(meta) = sftp.metadata(path).await {
            let current = metadata_mtime(&meta);
            if let Some(current) = current {
                if current != expected {
                    let detail = serde_json::json!({
                        "path": path,
                        "mtime": current,
                        "size": meta.size.unwrap_or(0)
                    });
                    return Err(AppError {
                        code: "REMOTE.SFTP.EXTERNAL_CHANGED".to_string(),
                        message: "远程文件已在外部被修改".to_string(),
                        detail: Some(detail.to_string()),
                    });
                }
            }
        }
    }
    let payload = if eol == "\r\n" {
        content.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        content.replace("\r\n", "\n")
    };
    let mut file = sftp
        .open_with_flags(
            path,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| sftp_error("写入远程文件", e))?;
    file.write_all(payload.as_bytes())
        .await
        .map_err(|e| remote_error("写入远程文件", e.to_string()))?;
    file.flush()
        .await
        .map_err(|e| remote_error("写入远程文件", e.to_string()))?;
    drop(file);
    let meta = sftp.metadata(path).await.ok();
    Ok(SftpWriteResult {
        path: path.to_string(),
        mtime: meta.as_ref().and_then(metadata_mtime),
        size: meta.as_ref().and_then(|m| m.size).unwrap_or(payload.len() as u64),
        external_changed: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_remote_handles_root_and_relative() {
        assert_eq!(join_remote("", "a.txt"), "a.txt");
        assert_eq!(join_remote("/", "a.txt"), "/a.txt");
        assert_eq!(join_remote("/home/u", "a.txt"), "/home/u/a.txt");
        assert_eq!(join_remote("/home/u/", "sub"), "/home/u/sub");
    }

    #[test]
    fn parent_remote_moves_toward_root() {
        assert_eq!(parent_remote("/home/user/file.txt"), "/home/user");
        assert_eq!(parent_remote("/home/user/"), "/home");
        assert_eq!(parent_remote("/home"), "/");
        assert_eq!(parent_remote("/"), "/");
        assert_eq!(parent_remote(""), "/");
        assert_eq!(parent_remote("relative"), ".");
    }

    #[test]
    fn format_mode_renders_permission_bits() {
        assert_eq!(format_mode(0o644), "rw-r--r--");
        assert_eq!(format_mode(0o755), "rwxr-xr-x");
        assert_eq!(format_mode(0o600), "rw-------");
        assert_eq!(format_mode(0o000), "---------");
    }
}
