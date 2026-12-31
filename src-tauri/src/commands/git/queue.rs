//! Per-repository serial queue for Git write operations, plus progress event
//! parsing from `git` stderr lines.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;

use super::cmd;
use super::error::GitError;
use super::outlog::OutLog;
use super::types::{GitOperationEvent, GitProgress};

pub struct GitState {
    app: AppHandle,
    outlog: OutLog,
    locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    pending: Mutex<HashMap<String, u32>>,
    next_op: AtomicU64,
}

impl GitState {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            outlog: OutLog::new(app.clone()),
            app,
            locks: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            next_op: AtomicU64::new(1),
        })
    }

    pub fn log_command(
        &self,
        repo: &str,
        command: &str,
        exit_code: i32,
        stdout: &str,
        stderr: &str,
        duration_ms: u64,
        error: Option<(&str, &str)>,
    ) -> u64 {
        self.outlog.push(
            repo,
            command,
            exit_code,
            stdout,
            stderr,
            duration_ms,
            error,
        )
    }

    pub fn mark_outlog_error(&self, id: Option<u64>, code: &str, message: &str) {
        if let Some(id) = id {
            self.outlog.mark_error(id, code, message);
        }
    }

    pub fn output_list(&self) -> Vec<super::types::GitOutputEntry> {
        self.outlog.list()
    }

    pub fn output_clear(&self) {
        self.outlog.clear();
    }

    pub fn emit_operation(&self, event: &GitOperationEvent) {
        let _ = self.app.emit("git://operation", event);
    }

    fn lock_for(&self, repo: &str) -> Arc<AsyncMutex<()>> {
        let key = normalize_repo_key(repo);
        let mut map = self.locks.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(key)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    fn increment_pending(&self, repo: &str) -> u32 {
        let key = normalize_repo_key(repo);
        let mut map = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        let slot = map.entry(key).or_insert(0);
        *slot = slot.saturating_add(1);
        *slot
    }

    fn decrement_pending(&self, repo: &str) -> u32 {
        let key = normalize_repo_key(repo);
        let mut map = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        let slot = map.entry(key).or_insert(0);
        *slot = slot.saturating_sub(1);
        *slot
    }
}

