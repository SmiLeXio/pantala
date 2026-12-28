//! Git integration: read-only status comes from libgit2 (`git2`), while
//! diff/branch/staging/commit/remote operations use the system `git` CLI so
//! credential helpers, hooks and worktrees behave exactly like git itself.
//! Every command is asynchronous from the frontend's point of view and returns
//! plain, serializable data.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};

use git2::{ErrorCode, Repository, Status, StatusOptions};
use serde::Serialize;

use super::error::AppError;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    /// Path relative to the repository top-level, using forward slashes (git style).
    /// The frontend derives the absolute path from `root + path`, which roughly
    /// halves the IPC payload for repositories with thousands of changes.
    pub path: String,
    pub status: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub root: String,
    pub branch: String,
    pub detached: bool,
    pub upstream: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub staged: Vec<GitChange>,
    pub unstaged: Vec<GitChange>,
    pub untracked: Vec<GitChange>,
    pub conflicted: Vec<GitChange>,
    /// In-progress operation that may need resolving/aborting (`merge`, `rebase`, ...).
    pub operation: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    pub name: String,
    pub short_hash: String,
    pub current: bool,
    pub upstream: Option<String>,
    pub subject: String,
    pub remote: bool,
    pub local_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktree {
    /// Absolute folder path of the worktree (main or linked).
    pub path: String,
    /// Checked-out branch name, or `None` when HEAD is detached / bare.
    pub branch: Option<String>,
    /// Abbreviated HEAD commit id.
    pub head: String,
    pub detached: bool,
    pub bare: bool,
    pub locked: bool,
    pub prunable: bool,
    /// True for the primary worktree (the one containing `.git`).
    pub main: bool,
    /// True when this worktree is the repository `repo` was opened from.
    pub current: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitMergeResult {
    /// `success`, `conflict`, or `failed`.
    pub status: String,
    pub message: String,
    /// Source local branch name that was merged into the current branch.
    pub branch: String,
    pub fast_forward: bool,
    pub up_to_date: bool,
    /// In-progress repository operation after the command (e.g. `merge` on conflict).
    pub operation: Option<String>,
    /// Conflicted file paths relative to the repository root (empty unless status is `conflict`).
    pub conflicted: Vec<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub email: String,
    pub date: String,
    pub parents: Vec<String>,
    pub refs: Vec<String>,
    pub subject: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFilePair {
    pub old: String,
    pub new: String,
    pub old_label: String,
    pub new_label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStat {
    pub path: String,
    pub additions: u32,
    pub deletions: u32,
}

struct GitOutput {
    ok: bool,
    stdout: String,
    stderr: String,
}

fn truncate_detail(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() > 4000 {
        let cut: String = trimmed.chars().take(4000).collect();
        format!("{}…", cut)
    } else {
        trimmed.to_string()
    }
}

fn git_error(action: &str, detail: &str) -> AppError {
    AppError {
        code: "git.failed".to_string(),
        message: format!("Git {}失败", action),
        detail: if detail.trim().is_empty() {
            None
        } else {
            Some(truncate_detail(detail))
        },
    }
}

fn native_path(p: &str) -> String {
    if cfg!(windows) {
        p.replace('/', "\\")
    } else {
        p.to_string()
    }
}

fn run_raw(dir: &str, args: &[&str]) -> Result<GitOutput, AppError> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .arg("-c")
        .arg("core.quotepath=false")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("core.pager=cat")
        .arg("-c")
        .arg("status.renames=false")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_MERGE_AUTOEDIT", "no");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().map_err(|e| AppError {
        code: "git.unavailable".to_string(),
        message: "无法运行 git，请确认已安装 Git 并加入 PATH".to_string(),
        detail: Some(e.to_string()),
    })?;
    Ok(GitOutput {
        ok: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

fn run_git_with_stdin(dir: &str, args: &[&str], stdin_text: &str) -> Result<GitOutput, AppError> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .arg("-c")
        .arg("core.quotepath=false")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("core.pager=cat")
        .arg("-c")
        .arg("status.renames=false")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_MERGE_AUTOEDIT", "no")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| AppError {
        code: "git.unavailable".to_string(),
        message: "无法运行 git，请确认已安装 Git 并加入 PATH".to_string(),
        detail: Some(e.to_string()),
    })?;
    let mut stdin = child.stdin.take().ok_or_else(|| AppError {
        code: "git.failed".to_string(),
        message: "无法写入 git 补丁".to_string(),
        detail: None,
    })?;
    let payload = stdin_text.as_bytes().to_vec();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&payload);
        let _ = stdin.flush();
    });
    let output = child.wait_with_output().map_err(|e| AppError {
        code: "git.failed".to_string(),
        message: "等待 git 执行失败".to_string(),
        detail: Some(e.to_string()),
    })?;
    let _ = writer.join();
    Ok(GitOutput {
        ok: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

fn run_git(repo: &str, args: &[&str]) -> Result<GitOutput, AppError> {
    run_raw(repo, args)
}

fn git_ok(repo: &str, args: &[&str], action: &str) -> Result<GitOutput, AppError> {
    let out = run_git(repo, args)?;
    if !out.ok {
        let detail = if out.stderr.trim().is_empty() {
            &out.stdout
        } else {
            &out.stderr
        };
        return Err(git_error(action, detail));
    }
    Ok(out)
}

fn combined_output(out: &GitOutput) -> String {
    let mut parts = Vec::new();
    if !out.stdout.trim().is_empty() {
        parts.push(out.stdout.trim().to_string());
    }
    if !out.stderr.trim().is_empty() {
        parts.push(out.stderr.trim().to_string());
    }
    parts.join("\n")
}

fn repo_git_dir(repo: &str) -> Option<std::path::PathBuf> {
    if let Ok(repository) = Repository::open(repo) {
        let git_dir = repository.path().to_path_buf();
        if git_dir.is_dir() {
            return Some(git_dir);
        }
    }
    let fallback = Path::new(repo).join(".git");
    fallback.is_dir().then_some(fallback)
}

fn detect_operation(repo: &str) -> Option<String> {
    // `Repository::open` resolves linked worktrees (where `.git` is a file) to
    // the real gitdir, so merge/rebase state is detected there too.
    let git_dir = repo_git_dir(repo)?;
    if git_dir.join("MERGE_HEAD").exists() {
        Some("merge".to_string())
    } else if git_dir.join("rebase-merge").is_dir() || git_dir.join("rebase-apply").is_dir() {
        Some("rebase".to_string())
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick".to_string())
    } else {
        None
    }
}

fn join_rel(repo: &str, rel: &str) -> String {
    let p = Path::new(repo).join(rel);
    p.to_string_lossy().into_owned()
}

fn parse_status_entries(_repo: &str, text: &str) -> (Vec<GitChange>, Vec<GitChange>, Vec<GitChange>, Vec<GitChange>) {
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();
    let mut conflicted = Vec::new();
    for entry in text.split('\0') {
        if entry.is_empty() || entry.starts_with("##") {
            continue;
        }
        let bytes = entry.as_bytes();
        if bytes.len() < 4 {
            continue;
        }
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let path = entry[3..].to_string();
        let is_conflict = matches!(
            (x, y),
            ('D', 'D') | ('A', 'U') | ('U', 'D') | ('U', 'A') | ('D', 'U') | ('A', 'A') | ('U', 'U')
        );
        if is_conflict {
            conflicted.push(GitChange {
                path,
                status: "!".to_string(),
            });
            continue;
        }
        if x == '?' && y == '?' {
            untracked.push(GitChange {
                path,
                status: "?".to_string(),
            });
            continue;
        }
        if x != ' ' && x != '?' {
            staged.push(GitChange {
                path: path.clone(),
                status: x.to_string(),
            });
        }
        if y != ' ' && y != '?' {
            unstaged.push(GitChange {
                path,
                status: y.to_string(),
            });
        }
    }
    (staged, unstaged, untracked, conflicted)
}

fn status_entries(repo: &str) -> Result<(Vec<GitChange>, Vec<GitChange>, Vec<GitChange>, Vec<GitChange>), AppError> {
    let out = git_ok(
        repo,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        "读取状态",
    )?;
    Ok(parse_status_entries(repo, &out.stdout))
}

fn has_head(repo: &str) -> bool {
    run_git(repo, &["rev-parse", "--verify", "-q", "HEAD"])
        .map(|o| o.ok)
        .unwrap_or(false)
}

fn local_branch_exists(repo: &str, name: &str) -> bool {
    run_git(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{}", name)])
        .map(|o| o.ok)
        .unwrap_or(false)
}

fn remote_branch_exists(repo: &str, name: &str) -> bool {
    run_git(repo, &["show-ref", "--verify", "--quiet", &format!("refs/remotes/{}", name)])
        .map(|o| o.ok)
        .unwrap_or(false)
}

fn validate_branch_name(name: &str) -> Result<String, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(GitError::new("分支名称不能为空"));
    }
    if trimmed.starts_with('-') || trimmed.contains(char::is_whitespace) {
        return Err(GitError::new("分支名称无效"));
    }
    Ok(trimmed.to_string())
}

struct GitError;
impl GitError {
    fn new(msg: &str) -> AppError {
        AppError {
            code: "git.invalid".to_string(),
            message: msg.to_string(),
            detail: None,
        }
    }
}

fn worktree_dirty(repo: &str) -> Result<bool, AppError> {
    let (staged, unstaged, untracked, conflicted) = status_entries(repo)?;
    Ok(!staged.is_empty() || !unstaged.is_empty() || !untracked.is_empty() || !conflicted.is_empty())
}

#[tauri::command]
pub async fn git_find_repo(path: String) -> Option<String> {
    // Pure read: discover the worktree in-process instead of spawning git.
    let repo = Repository::discover(Path::new(&path)).ok()?;
    let workdir = repo.workdir()?;
    let text = native_path(&workdir.to_string_lossy());
    let trimmed = text.trim_end_matches(['\\', '/']);
    if trimmed.is_empty() {
        Some(text)
    } else if trimmed.ends_with(':') {
        // Drive root (e.g. `C:`): keep the separator.
        Some(format!("{}\\", trimmed))
    } else {
        Some(trimmed.to_string())
    }
}

#[tauri::command]
pub async fn git_status(repo: String) -> Result<GitRepoStatus, AppError> {
    // Read side uses libgit2 (in-process, no CLI spawn): status of a large
    // worktree stays well under the 150 ms budget. Write/network operations
    // keep using the system git CLI for credential helpers and hooks.
    let repository = Repository::open(&repo)
        .map_err(|e| git_error("读取状态", e.message()))?;

    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .include_unmodified(false)
        .exclude_submodules(true)
        .renames_head_to_index(false)
        .renames_index_to_workdir(false)
        .no_refresh(true)
        .update_index(false);
    let statuses = repository
        .statuses(Some(&mut opts))
        .map_err(|e| git_error("读取状态", e.message()))?;

    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();
    let mut conflicted = Vec::new();

    for entry in statuses.iter() {
        let s = entry.status();
        let path = match entry.path() {
            Ok(p) => p.to_string(),
            Err(_) => String::from_utf8_lossy(entry.path_bytes()).into_owned(),
        };
        if s.contains(Status::CONFLICTED) {
            conflicted.push(GitChange {
                path,
                status: "!".to_string(),
            });
            continue;
        }

        let index_status = if s.contains(Status::INDEX_NEW) {
            Some("A")
        } else if s.contains(Status::INDEX_MODIFIED) {
            Some("M")
        } else if s.contains(Status::INDEX_DELETED) {
            Some("D")
        } else if s.contains(Status::INDEX_RENAMED) {
            Some("R")
        } else if s.contains(Status::INDEX_TYPECHANGE) {
            Some("T")
        } else {
            None
        };
        let wt_status = if s.contains(Status::WT_NEW) {
            Some("?")
        } else if s.contains(Status::WT_MODIFIED) {
            Some("M")
        } else if s.contains(Status::WT_DELETED) {
            Some("D")
        } else if s.contains(Status::WT_RENAMED) {
            Some("R")
        } else if s.contains(Status::WT_TYPECHANGE) {
            Some("T")
        } else if s.contains(Status::WT_UNREADABLE) {
            Some("M")
        } else {
            None
        };

        if let Some(x) = index_status {
            staged.push(GitChange {
                path: path.clone(),
                status: x.to_string(),
            });
        }
        match wt_status {
            Some("?") if index_status.is_none() => untracked.push(GitChange {
                path,
                status: "?".to_string(),
            }),
            Some(y) if y != "?" => unstaged.push(GitChange {
                path,
                status: y.to_string(),
            }),
            _ => {}
        }
    }

    let branch: String;
    let mut oid = String::new();
    let mut detached = false;
    let mut upstream: Option<String> = None;
    let (mut ahead, mut behind) = (0i64, 0i64);
    let mut local_oid = None;

    match repository.head() {
        Ok(head) => {
            if let Some(target) = head.target() {
                local_oid = Some(target);
                oid = target.to_string();
            } else if let Ok(commit) = head.peel_to_commit() {
                local_oid = Some(commit.id());
                oid = commit.id().to_string();
            }
            if head.is_branch() {
                branch = head.shorthand().unwrap_or("").to_string();
                if let Ok(up_ref) = repository.branch_upstream_name(head.name().unwrap_or("")) {
                    if let Ok(up_name) = up_ref.as_str() {
                        let short = up_name
                            .strip_prefix("refs/remotes/")
                            .or_else(|| up_name.strip_prefix("refs/heads/"))
                            .unwrap_or(up_name);
                        if !short.is_empty() {
                            upstream = Some(short.to_string());
                        }
                    }
                }
                if let (Some(local), Ok(up_ref)) = (
                    local_oid,
                    repository.branch_upstream_name(head.name().unwrap_or("")),
                ) {
                    if let Some(up_oid) = up_ref
                        .as_str()
                        .ok()
                        .and_then(|n| repository.refname_to_id(n).ok())
                    {
                        if let Ok((a, b)) = repository.graph_ahead_behind(local, up_oid) {
                            ahead = a as i64;
                            behind = b as i64;
                        }
                    }
                }
            } else {
                detached = true;
                if oid.len() >= 7 {
                    branch = oid[..7].to_string();
                } else if oid.is_empty() {
                    branch = "(无提交)".to_string();
                } else {
                    branch = oid.clone();
                }
            }
        }
        Err(e) if e.code() == ErrorCode::UnbornBranch => {
            // No commit yet: keep the symbolic branch name (e.g. `main`),
            // matching `git status --branch`.
            branch = repository
                .find_reference("HEAD")
                .ok()
                .and_then(|r| {
                    r.symbolic_target()
                        .ok()
                        .flatten()
                        .map(|t| t.strip_prefix("refs/heads/").unwrap_or(t).to_string())
                })
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| "(无提交)".to_string());
        }
        Err(e) => return Err(git_error("读取状态", e.message())),
    }

    let operation = detect_operation(&repo);
    Ok(GitRepoStatus {
        root: repo,
        branch,
        detached,
        upstream,
        ahead,
        behind,
        staged,
        unstaged,
        untracked,
        conflicted,
        operation,
    })
}

