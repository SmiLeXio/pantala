//! Git integration. All commands run through the system `git` CLI via `cmd.rs`
//! so credential helpers, hooks, ignores and worktrees match the command line.
//! `read.rs` implements read-only commands, `write.rs` local/remote mutations
//! through the per-repo queue, and `conflict.rs` conflict resolution.

mod cmd;
mod conflict;
mod error;
mod extras;
mod outlog;
mod queue;
mod read;
mod types;
mod write;

use std::path::Path;

use self::cmd::{combined_output, run_ok as cmd_run_ok, GitOutput};
use self::read::{
    detect_operation, has_head, head_commit_id, local_branch_exists, remote_branch_exists,
    status_entries, worktree_dirty,
};
pub use self::error::GitError;
pub use self::types::*;

pub fn truncate_detail(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() > 4000 {
        let cut: String = trimmed.chars().take(4000).collect();
        format!("{}…", cut)
    } else {
        trimmed.to_string()
    }
}


fn native_path(p: &str) -> String {
    if cfg!(windows) {
        p.replace('/', "\\")
    } else {
        p.to_string()
    }
}


fn join_rel(repo: &str, rel: &str) -> String {
    let p = Path::new(repo).join(rel);
    p.to_string_lossy().into_owned()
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


pub fn init_git_state(app: tauri::AppHandle) -> std::sync::Arc<queue::GitState> {
    let state = queue::GitState::new(app);
    queue::init(state.clone());
    state
}


#[tauri::command]
pub async fn git_output_list() -> Result<Vec<GitOutputEntry>, GitError> {
    Ok(queue::state()
        .map(|state| state.output_list())
        .unwrap_or_default())
}


#[tauri::command]
pub async fn git_output_clear() -> Result<(), GitError> {
    if let Some(state) = queue::state() {
        state.output_clear();
    }
    Ok(())
}


#[tauri::command]
pub async fn git_find_repo(path: String) -> Option<String> {
    read::git_find_repo(path).await
}


#[tauri::command]
pub async fn git_status(repo: String) -> Result<GitRepoStatus, GitError> {
    read::git_status(repo).await
}


#[tauri::command]
pub async fn git_branches(repo: String) -> Result<Vec<GitBranch>, GitError> {
    read::git_branches(repo).await
}


#[tauri::command]
pub async fn git_worktrees(repo: String) -> Result<Vec<GitWorktree>, GitError> {
    read::git_worktrees(repo).await
}


#[tauri::command]
pub async fn git_change_stats(
    repo: String,
    untracked: Vec<String>,
) -> Result<Vec<GitFileStat>, GitError> {
    read::git_change_stats(repo, untracked).await
}


#[tauri::command]
pub async fn git_commit_files(repo: String, hash: String) -> Result<Vec<GitChange>, GitError> {
    read::git_commit_files(repo, hash).await
}


#[tauri::command]
pub async fn git_log(repo: String, limit: Option<u32>) -> Result<Vec<GitCommit>, GitError> {
    read::git_log(repo, limit).await
}


#[tauri::command]
pub async fn git_diff(
    repo: String,
    path: String,
    mode: String,
    rev: Option<String>,
) -> Result<String, GitError> {
    read::git_diff(repo, path, mode, rev).await
}


#[tauri::command]
pub async fn git_file_pair(
    repo: String,
    path: String,
    mode: String,
    rev: Option<String>,
) -> Result<GitFilePair, GitError> {
    read::git_file_pair(repo, path, mode, rev).await
}


#[tauri::command]
pub async fn git_abort_operation(repo: String) -> Result<String, GitError> {
    write::git_abort_operation(repo).await
}

#[tauri::command]
pub async fn git_conflict_files(repo: String) -> Result<Vec<GitConflictFile>, GitError> {
    conflict::git_conflict_files(repo).await
}

#[tauri::command]
pub async fn git_resolve_conflict(
    repo: String,
    path: String,
    mode: String,
) -> Result<String, GitError> {
    conflict::git_resolve_conflict(repo, path, mode).await
}

#[tauri::command]
pub async fn git_operation_status(repo: String) -> Result<GitOperationStatus, GitError> {
    conflict::git_operation_status(repo).await
}

#[tauri::command]
pub async fn git_operation_action(
    repo: String,
    action: String,
) -> Result<GitOperationResult, GitError> {
    conflict::git_operation_action(repo, action).await
}

#[tauri::command]
pub async fn git_merge(repo: String, branch: String) -> Result<GitMergeResult, GitError> {
    write::git_merge(repo, branch).await
}

#[tauri::command]
pub async fn git_worktree_remove(
    repo: String,
    path: String,
    force: Option<bool>,
) -> Result<String, GitError> {
    write::git_worktree_remove(repo, path, force).await
}

#[tauri::command]
pub async fn git_worktree_prune(repo: String) -> Result<Vec<GitWorktree>, GitError> {
    write::git_worktree_prune(repo).await
}

#[tauri::command]
pub async fn git_worktree_add(
    app: tauri::AppHandle,
    repo: String,
    name: String,
    base: Option<String>,
) -> Result<String, GitError> {
    write::git_worktree_add(app, repo, name, base).await
}

#[tauri::command]
pub async fn git_checkout(repo: String, name: String, dirty_mode: Option<String>) -> Result<String, GitError> {
    write::git_checkout(repo, name, dirty_mode).await
}

#[tauri::command]
pub async fn git_create_branch(repo: String, name: String) -> Result<String, GitError> {
    write::git_create_branch(repo, name).await
}

#[tauri::command]
pub async fn git_rename_branch(repo: String, old_name: String, new_name: String) -> Result<String, GitError> {
    write::git_rename_branch(repo, old_name, new_name).await
}

#[tauri::command]
pub async fn git_delete_branch(repo: String, name: String, force: bool) -> Result<String, GitError> {
    write::git_delete_branch(repo, name, force).await
}

#[tauri::command]
pub async fn git_apply_patch(
    repo: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), GitError> {
    write::git_apply_patch(repo, patch, cached, reverse).await
}

#[tauri::command]
pub async fn git_stage(repo: String, paths: Vec<String>) -> Result<(), GitError> {
    write::git_stage(repo, paths).await
}

#[tauri::command]
pub async fn git_unstage(repo: String, paths: Vec<String>) -> Result<(), GitError> {
    write::git_unstage(repo, paths).await
}

#[tauri::command]
pub async fn git_discard(repo: String, paths: Vec<String>) -> Result<(), GitError> {
    write::git_discard(repo, paths).await
}

#[tauri::command]
pub async fn git_ignore_path(repo: String, rel_path: String) -> Result<(), GitError> {
    write::git_ignore_path(repo, rel_path).await
}

#[tauri::command]
pub async fn git_commit(repo: String, message: String, amend: bool) -> Result<String, GitError> {
    write::git_commit(repo, message, amend).await
}

#[tauri::command]
pub async fn git_fetch(repo: String) -> Result<String, GitError> {
    write::git_fetch(repo).await
}

#[tauri::command]
pub async fn git_pull(repo: String, strategy: Option<String>) -> Result<GitPullResult, GitError> {
    write::git_pull(repo, strategy).await
}

#[tauri::command]
pub async fn git_push(repo: String) -> Result<String, GitError> {
    write::git_push(repo).await
}

#[tauri::command]
pub async fn git_stash_push(
    repo: String,
    message: Option<String>,
    include_untracked: Option<bool>,
) -> Result<String, GitError> {
    extras::git_stash_push(repo, message, include_untracked).await
}

#[tauri::command]
pub async fn git_stash_list(repo: String) -> Result<Vec<GitStashEntry>, GitError> {
    extras::git_stash_list(repo).await
}

#[tauri::command]
pub async fn git_stash_files(repo: String, index: u32) -> Result<Vec<GitChange>, GitError> {
    extras::git_stash_files(repo, index).await
}

#[tauri::command]
pub async fn git_stash_apply(
    repo: String,
    index: u32,
    pop: bool,
) -> Result<GitStashApplyResult, GitError> {
    extras::git_stash_apply(repo, index, pop).await
}

#[tauri::command]
pub async fn git_stash_drop(repo: String, index: u32) -> Result<String, GitError> {
    extras::git_stash_drop(repo, index).await
}

#[tauri::command]
pub async fn git_tags(repo: String) -> Result<Vec<GitTag>, GitError> {
    extras::git_tags(repo).await
}

#[tauri::command]
pub async fn git_tag_create(
    repo: String,
    name: String,
    message: Option<String>,
    target: Option<String>,
) -> Result<String, GitError> {
    extras::git_tag_create(repo, name, message, target).await
}

#[tauri::command]
pub async fn git_tag_delete(repo: String, name: String) -> Result<String, GitError> {
    extras::git_tag_delete(repo, name).await
}

#[tauri::command]
pub async fn git_reflog(repo: String, limit: Option<u32>) -> Result<Vec<GitReflogEntry>, GitError> {
    extras::git_reflog(repo, limit).await
}

#[tauri::command]
pub async fn git_reflog_reset(
    repo: String,
    hash: String,
    mode: String,
) -> Result<String, GitError> {
    extras::git_reflog_reset(repo, hash, mode).await
}

/// Return the initialized Git state, or a clear error if Tauri setup has not run.
pub(super) fn require_state() -> Result<std::sync::Arc<queue::GitState>, GitError> {
    queue::state().ok_or_else(|| GitError::new("git.failed", "Git 服务尚未初始化"))
}
