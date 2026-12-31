//! Unified Git process wrapper.
//!
//! Every command runs `git -c core.quotepath=false -c color.ui=false -c core.editor=true
//! -c advice.detachedHead=false …` with a stable C locale. Read-only commands get
//! `GIT_OPTIONAL_LOCKS=0` and a timeout; write/network commands can stream stderr
//! progress lines. Every invocation is recorded in the Git output ring log.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use super::error::GitError;
use super::outlog::format_command;
use super::queue::{self, GitState, StreamTarget};
use super::truncate_detail;

const READ_TIMEOUT: Duration = Duration::from_secs(15);

pub struct GitOutput {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub outlog_id: Option<u64>,
    pub duration_ms: u64,
}

fn build_command(repo: &str, args: &[&str], read_only: bool, stdin: bool) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(repo)
        .arg("-c")
        .arg("core.quotepath=false")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("core.editor=true")
        .arg("-c")
        .arg("advice.detachedHead=false")
        .args(args)
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_MERGE_AUTOEDIT", "no")
        .env("GIT_EDITOR", "true")
        .env("GIT_PAGER", "cat")
        .stdin(if stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if read_only {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Execute git and capture output. Failures to *spawn* git return `Err`; a
/// non-zero exit status is returned in `GitOutput` so callers can inspect it.
pub fn run_raw(
    state: Option<&GitState>,
    repo: &str,
    args: &[&str],
    read_only: bool,
    stdin_text: Option<&str>,
    stream: Option<StreamTarget>,
) -> Result<GitOutput, GitError> {
    let started = Instant::now();
    let display = format_command(args);
    let mut cmd = build_command(repo, args, read_only, stdin_text.is_some());
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(err) => {
            let git_err = GitError::unavailable(err.to_string());
            if let Some(state) = state {
                let id = state.log_command(
                    repo,
                    &display,
                    -1,
                    "",
                    &err.to_string(),
                    started.elapsed().as_millis() as u64,
                    Some((&git_err.code, &git_err.message)),
                );
                return Err(git_err.with_outlog(Some(id)));
            }
            return Err(git_err);
        }
    };

    let writer = if let Some(text) = stdin_text {
        let mut stdin = child.stdin.take();
        let payload = text.as_bytes().to_vec();
        Some(thread::spawn(move || {
            if let Some(ref mut pipe) = stdin {
                let _ = pipe.write_all(&payload);
                let _ = pipe.flush();
            }
        }))
    } else {
        None
    };

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let stderr_handle = child.stderr.take().map(|mut pipe| {
        let stream = stream.clone();
        thread::spawn(move || {
            let mut full = Vec::new();
            let mut pending: Vec<u8> = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = match pipe.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => n,
                    Err(_) => break,
                };
                full.extend_from_slice(&buf[..n]);
                if let Some(target) = stream.as_ref() {
                    pending.extend_from_slice(&buf[..n]);
                    while let Some(pos) = pending
                        .iter()
                        .position(|&b| b == b'\n' || b == b'\r')
                    {
                        let line: Vec<u8> = pending.drain(..=pos).collect();
                        let line = String::from_utf8_lossy(&line);
                        let trimmed = line.trim();
                        if !trimmed.is_empty() {
                            target.on_line(trimmed);
                        }
                    }
                }
            }
            if let Some(target) = stream.as_ref() {
                if !pending.is_empty() {
                    let line = String::from_utf8_lossy(&pending);
                    let trimmed = line.trim();
                    if !trimmed.is_empty() {
                        target.on_line(trimmed);
                    }
                }
            }
            full
        })
    });

    let timeout = if read_only { Some(READ_TIMEOUT) } else { None };
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if let Some(limit) = timeout {
                    if started.elapsed() >= limit {
                        timed_out = true;
                        let _ = child.kill();
                        break child.wait().ok();
                    }
                }
                thread::sleep(Duration::from_millis(2));
            }
            Err(_) => break None,
        }
    };
    if let Some(handle) = writer {
        let _ = handle.join();
    }
    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let mut stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    if timed_out {
        stderr_bytes.extend_from_slice(b"\noperation timed out");
    }
    let stdout = String::from_utf8_lossy(&stdout_bytes).into_owned();
    let stderr = String::from_utf8_lossy(&stderr_bytes).into_owned();
    let exit_code = status.and_then(|s| s.code()).unwrap_or(-1);
    let ok = !timed_out && status.map(|s| s.success()).unwrap_or(false);
    let duration_ms = started.elapsed().as_millis() as u64;
    let outlog_id = state.map(|state| {
        state.log_command(repo, &display, exit_code, &stdout, &stderr, duration_ms, None)
    });
    Ok(GitOutput {
        ok,
        stdout,
        stderr,
        exit_code,
        outlog_id,
        duration_ms,
    })
}

pub fn run(repo: &str, args: &[&str], read_only: bool) -> Result<GitOutput, GitError> {
    let state = queue::state();
    run_raw(state.as_deref(), repo, args, read_only, None, None)
}

pub fn run_with_stdin(repo: &str, args: &[&str], stdin_text: &str) -> Result<GitOutput, GitError> {
    let state = queue::state();
    run_raw(state.as_deref(), repo, args, false, Some(stdin_text), None)
}

fn failure_detail(out: &GitOutput) -> &str {
    if out.stderr.trim().is_empty() {
        &out.stdout
    } else {
        &out.stderr
    }
}

pub fn classify_failure(action: &str, out: &GitOutput) -> GitError {
    let err = GitError::classify(action, failure_detail(out)).with_outlog(out.outlog_id);
    record_error(out, &err);
    err
}

/// Run a command and classify a non-zero exit into a user-facing `GitError`.
pub fn run_ok(repo: &str, args: &[&str], action: &str, read_only: bool) -> Result<GitOutput, GitError> {
    let out = run(repo, args, read_only)?;
    if out.ok {
        return Ok(out);
    }
    let err = GitError::classify(action, failure_detail(&out)).with_outlog(out.outlog_id);
    record_error(&out, &err);
    Err(err)
}

pub fn run_ok_with_stdin(
    repo: &str,
    args: &[&str],
    stdin_text: &str,
    action: &str,
) -> Result<GitOutput, GitError> {
    let out = run_with_stdin(repo, args, stdin_text)?;
    if out.ok {
        return Ok(out);
    }
    let err = GitError::classify(action, failure_detail(&out)).with_outlog(out.outlog_id);
    record_error(&out, &err);
    Err(err)
}

/// Streaming write operation: runs in the caller's per-repo queue and emits
/// `git://operation` progress events parsed from stderr.
pub fn run_ok_stream(
    state: &GitState,
    repo: &str,
    args: &[&str],
    action: &str,
    target: StreamTarget,
) -> Result<GitOutput, GitError> {
    let out = run_raw(Some(state), repo, args, false, None, Some(target))?;
    if out.ok {
        return Ok(out);
    }
    let err = GitError::classify(action, failure_detail(&out)).with_outlog(out.outlog_id);
    record_error(&out, &err);
    Err(err)
}

fn record_error(out: &GitOutput, err: &GitError) {
    if let Some(state) = queue::state() {
        state.mark_outlog_error(out.outlog_id, &err.code, &err.message);
    }
}

pub fn combined_output(out: &GitOutput) -> String {
    let mut parts = Vec::new();
    if !out.stdout.trim().is_empty() {
        parts.push(out.stdout.trim().to_string());
    }
    if !out.stderr.trim().is_empty() {
        parts.push(out.stderr.trim().to_string());
    }
    let joined = parts.join("\n");
    truncate_detail(&joined)
}