/// Abort the in-progress merge / rebase / cherry-pick so the worktree returns to a clean state.
#[tauri::command]
pub async fn git_abort_operation(repo: String) -> Result<String, AppError> {
    let op = detect_operation(&repo).ok_or_else(|| AppError {
        code: "git.noop".to_string(),
        message: "当前没有进行中的合并或变基操作".to_string(),
        detail: None,
    })?;
    let (action, label, msg) = match op.as_str() {
        "merge" => ("放弃合并", "merge", "已放弃合并"),
        "rebase" => ("放弃变基", "rebase", "已放弃变基"),
        _ => ("放弃拣选", "cherry-pick", "已放弃拣选"),
    };
    git_ok(&repo, &[label, "--abort"], action)?;
    Ok(msg.to_string())
}

fn head_commit_id(repo: &str) -> Option<String> {
    if !has_head(repo) {
        return None;
    }
    run_git(repo, &["rev-parse", "--verify", "-q", "HEAD"])
        .ok()
        .filter(|out| out.ok)
        .map(|out| out.stdout.trim().to_string())
        .filter(|id| !id.is_empty())
}

/// Merge a local branch into the current branch using `git merge --no-edit`
/// (system `git`; `run_raw` already sets `GIT_MERGE_AUTOEDIT=no`).
///
/// Merge conflicts are a normal outcome and return `status: "conflict"` with
/// the conflicted file list and `operation: "merge"` instead of an error, so
/// the frontend can show the conflict UI and keep `git_abort_operation` usable.
#[tauri::command]
pub async fn git_merge(repo: String, branch: String) -> Result<GitMergeResult, AppError> {
    let branch = validate_branch_name(&branch)?;
    if branch == "HEAD" {
        return Err(GitError::new("只能合并本地分支"));
    }
    if !local_branch_exists(&repo, &branch) {
        let msg = format!("只能合并本地分支：未找到本地分支「{}」", branch);
        return Err(GitError::new(&msg));
    }
    let current = run_git(&repo, &["symbolic-ref", "--short", "-q", "HEAD"])?;
    if !current.ok || current.stdout.trim().is_empty() {
        return Err(GitError::new("当前不在任何分支上，无法合并"));
    }
    let current_branch = current.stdout.trim().to_string();
    if current_branch == branch {
        return Err(GitError::new("不能将分支合并到它自身"));
    }
    if let Some(op) = detect_operation(&repo) {
        let label = match op.as_str() {
            "merge" => "合并",
            "rebase" => "变基",
            "cherry-pick" => "拣选",
            _ => "操作",
        };
        return Err(AppError {
            code: "git.operation_in_progress".to_string(),
            message: format!("当前有进行中的{}，请先完成或放弃后再合并", label),
            detail: None,
        });
    }
    if worktree_dirty(&repo)? {
        return Err(AppError {
            code: "git.merge_dirty".to_string(),
            message: "工作区有未提交的更改，请先提交或暂存后再合并".to_string(),
            detail: None,
        });
    }

    let before = head_commit_id(&repo);
    let out = run_git(&repo, &["merge", "--no-edit", &branch])?;
    let detail = {
        let text = combined_output(&out);
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    };

    if out.ok {
        let after = head_commit_id(&repo);
        let up_to_date = before.is_some() && before == after;
        let parent_count = run_git(&repo, &["rev-list", "--parents", "-n", "1", "HEAD"])
            .ok()
            .filter(|o| o.ok)
            .map(|o| {
                o.stdout
                    .split_whitespace()
                    .count()
                    .saturating_sub(1)
            })
            .unwrap_or(0);
        let fast_forward = !up_to_date && after.is_some() && parent_count <= 1;
        let message = if up_to_date {
            format!("当前分支已包含分支 {}，无需合并", branch)
        } else if fast_forward {
            format!("已快进合并分支 {}", branch)
        } else {
            format!("已将分支 {} 合并到当前分支", branch)
        };
        return Ok(GitMergeResult {
            status: "success".to_string(),
            message,
            branch,
            fast_forward,
            up_to_date,
            operation: detect_operation(&repo),
            conflicted: Vec::new(),
            detail,
        });
    }

    if detect_operation(&repo).as_deref() == Some("merge") {
        let mut conflicted: Vec<String> = match status_entries(&repo) {
            Ok((_, _, _, entries)) => entries.into_iter().map(|entry| entry.path).collect(),
            Err(_) => Vec::new(),
        };
        if conflicted.is_empty() {
            if let Ok(diff) = run_git(&repo, &["diff", "--name-only", "--diff-filter=U"]) {
                if diff.ok {
                    conflicted = diff
                        .stdout
                        .lines()
                        .map(str::trim)
                        .filter(|line| !line.is_empty())
                        .map(str::to_string)
                        .collect();
                }
            }
        }
        conflicted.sort();
        let message = if conflicted.is_empty() {
            format!("合并分支 {} 时发生冲突，请解决冲突后提交", branch)
        } else {
            format!(
                "合并分支 {} 时发生冲突（{} 个冲突文件），请解决后提交",
                branch,
                conflicted.len()
            )
        };
        return Ok(GitMergeResult {
            status: "conflict".to_string(),
            message,
            branch,
            fast_forward: false,
            up_to_date: false,
            operation: Some("merge".to_string()),
            conflicted,
            detail,
        });
    }

    Ok(GitMergeResult {
        status: "failed".to_string(),
        message: format!("合并分支 {} 失败", branch),
        branch,
        fast_forward: false,
        up_to_date: false,
        operation: detect_operation(&repo),
        conflicted: Vec::new(),
        detail,
    })
}