fn normalize_repo_key(repo: &str) -> String {
    repo.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

static GLOBAL: OnceLock<Arc<GitState>> = OnceLock::new();

pub fn init(state: Arc<GitState>) {
    let _ = GLOBAL.set(state);
}

pub fn state() -> Option<Arc<GitState>> {
    GLOBAL.get().cloned()
}

#[derive(Clone)]
pub struct StreamTarget {
    pub state: Arc<GitState>,
    pub repo: String,
    pub op: String,
    pub id: String,
}

impl StreamTarget {
    pub fn on_line(&self, line: &str) {
        if let Some(progress) = parse_progress(line) {
            self.state.emit_operation(&GitOperationEvent {
                id: self.id.to_string(),
                repo: self.repo.to_string(),
                op: self.op.to_string(),
                phase: "progress".to_string(),
                progress: Some(progress),
                text: None,
                queued: None,
                error: None,
            });
        }
    }
}

pub struct WriteContext {
    pub state: Arc<GitState>,
    pub id: String,
    pub repo: String,
    pub op: String,
}

impl WriteContext {
    fn target(&self) -> StreamTarget {
        StreamTarget {
            state: self.state.clone(),
            repo: self.repo.clone(),
            op: self.op.clone(),
            id: self.id.clone(),
        }
    }

    pub fn run_in(&self, dir: &str, args: &[&str]) -> Result<cmd::GitOutput, GitError> {
        cmd::run_raw(
            Some(&self.state),
            dir,
            args,
            false,
            None,
            Some(self.target()),
        )
    }

    pub fn run_ok_in(
        &self,
        dir: &str,
        args: &[&str],
        action: &str,
    ) -> Result<cmd::GitOutput, GitError> {
        let out = self.run_in(dir, args)?;
        if out.ok {
            return Ok(out);
        }
        Err(cmd::classify_failure(action, &out))
    }

    pub fn run(&self, args: &[&str]) -> Result<cmd::GitOutput, GitError> {
        self.run_in(&self.repo, args)
    }

    pub fn run_ok(&self, args: &[&str], action: &str) -> Result<cmd::GitOutput, GitError> {
        self.run_ok_in(&self.repo, args, action)
    }

    pub fn run_with_stdin(
        &self,
        args: &[&str],
        stdin_text: &str,
    ) -> Result<cmd::GitOutput, GitError> {
        cmd::run_raw(
            Some(&self.state),
            &self.repo,
            args,
            false,
            Some(stdin_text),
            None,
        )
    }
}

/// Serialize one write operation per repository. New operations wait for the
/// current one to finish; progress events are emitted around the closure.
pub async fn run_write<T, F>(
    state: &Arc<GitState>,
    repo: &str,
    op: &str,
    f: F,
) -> Result<T, GitError>
where
    F: FnOnce(&WriteContext) -> Result<T, GitError>,
{
    let lock = state.lock_for(repo);
    let id = format!("git-{}", state.next_op.fetch_add(1, Ordering::Relaxed));
    let pending = state.increment_pending(repo);
    state.emit_operation(&GitOperationEvent {
        id: id.clone(),
        repo: repo.to_string(),
        op: op.to_string(),
        phase: "started".to_string(),
        progress: None,
        text: None,
        queued: Some(pending.saturating_sub(1)),
        error: None,
    });
    let _guard = lock.lock().await;
    let ctx = WriteContext {
        state: state.clone(),
        id: id.clone(),
        repo: repo.to_string(),
        op: op.to_string(),
    };
    let result = f(&ctx);
    let remaining = state.decrement_pending(repo).saturating_sub(1);
    match &result {
        Ok(_) => state.emit_operation(&GitOperationEvent {
            id,
            repo: repo.to_string(),
            op: op.to_string(),
            phase: "done".to_string(),
            progress: None,
            text: None,
            queued: Some(remaining),
            error: None,
        }),
        Err(err) => state.emit_operation(&GitOperationEvent {
            id,
            repo: repo.to_string(),
            op: op.to_string(),
            phase: "failed".to_string(),
            progress: None,
            text: None,
            queued: Some(remaining),
            error: Some(err.clone()),
        }),
    }
    result
}

/// Parse git progress lines such as `Receiving objects:  45% (123/456)`.
pub fn parse_progress(line: &str) -> Option<GitProgress> {
    let cleaned = line
        .trim()
        .trim_start_matches("remote:")
        .trim();
    let stages = [
        "Enumerating objects",
        "Counting objects",
        "Compressing objects",
        "Receiving objects",
        "Resolving deltas",
        "Writing objects",
        "Checking out files",
        "Updating files",
        "Expanding reachable objects",
    ];
    let stage = stages.iter().find(|stage| cleaned.starts_with(**stage))?;
    let rest = cleaned[stage.len()..].trim_start();
    let rest = rest.strip_prefix(':').unwrap_or(rest).trim_start();
    let percent = rest
        .split('%')
        .next()
        .and_then(|num| num.trim().parse::<u8>().ok());
    let detail = rest
        .find('%')
        .map(|idx| rest[idx + 1..].trim().to_string())
        .filter(|s| !s.is_empty());
    Some(GitProgress {
        stage: stage.to_string(),
        percent,
        detail,
        text: line.trim().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_progress_lines() {
        let p = parse_progress("Receiving objects:  45% (123/456), 1.2 MiB | 500 KiB/s").unwrap();
        assert_eq!(p.stage, "Receiving objects");
        assert_eq!(p.percent, Some(45));
        assert!(p.detail.unwrap().contains("123/456"));

        let p = parse_progress("remote: Counting objects: 100% (5/5), done.").unwrap();
        assert_eq!(p.stage, "Counting objects");
        assert_eq!(p.percent, Some(100));

        assert!(parse_progress("To https://example.com/repo.git").is_none());
    }
}
