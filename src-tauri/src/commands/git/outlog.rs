//! Ring buffer of recent Git commands and their raw output, broadcast to the
//! frontend so the 「Git 输出」 panel and error toasts can show exactly what ran.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter};

use super::types::GitOutputEntry;

const MAX_ENTRIES: usize = 300;
const MAX_FIELD_CHARS: usize = 8 * 1024;

pub struct OutLog {
    app: AppHandle,
    inner: Mutex<OutLogInner>,
}

struct OutLogInner {
    next_id: u64,
    entries: VecDeque<GitOutputEntry>,
}

impl OutLog {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            inner: Mutex::new(OutLogInner {
                next_id: 1,
                entries: VecDeque::new(),
            }),
        }
    }

    pub fn push(
        &self,
        repo: &str,
        command: &str,
        exit_code: i32,
        stdout: &str,
        stderr: &str,
        duration_ms: u64,
        error: Option<(&str, &str)>,
    ) -> u64 {
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let stdout = truncate_output(stdout);
        let stderr = truncate_output(stderr);
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let id = guard.next_id;
        guard.next_id = guard.next_id.saturating_add(1);
        let entry = GitOutputEntry {
            id,
            time,
            repo: repo.to_string(),
            command: command.to_string(),
            exit_code,
            stdout,
            stderr,
            duration_ms,
            error_code: error.map(|(code, _)| code.to_string()),
            error_message: error.map(|(_, message)| message.to_string()),
        };
        if guard.entries.len() >= MAX_ENTRIES {
            guard.entries.pop_front();
        }
        guard.entries.push_back(entry.clone());
        drop(guard);
        let _ = self.app.emit("git://output", &entry);
        id
    }

    pub fn mark_error(&self, id: u64, code: &str, message: &str) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = guard.entries.iter_mut().find(|e| e.id == id) else {
            return;
        };
        entry.error_code = Some(code.to_string());
        entry.error_message = Some(message.to_string());
        let updated = entry.clone();
        drop(guard);
        let _ = self.app.emit("git://output", &updated);
    }

    pub fn list(&self) -> Vec<GitOutputEntry> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.entries.iter().cloned().collect()
    }

    pub fn clear(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.entries.clear();
    }
}

fn truncate_output(text: &str) -> String {
    if text.chars().count() <= MAX_FIELD_CHARS {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(MAX_FIELD_CHARS).collect();
    cut.push_str("\n…（输出已截断）");
    cut
}

/// Format argv for display: `git status --porcelain=v2`.
pub fn format_command(args: &[&str]) -> String {
    let mut out = String::from("git");
    for arg in args {
        out.push(' ');
        if arg.is_empty() || arg.chars().any(|c| c.is_whitespace() || c == '"') {
            out.push('"');
            out.push_str(&arg.replace('"', "\\\""));
            out.push('"');
        } else {
            out.push_str(arg);
        }
    }
    out
}