#[tauri::command]
pub async fn git_branches(repo: String) -> Result<Vec<GitBranch>, AppError> {
    let fmt = "%(refname)%09%(refname:short)%09%(objectname:short)%09%(HEAD)%09%(upstream:short)%09%(subject)";
    let out = git_ok(
        &repo,
        &[
            "for-each-ref",
            &format!("--format={}", fmt),
            "refs/heads",
            "refs/remotes",
        ],
        "读取分支",
    )?;
    let mut branches = Vec::new();
    for line in out.stdout.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.splitn(6, '\t');
        let full = parts.next().unwrap_or("").trim();
        let name = parts.next().unwrap_or("").trim().to_string();
        if name.is_empty() {
            continue;
        }
        let short_hash = parts.next().unwrap_or("").trim().to_string();
        let current = parts.next().unwrap_or("").trim() == "*";
        let upstream = parts.next().unwrap_or("").trim().to_string();
        let subject = parts.next().unwrap_or("").trim().to_string();
        if full.starts_with("refs/heads/") {
            branches.push(GitBranch {
                name,
                short_hash,
                current,
                upstream: if upstream.is_empty() { None } else { Some(upstream) },
                subject,
                remote: false,
                local_name: None,
            });
        } else if full.starts_with("refs/remotes/") {
            if name == "HEAD" || name.ends_with("/HEAD") {
                continue;
            }
            let local_name = name.split_once('/').map(|(_, rest)| rest.to_string());
            if let Some(ref local) = local_name {
                if local.is_empty() {
                    continue;
                }
            }
            branches.push(GitBranch {
                name,
                short_hash,
                current: false,
                upstream: if upstream.is_empty() { None } else { Some(upstream) },
                subject,
                remote: true,
                local_name,
            });
        }
    }
    Ok(branches)
}

