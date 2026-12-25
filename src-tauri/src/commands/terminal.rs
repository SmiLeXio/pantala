//! Embedded terminal: real PTY sessions (ConPTY on Windows, forkpty elsewhere)
//! bridged to the xterm.js panel in the frontend through Tauri events.
//!
//! Sessions stay alive while the panel is hidden; output is streamed on
//! `terminal://output` and process exit on `terminal://exit`.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use super::error::AppError;

#[derive(Clone, Serialize)]
struct TerminalOutput {
    id: u32,
    data: String,
}

#[derive(Clone, Serialize)]
struct TerminalExit {
    id: u32,
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct TerminalState {
    sessions: Mutex<HashMap<u32, PtySession>>,
    next_id: AtomicU32,
}

impl TerminalState {
    fn kill_all(&self) {
        if let Ok(mut sessions) = self.sessions.lock() {
            for (_, mut session) in sessions.drain() {
                let _ = session.child.kill();
            }
        }
    }
}

impl Drop for TerminalState {
    fn drop(&mut self) {
        self.kill_all();
    }
}

fn terminal_error(code: &str, message: &str, detail: impl Into<String>) -> AppError {
    AppError {
        code: code.to_string(),
        message: message.to_string(),
        detail: Some(detail.into()),
    }
}

/// Resolve the shell used for new terminal tabs.
#[cfg(windows)]
fn shell_command() -> CommandBuilder {
    // Prefer PowerShell 7 when it is on PATH, otherwise fall back to the
    // Windows PowerShell that ships with every supported Windows version.
    let has_pwsh = std::env::var_os("PATH")
        .map(|paths| {
            std::env::split_paths(&paths).any(|dir| {
                let candidate = dir.join("pwsh.exe");
                candidate.is_file()
            })
        })
        .unwrap_or(false);
    let mut cmd = if has_pwsh {
        CommandBuilder::new("pwsh.exe")
    } else {
        CommandBuilder::new("powershell.exe")
    };
    cmd.arg("-NoLogo");
    cmd
}

#[cfg(not(windows))]
fn shell_command() -> CommandBuilder {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "/bin/bash".to_string());
    let mut cmd = CommandBuilder::new(shell);
    cmd.arg("-l");
    cmd
}

/// Decode a stream of UTF-8 bytes without breaking multi-byte sequences that
/// are split across PTY read chunks. Invalid bytes become U+FFFD.
fn decode_utf8_stream(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(text) => {
                out.push_str(text);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid = err.valid_up_to();
                if valid > 0 {
                    out.push_str(std::str::from_utf8(&pending[..valid]).unwrap_or(""));
                }
                match err.error_len() {
                    Some(len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid + len);
                    }
                    None => {
                        pending.drain(..valid);
                        break;
                    }
                }
            }
        }
    }
    out
}

/// Start a new interactive shell at `cwd` (or the parent directory if `cwd`
/// points at a file). Returns the session id used by the other commands.
#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    state: State<'_, TerminalState>,
    cwd: String,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<u32, AppError> {
    let raw = Path::new(&cwd);
    let dir = if raw.is_file() {
        raw.parent().map(Path::to_path_buf)
    } else if raw.is_dir() {
        Some(raw.to_path_buf())
    } else {
        None
    };
    let Some(dir) = dir else {
        return Err(AppError::new(
            "TERMINAL.NO_DIR",
            format!("目录不存在，无法打开终端：{}", cwd),
        ));
    };

    let size = PtySize {
        rows: rows.unwrap_or(24).clamp(1, 500),
        cols: cols.unwrap_or(80).clamp(1, 1000),
        pixel_width: 0,
        pixel_height: 0,
    };
    let pty = native_pty_system();
    let pair = pty
        .openpty(size)
        .map_err(|e| terminal_error("TERMINAL.PTY", "无法创建伪终端", e.to_string()))?;

    let mut cmd = shell_command();
    cmd.cwd(&dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("PANTALA_TERMINAL", "1");

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| terminal_error("TERMINAL.SPAWN", "无法启动终端 Shell", e.to_string()))?;
    // The slave handle must be closed in the parent so reads see EOF when the shell exits.
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| terminal_error("TERMINAL.READER", "无法读取终端输出", e.to_string()))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| terminal_error("TERMINAL.WRITER", "无法写入终端输入", e.to_string()))?;

    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    state
        .sessions
        .lock()
        .map_err(|_| terminal_error("TERMINAL.STATE", "终端状态不可用", ""))?
        .insert(
            id,
            PtySession {
                master: pair.master,
                writer,
                child,
            },
        );

    let event_app = app.clone();
    std::thread::Builder::new()
        .name(format!("pantala-pty-{}", id))
        .spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = decode_utf8_stream(&mut pending, &buf[..n]);
                        if !data.is_empty() {
                            let _ = event_app.emit("terminal://output", TerminalOutput { id, data });
                        }
                    }
                    Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            let _ = event_app.emit("terminal://exit", TerminalExit { id });
        })
        .map_err(|e| terminal_error("TERMINAL.THREAD", "无法启动终端读取线程", e.to_string()))?;

    Ok(id)
}

/// Send raw keyboard input / pasted text to the PTY.
#[tauri::command]
pub async fn terminal_write(
    state: State<'_, TerminalState>,
    id: u32,
    data: String,
) -> Result<(), AppError> {
    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| terminal_error("TERMINAL.STATE", "终端状态不可用", ""))?;
    let Some(session) = sessions.get_mut(&id) else {
        return Err(AppError::new("TERMINAL.NOT_FOUND", "终端会话不存在"));
    };
    session
        .writer
        .write_all(data.as_bytes())
        .and_then(|_| session.writer.flush())
        .map_err(|e| terminal_error("TERMINAL.WRITE", "无法写入终端", e.to_string()))
}

/// Resize the PTY viewport so full-screen terminal apps redraw correctly.
#[tauri::command]
pub async fn terminal_resize(
    state: State<'_, TerminalState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), AppError> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| terminal_error("TERMINAL.STATE", "终端状态不可用", ""))?;
    let Some(session) = sessions.get(&id) else {
        return Ok(());
    };
    session
        .master
        .resize(PtySize {
            rows: rows.clamp(1, 500),
            cols: cols.clamp(1, 1000),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| terminal_error("TERMINAL.RESIZE", "无法调整终端大小", e.to_string()))
}

/// Terminate the shell and forget the session.
#[tauri::command]
pub async fn terminal_close(state: State<'_, TerminalState>, id: u32) -> Result<(), AppError> {
    let removed = state
        .sessions
        .lock()
        .map_err(|_| terminal_error("TERMINAL.STATE", "终端状态不可用", ""))?
        .remove(&id);
    if let Some(mut session) = removed {
        let _ = session.child.kill();
    }
    Ok(())
}