fn canonical_or_norm(path: &str) -> String {
    match std::fs::canonicalize(path) {
        Ok(p) => p.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase(),
        Err(_) => native_path(path)
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase(),
    }
}

fn parse_worktrees(text: &str, repo: &str) -> Vec<GitWorktree> {
    let current = canonical_or_norm(repo);
    let mut out: Vec<GitWorktree> = Vec::new();
    let mut path = String::new();
    let mut head = String::new();
    let mut branch: Option<String> = None;
    let mut detached = false;
    let mut bare = false;
    let mut locked = false;
    let mut prunable = false;

    let mut flush = |path: &mut String,
                     head: &mut String,
                     branch: &mut Option<String>,
                     detached: &mut bool,
                     bare: &mut bool,
                     locked: &mut bool,
                     prunable: &mut bool| {
        if path.is_empty() {
            return;
        }
        let is_main = out.is_empty();
        let short: String = head.chars().take(7).collect();
        let is_current = canonical_or_norm(path) == current;
        out.push(GitWorktree {
            path: native_path(path),
            branch: branch.take(),
            head: short,
            detached: *detached,
            bare: *bare,
            locked: *locked,
            prunable: *prunable,
            main: is_main,
            current: is_current,
        });
        path.clear();
        head.clear();
        *detached = false;
        *bare = false;
        *locked = false;
        *prunable = false;
    };

    for line in text.lines().chain(std::iter::once("")) {
        if line.trim().is_empty() {
            flush(
                &mut path,
                &mut head,
                &mut branch,
                &mut detached,
                &mut bare,
                &mut locked,
                &mut prunable,
            );
            continue;
        }
        if let Some(rest) = line.strip_prefix("worktree ") {
            path = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("HEAD ") {
            head = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("branch ") {
            let ref_name = rest.trim();
            branch = Some(ref_name.strip_prefix("refs/heads/").unwrap_or(ref_name).to_string());
        } else if line == "detached" {
            detached = true;
        } else if line == "bare" {
            bare = true;
        } else if line == "locked" || line.starts_with("locked ") {
            locked = true;
        } else if line == "prunable" || line.starts_with("prunable ") {
            prunable = true;
        }
    }
    out
}

/// List every worktree registered for the repository containing `repo`.
#[tauri::command]
pub async fn git_worktrees(repo: String) -> Result<Vec<GitWorktree>, AppError> {
    let out = git_ok(&repo, &["worktree", "list", "--porcelain"], "读取工作树")?;
    Ok(parse_worktrees(&out.stdout, &repo))
}

fn worktree_error(code: &str, message: impl Into<String>, detail: Option<String>) -> AppError {
    AppError {
        code: code.to_string(),
        message: message.into(),
        detail: detail.map(|d| truncate_detail(&d)),
    }
}

fn find_listed_worktree<'a>(list: &'a [GitWorktree], path: &str) -> Option<&'a GitWorktree> {
    let target = canonical_or_norm(path);
    list.iter().find(|w| canonical_or_norm(&w.path) == target)
}

/// Remove a linked worktree that is registered for the repository containing
/// `repo`. Refuses to touch the main worktree, worktrees outside the current
/// repository's list, locked worktrees, and dirty worktrees unless `force` is
/// set. A dirty worktree without `force` returns the `git.worktree_dirty` error
/// code so the frontend can offer an explicit force-removal confirmation.
#[tauri::command]
pub async fn git_worktree_remove(
    repo: String,
    path: String,
    force: Option<bool>,
) -> Result<String, AppError> {
    let force = force.unwrap_or(false);
    let trimmed_path = path.trim();
    if trimmed_path.is_empty() {
        return Err(worktree_error(
            "git.worktree_not_allowed",
            "只能移除当前仓库工作树列表中的链接工作树",
            None,
        ));
    }

    let list_out = git_ok(&repo, &["worktree", "list", "--porcelain"], "读取工作树")?;
    let existing = parse_worktrees(&list_out.stdout, &repo);
    let cwd = existing
        .first()
        .map(|w| w.path.clone())
        .unwrap_or_else(|| repo.clone());
    let Some(wt) = find_listed_worktree(&existing, trimmed_path) else {
        return Err(worktree_error(
            "git.worktree_not_allowed",
            "只能移除当前仓库工作树列表中的链接工作树",
            None,
        ));
    };
    let target = wt.path.clone();
    let name = Path::new(&target)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| target.clone());

    if wt.main {
        return Err(worktree_error(
            "git.worktree_main",
            "不能移除主工作树",
            Some("请在主工作树或其他工作树中操作链接工作树".to_string()),
        ));
    }
    if wt.bare {
        return Err(worktree_error(
            "git.worktree_not_allowed",
            "不能移除裸仓库工作树",
            None,
        ));
    }
    if wt.locked {
        return Err(worktree_error(
            "git.worktree_locked",
            format!("工作树「{}」已锁定，无法移除", name),
            Some("请先运行 git worktree unlock 解锁".to_string()),
        ));
    }
    let target_exists = Path::new(&target).is_dir();
    if wt.prunable || !target_exists {
        return Err(worktree_error(
            "git.worktree_missing",
            format!("工作树「{}」的目录已不存在", name),
            Some("可以清理失效的工作树记录".to_string()),
        ));
    }

    if !force && worktree_dirty(&target)? {
        return Err(worktree_error(
            "git.worktree_dirty",
            format!("工作树「{}」有未提交的改动", name),
            Some("强制移除会永久丢失这些未提交的改动".to_string()),
        ));
    }

    let mut args: Vec<&str> = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push("--");
    args.push(&target);
    // Always run from the main worktree so removing a linked worktree does not
    // depend on the directory being deleted.
    let out = run_git(&cwd, &args)?;
    if !out.ok {
        let detail = combined_output(&out);
        if !force
            && (detail.contains("use --force")
                || detail.contains("modified or untracked")
                || detail.contains("contains untracked"))
        {
            return Err(worktree_error(
                "git.worktree_dirty",
                format!("工作树「{}」有未提交的改动", name),
                Some(format!(
                    "强制移除会永久丢失这些未提交的改动：{}",
                    detail
                )),
            ));
        }
        return Err(git_error("移除工作树", &detail));
    }
    // `worktree remove` deregisters the entry itself; a best-effort prune clears
    // any stale administrative files left behind by earlier manual deletions.
    let _ = run_git(&cwd, &["worktree", "prune"]);
    Ok(format!("已移除工作树 {}", name))
}

/// Prune stale worktree administrative entries (e.g. directories deleted
/// outside git) and return the refreshed worktree list.
#[tauri::command]
pub async fn git_worktree_prune(repo: String) -> Result<Vec<GitWorktree>, AppError> {
    let list_out = git_ok(&repo, &["worktree", "list", "--porcelain"], "读取工作树")?;
    let existing = parse_worktrees(&list_out.stdout, &repo);
    let cwd = existing
        .first()
        .map(|w| w.path.clone())
        .unwrap_or_else(|| repo.clone());
    git_ok(&cwd, &["worktree", "prune"], "清理失效工作树")?;
    let list_out = git_ok(&cwd, &["worktree", "list", "--porcelain"], "读取工作树")?;
    Ok(parse_worktrees(&list_out.stdout, &repo))
}

fn validate_worktree_name(name: &str) -> Result<String, AppError> {
    let name = validate_branch_name(name)?;
    if name.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.contains("..")
        || name.contains("//")
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name == "."
    {
        return Err(GitError::new("工作树名称包含无效字符"));
    }
    Ok(name)
}

/// Create a linked worktree for `repo`. If a local branch named `name` already
/// exists it is checked out in the new worktree; otherwise a new branch `name` is
/// created from `base` (defaults to HEAD).
#[tauri::command]
pub async fn git_worktree_add(
    app: tauri::AppHandle,
    repo: String,
    name: String,
    base: Option<String>,
) -> Result<String, AppError> {
    use tauri::Manager;
    let name = validate_worktree_name(&name)?;
    let base = base.unwrap_or_default().trim().to_string();
    if base.starts_with('-') {
        return Err(GitError::new("基准分支无效"));
    }

    let list_out = git_ok(&repo, &["worktree", "list", "--porcelain"], "读取工作树")?;
    let existing = parse_worktrees(&list_out.stdout, &repo);
    let main_path = existing
        .first()
        .map(|w| w.path.clone())
        .unwrap_or_else(|| repo.clone());
    let repo_name = Path::new(&main_path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "repo".to_string());

    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::new("git.worktree", format!("无法确定工作树目录：{}", e)))?;
    let folder = name.replace(['/', '\\'], "-");
    let target = app_dir.join("worktrees").join(&repo_name).join(&folder);
    if target.exists() {
        let msg = format!("工作树目录已存在：{}", target.display());
        return Err(GitError::new(&msg));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError {
            code: "git.worktree".to_string(),
            message: "无法创建工作树目录".to_string(),
            detail: Some(e.to_string()),
        })?;
    }
    let target_str = target.to_string_lossy().into_owned();

    let local_exists = local_branch_exists(&repo, &name);
    if local_exists {
        git_ok(&repo, &["worktree", "add", &target_str, &name], "新建工作树")?;
    } else {
        let base_ref = if base.is_empty() { "HEAD" } else { base.as_str() };
        git_ok(
            &repo,
            &["worktree", "add", "-b", &name, &target_str, base_ref],
            "新建工作树",
        )?;
    }
    Ok(native_path(&target_str))
}

fn do_switch(repo: &str, name: &str) -> Result<String, AppError> {
    let first = run_git(repo, &["switch", name])?;
    if first.ok {
        return Ok(name.to_string());
    }
    if remote_branch_exists(repo, name) {
        let local_name = name.split_once('/').map(|(_, rest)| rest).unwrap_or(name);
        if local_branch_exists(repo, local_name) {
            git_ok(repo, &["switch", local_name], "切换分支")?;
            return Ok(local_name.to_string());
        }
        git_ok(
            repo,
            &["switch", "-c", local_name, "--track", name],
            "切换远程分支",
        )?;
        return Ok(local_name.to_string());
    }
    let detail = if first.stderr.trim().is_empty() {
        &first.stdout
    } else {
        &first.stderr
    };
    Err(git_error("切换分支", detail))
}

#[tauri::command]
pub async fn git_checkout(repo: String, name: String, dirty_mode: Option<String>) -> Result<String, AppError> {
    let mode = dirty_mode.unwrap_or_default();
    let mut stashed = false;
    if mode == "stash" && worktree_dirty(&repo)? {
        git_ok(
            &repo,
            &["stash", "push", "-u", "-m", "pantala: 切换分支前自动暂存"],
            "暂存工作区更改",
        )?;
        stashed = true;
    }
    match do_switch(&repo, &name) {
        Ok(branch) => Ok(format!("已切换到分支 {}", branch)),
        Err(err) => {
            if stashed {
                let _ = run_git(&repo, &["stash", "pop"]);
            }
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn git_create_branch(repo: String, name: String) -> Result<String, AppError> {
    let name = validate_branch_name(&name)?;
    git_ok(&repo, &["switch", "-c", &name], "新建分支")?;
    Ok(format!("已创建并切换到分支 {}", name))
}

#[tauri::command]
pub async fn git_rename_branch(repo: String, old_name: String, new_name: String) -> Result<String, AppError> {
    let new_name = validate_branch_name(&new_name)?;
    git_ok(&repo, &["branch", "-m", &old_name, &new_name], "重命名分支")?;
    Ok(format!("已重命名为 {}", new_name))
}

#[tauri::command]
pub async fn git_delete_branch(repo: String, name: String, force: bool) -> Result<String, AppError> {
    let flag = if force { "-D" } else { "-d" };
    git_ok(&repo, &["branch", flag, &name], "删除分支")?;
    Ok(format!("已删除分支 {}", name))
}

/// Apply (or reverse-apply) a unified diff patch — typically a single hunk — to the
/// index (`cached`) or to the working tree. Used by hunk-level staging/discarding.
#[tauri::command]
pub async fn git_apply_patch(
    repo: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), AppError> {
    if patch.trim().is_empty() {
        return Err(AppError {
            code: "git.apply".to_string(),
            message: "补丁内容为空".to_string(),
            detail: None,
        });
    }
    let mut args: Vec<&str> = vec!["apply", "--recount", "--whitespace=nowarn"];
    if cached {
        args.push("--cached");
    }
    if reverse {
        args.push("--reverse");
    }
    args.push("-");
    let out = run_git_with_stdin(&repo, &args, &patch)?;
    if !out.ok {
        let detail = if out.stderr.trim().is_empty() {
            &out.stdout
        } else {
            &out.stderr
        };
        return Err(git_error("应用补丁", detail));
    }
    Ok(())
}

#[tauri::command]
pub async fn git_stage(repo: String, paths: Vec<String>) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut args: Vec<&str> = vec!["add", "--"];
    args.extend(paths.iter().map(String::as_str));
    git_ok(&repo, &args, "暂存")?;
    Ok(())
}

#[tauri::command]
pub async fn git_unstage(repo: String, paths: Vec<String>) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    if has_head(&repo) {
        let mut args: Vec<&str> = vec!["restore", "--staged", "--"];
        args.extend(paths.iter().map(String::as_str));
        git_ok(&repo, &args, "取消暂存")?;
    } else {
        let mut args: Vec<&str> = vec!["rm", "--cached", "-q", "--ignore-unmatch", "--"];
        args.extend(paths.iter().map(String::as_str));
        git_ok(&repo, &args, "取消暂存")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_discard(repo: String, paths: Vec<String>) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    let (_staged, _unstaged, untracked, _conflicted) = status_entries(&repo)?;
    let untracked_set: std::collections::HashSet<&str> = untracked.iter().map(|c| c.path.as_str()).collect();
    let mut tracked: Vec<&str> = Vec::new();
    for p in &paths {
        if untracked_set.contains(p.as_str()) {
            let abs = join_rel(&repo, p);
            trash::delete(&abs).map_err(|e| AppError {
                code: "git.discard".to_string(),
                message: format!("删除未跟踪文件失败：{}", p),
                detail: Some(e.to_string()),
            })?;
        } else {
            tracked.push(p.as_str());
        }
    }
    if !tracked.is_empty() {
        let mut args: Vec<&str> = vec!["restore", "--worktree", "--"];
        args.extend(tracked);
        git_ok(&repo, &args, "丢弃更改")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_ignore_path(repo: String, rel_path: String) -> Result<(), AppError> {
    let rel = rel_path.trim().replace('\\', "/");
    if rel.is_empty() || rel.contains('\n') {
        return Err(GitError::new("无效的忽略路径"));
    }
    let file = Path::new(&repo).join(".gitignore");
    let existing = std::fs::read_to_string(&file).unwrap_or_default();
    if existing.lines().any(|l| l.trim() == rel) {
        return Ok(());
    }
    let mut next = existing;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    next.push_str(&rel);
    next.push('\n');
    std::fs::write(&file, next).map_err(|e| AppError {
        code: "git.ignore".to_string(),
        message: "写入 .gitignore 失败".to_string(),
        detail: Some(e.to_string()),
    })?;
    Ok(())
}

#[tauri::command]
pub async fn git_commit(repo: String, message: String, amend: bool) -> Result<String, AppError> {
    let msg = message.trim();
    if msg.is_empty() && !amend {
        return Err(GitError::new("提交信息不能为空"));
    }
    let mut args: Vec<&str> = vec!["commit"];
    if amend {
        args.push("--amend");
    }
    if !msg.is_empty() {
        args.push("-m");
        args.push(msg);
    } else {
        args.push("--no-edit");
    }
    let out = git_ok(&repo, &args, "提交")?;
    Ok(combined_output(&out))
}

fn parse_numstat_z(text: &str, map: &mut HashMap<String, (u32, u32)>) {
    for entry in text.split('\0') {
        if entry.is_empty() {
            continue;
        }
        let mut parts = entry.splitn(3, '\t');
        let add = parts.next().unwrap_or("");
        let del = parts.next().unwrap_or("");
        let path = parts.next().unwrap_or("");
        if path.is_empty() {
            continue;
        }
        let additions = add.parse::<u32>().ok();
        let deletions = del.parse::<u32>().ok();
        let slot = map.entry(path.to_string()).or_insert((0, 0));
        // Binary files report `-` for both counts; keep a zero entry so the UI
        // can still show a neutral "+0 -0" instead of omitting the stat.
        if let Some(n) = additions {
            slot.0 = slot.0.saturating_add(n);
        }
        if let Some(n) = deletions {
            slot.1 = slot.1.saturating_add(n);
        }
    }
}

fn safe_relative_path(rel: &str) -> bool {
    if rel.trim().is_empty() || rel.contains('\0') {
        return false;
    }
    let p = Path::new(rel);
    if p.is_absolute() {
        return false;
    }
    !rel
        .split(['/', '\\'])
        .any(|part| part.is_empty() || part == ".." || part.ends_with(':'))
}

/// Count lines in an untracked file without loading it fully into memory.
/// Files that look binary (NUL byte in the first chunk) report zero lines.
fn count_file_lines(path: &Path) -> u32 {
    let mut file = match std::fs::File::open(path) {
        Ok(f) if f.metadata().map(|m| m.is_file()).unwrap_or(false) => f,
        _ => return 0,
    };
    let mut buf = [0u8; 64 * 1024];
    let mut lines: u32 = 0;
    let mut last_byte: Option<u8> = None;
    let mut saw_any = false;
    loop {
        let n = match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => return 0,
        };
        saw_any = true;
        let chunk = &buf[..n];
        if chunk.contains(&0) {
            return 0;
        }
        lines = lines.saturating_add(chunk.iter().filter(|&&b| b == b'\n').count() as u32);
        last_byte = Some(chunk[n - 1]);
    }
    if !saw_any {
        return 0;
    }
    if last_byte != Some(b'\n') {
        lines = lines.saturating_add(1);
    }
    lines
}

/// Per-file added/deleted line counts for the current uncommitted changes
/// (working tree compared with HEAD, including staged changes), plus line
/// counts for the supplied untracked paths. Kept separate from `git_status`
/// so the fast libgit2 status path stays free of CLI spawns.
#[tauri::command]
pub async fn git_change_stats(
    repo: String,
    untracked: Vec<String>,
) -> Result<Vec<GitFileStat>, AppError> {
    let mut map: HashMap<String, (u32, u32)> = HashMap::new();
    if has_head(&repo) {
        let out = git_ok(
            &repo,
            &["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "HEAD"],
            "读取行数统计",
        )?;
        parse_numstat_z(&out.stdout, &mut map);
    } else {
        // Unborn branch: compare the index and worktree against the empty tree.
        for args in [
            vec!["diff", "--cached", "--numstat", "-z", "--no-renames", "--no-ext-diff"],
            vec!["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff"],
        ] {
            if let Ok(out) = run_git(&repo, &args) {
                if out.ok {
                    parse_numstat_z(&out.stdout, &mut map);
                }
            }
        }
    }
    for rel in untracked {
        if !safe_relative_path(&rel) {
            continue;
        }
        let additions = count_file_lines(&Path::new(&repo).join(&rel));
        map.entry(rel).or_insert((additions, 0));
    }
    let mut stats: Vec<GitFileStat> = map
        .into_iter()
        .map(|(path, (additions, deletions))| GitFileStat {
            path,
            additions,
            deletions,
        })
        .collect();
    stats.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(stats)
}

#[tauri::command]
pub async fn git_commit_files(repo: String, hash: String) -> Result<Vec<GitChange>, AppError> {
    let out = git_ok(
        &repo,
        &[
            "diff-tree",
            "--root",
            "--no-commit-id",
            "--name-status",
            "-r",
            "-z",
            "--no-renames",
            &hash,
        ],
        "读取提交文件",
    )?;
    let mut tokens = out.stdout.split('\0');
    let mut files = Vec::new();
    loop {
        let status = match tokens.next() {
            Some(s) if !s.is_empty() => s,
            Some(_) => continue,
            None => break,
        };
        let path = match tokens.next() {
            Some(p) if !p.is_empty() => p.to_string(),
            _ => break,
        };
        files.push(GitChange {
            path,
            status: status.chars().next().unwrap_or('M').to_string(),
        });
    }
    Ok(files)
}

#[tauri::command]
pub async fn git_log(repo: String, limit: Option<u32>) -> Result<Vec<GitCommit>, AppError> {
    let n = limit.unwrap_or(60).clamp(1, 500);
    let format = "%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%D%x1f%s%x1e";
    let out = run_git(
        &repo,
        &[
            "log",
            &format!("-n{}", n),
            "--date=iso-strict",
            &format!("--format={}", format),
        ],
    )?;
    if !out.ok {
        let lower = out.stderr.to_lowercase();
        if lower.contains("does not have any commits")
            || lower.contains("bad default revision")
            || lower.contains("unknown revision")
            || lower.contains("ambiguous argument")
        {
            return Ok(Vec::new());
        }
        return Err(git_error("读取历史", &out.stderr));
    }
    let mut commits = Vec::new();
    for record in out.stdout.split('\x1e') {
        let record = record.trim_start_matches(['\n', '\r']);
        if record.is_empty() {
            continue;
        }
        let mut parts = record.splitn(8, '\x1f');
        let hash = parts.next().unwrap_or("").trim().to_string();
        if hash.is_empty() {
            continue;
        }
        let short_hash = parts.next().unwrap_or("").trim().to_string();
        let author = parts.next().unwrap_or("").trim().to_string();
        let email = parts.next().unwrap_or("").trim().to_string();
        let date = parts.next().unwrap_or("").trim().to_string();
        let parents = parts
            .next()
            .unwrap_or("")
            .split_whitespace()
            .map(str::to_string)
            .collect();
        let refs = parts
            .next()
            .unwrap_or("")
            .split(',')
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect();
        let subject = parts.next().unwrap_or("").trim().to_string();
        commits.push(GitCommit {
            hash,
            short_hash,
            author,
            email,
            date,
            parents,
            refs,
            subject,
        });
    }
    Ok(commits)
}

fn synthetic_untracked_patch(rel: &str, content: &str) -> String {
    if content.is_empty() {
        return format!(
            "diff --git a/{0} b/{0}\nnew file mode 100644\n--- /dev/null\n+++ b/{0}\n",
            rel
        );
    }
    let mut body = String::new();
    let lines: Vec<&str> = content.split('\n').collect();
    let trailing_newline = content.ends_with('\n');
    let count = if trailing_newline { lines.len() - 1 } else { lines.len() };
    for (i, line) in lines.iter().enumerate() {
        if i == lines.len() - 1 && trailing_newline {
            break;
        }
        body.push('+');
        body.push_str(line.strip_suffix('\r').unwrap_or(line));
        body.push('\n');
    }
    if !trailing_newline {
        body.push_str("\\ No newline at end of file\n");
    }
    format!(
        "diff --git a/{0} b/{0}\nnew file mode 100644\n--- /dev/null\n+++ b/{0}\n@@ -0,0 +1,{1} @@\n{2}",
        rel, count, body
    )
}

fn read_worktree_text(repo: &str, rel: &str) -> String {
    let abs = join_rel(repo, rel);
    std::fs::read(abs)
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

fn git_show_blob(repo: &str, spec: &str) -> Option<String> {
    let out = run_git(repo, &["show", spec]).ok()?;
    if out.ok {
        Some(out.stdout)
    } else {
        None
    }
}

fn normalized_rev(rev: &str) -> Result<String, AppError> {
    let rev = rev.trim();
    if rev.is_empty() || rev.starts_with('-') || rev.contains(char::is_whitespace) {
        return Err(GitError::new("无效的提交标识"));
    }
    Ok(rev.to_string())
}

#[tauri::command]
pub async fn git_diff(repo: String, path: String, mode: String, rev: Option<String>) -> Result<String, AppError> {
    match mode.as_str() {
        "staged" => {
            let out = git_ok(
                &repo,
                &["diff", "--cached", "--no-color", "--no-ext-diff", "--no-renames", "--", &path],
                "读取差异",
            )?;
            Ok(out.stdout)
        }
        "unstaged" => {
            let out = git_ok(
                &repo,
                &["diff", "--no-color", "--no-ext-diff", "--no-renames", "--", &path],
                "读取差异",
            )?;
            Ok(out.stdout)
        }
        "untracked" | "conflict" => Ok(synthetic_untracked_patch(&path, &read_worktree_text(&repo, &path))),
        "commit" => {
            let rev = normalized_rev(rev.as_deref().unwrap_or(""))?;
            let out = git_ok(
                &repo,
                &[
                    "show",
                    "--format=",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-renames",
                    &rev,
                    "--",
                    &path,
                ],
                "读取提交差异",
            )?;
            Ok(out.stdout)
        }
        _ => Err(GitError::new("未知的差异模式")),
    }
}

#[tauri::command]
pub async fn git_file_pair(
    repo: String,
    path: String,
    mode: String,
    rev: Option<String>,
) -> Result<GitFilePair, AppError> {
    match mode.as_str() {
        "staged" => Ok(GitFilePair {
            old: git_show_blob(&repo, &format!("HEAD:{}", path)).unwrap_or_default(),
            new: git_show_blob(&repo, &format!(":{}", path)).unwrap_or_default(),
            old_label: "HEAD".to_string(),
            new_label: "暂存区".to_string(),
        }),
        "unstaged" => Ok(GitFilePair {
            old: git_show_blob(&repo, &format!(":{}", path)).unwrap_or_default(),
            new: read_worktree_text(&repo, &path),
            old_label: "暂存区".to_string(),
            new_label: "工作区".to_string(),
        }),
        "untracked" => Ok(GitFilePair {
            old: String::new(),
            new: read_worktree_text(&repo, &path),
            old_label: "/dev/null".to_string(),
            new_label: "工作区".to_string(),
        }),
        "conflict" => Ok(GitFilePair {
            old: String::new(),
            new: read_worktree_text(&repo, &path),
            old_label: "冲突".to_string(),
            new_label: "工作区（含冲突标记）".to_string(),
        }),
        "commit" => {
            let rev = normalized_rev(rev.as_deref().unwrap_or(""))?;
            let has_parent = run_git(&repo, &["rev-parse", "--verify", "-q", &format!("{}^", rev)])
                .map(|o| o.ok)
                .unwrap_or(false);
            let old = if has_parent {
                git_show_blob(&repo, &format!("{}^:{}", rev, path)).unwrap_or_default()
            } else {
                String::new()
            };
            let new = git_show_blob(&repo, &format!("{}:{}", rev, path)).unwrap_or_default();
            Ok(GitFilePair {
                old,
                new,
                old_label: if has_parent {
                    format!("{}^", rev.chars().take(7).collect::<String>())
                } else {
                    "/dev/null".to_string()
                },
                new_label: rev.chars().take(7).collect::<String>(),
            })
        }
        _ => Err(GitError::new("未知的差异模式")),
    }
}

#[tauri::command]
pub async fn git_fetch(repo: String) -> Result<String, AppError> {
    let out = git_ok(&repo, &["fetch", "--all", "--prune"], "获取远程")?;
    let text = combined_output(&out);
    if text.is_empty() {
        Ok("已获取远程更新".to_string())
    } else {
        Ok(text)
    }
}

#[tauri::command]
pub async fn git_pull(repo: String) -> Result<String, AppError> {
    let out = git_ok(&repo, &["pull", "--no-rebase", "--no-edit"], "拉取")?;
    let text = combined_output(&out);
    if text.is_empty() {
        Ok("已拉取最新提交".to_string())
    } else {
        Ok(text)
    }
}

#[tauri::command]
pub async fn git_push(repo: String) -> Result<String, AppError> {
    let up = run_git(&repo, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?;
    let out = if up.ok && !up.stdout.trim().is_empty() {
        git_ok(&repo, &["push"], "推送")?
    } else {
        let remotes = run_git(&repo, &["remote"])?;
        if !remotes.ok {
            return Err(git_error("推送", &remotes.stderr));
        }
        let names: Vec<String> = remotes
            .stdout
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        let remote = names
            .iter()
            .find(|n| n.as_str() == "origin")
            .or_else(|| names.first())
            .cloned()
            .ok_or_else(|| GitError::new("没有配置远程仓库，无法推送"))?;
        let branch = run_git(&repo, &["symbolic-ref", "--short", "-q", "HEAD"])?;
        if !branch.ok || branch.stdout.trim().is_empty() {
            return Err(GitError::new("分离头指针状态无法推送，请先切换到分支"));
        }
        let branch = branch.stdout.trim();
        git_ok(&repo, &["push", "-u", &remote, branch], "推送")?
    };
    let text = combined_output(&out);
    if text.is_empty() {
        Ok("已推送到远程".to_string())
    } else {
        Ok(text)
    }
}
