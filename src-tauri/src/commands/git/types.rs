//! Serializable data models shared by the Git backend and its Tauri commands.

use serde::{Deserialize, Serialize};

use super::error::GitError;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    /// Path relative to the repository top-level, using forward slashes (git style).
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
    pub path: String,
    pub branch: Option<String>,
    pub head: String,
    pub detached: bool,
    pub bare: bool,
    pub locked: bool,
    pub prunable: bool,
    pub main: bool,
    pub current: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitMergeResult {
    pub status: String,
    pub message: String,
    pub branch: String,
    pub fast_forward: bool,
    pub up_to_date: bool,
    pub operation: Option<String>,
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

/// Result of a pull attempt. `diverged` asks the frontend to present the
/// rebase / merge choice before changing local history.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitPullResult {
    /// `up_to_date` | `fast_forward` | `merged` | `rebased` | `diverged` | `conflict`.
    pub status: String,
    pub message: String,
    pub ahead: i64,
    pub behind: i64,
    pub operation: Option<String>,
    pub conflicted: Vec<String>,
    pub detail: Option<String>,
    /// Preferred strategy resolved from git config when `auto` was requested.
    pub preferred: Option<String>,
}

/// One entry of the in-memory Git command output ring log.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOutputEntry {
    pub id: u64,
    /// Unix epoch milliseconds.
    pub time: u64,
    pub repo: String,
    pub command: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitProgress {
    /// Canonical stage key (e.g. `Receiving objects`).
    pub stage: String,
    pub percent: Option<u8>,
    pub detail: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOperationEvent {
    pub id: String,
    pub repo: String,
    pub op: String,
    pub phase: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<GitProgress>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queued: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GitError>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitConflictFile {
    pub path: String,
    pub has_base: bool,
    pub has_ours: bool,
    pub has_theirs: bool,
    pub binary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOperationStatus {
    /// `merge` | `rebase` | `cherry-pick` | `none`.
    pub operation: Option<String>,
    pub conflicted: Vec<String>,
    /// True while rebase is paused on a conflict; merge/cherry-pick are on hold too.
    pub can_continue: bool,
    pub can_skip: bool,
    pub can_abort: bool,
}

/// Result of continuing / skipping / aborting an in-progress merge, rebase or
/// cherry-pick. `conflict` means the operation paused again on the next commit.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOperationResult {
    /// `done` | `conflict`.
    pub status: String,
    pub message: String,
    pub operation: Option<String>,
    pub conflicted: Vec<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRunOptions {
    #[serde(default)]
    pub read_only: bool,
}

/// One entry from `git stash list`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStashEntry {
    /// Reflog-style selector, e.g. `stash@{0}`.
    pub selector: String,
    pub index: u32,
    pub hash: String,
    pub short_hash: String,
    /// Full `%gs` subject, e.g. `WIP on main: ...` or `On main: message`.
    pub message: String,
    pub date: String,
}

/// Result of applying or popping a stash. A conflict leaves the stash in place
/// and reports the unmerged paths so the UI can direct the user to resolve them.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStashApplyResult {
    /// `applied` | `conflict`.
    pub status: String,
    pub message: String,
    pub operation: Option<String>,
    pub conflicted: Vec<String>,
    pub detail: Option<String>,
}

/// One tag from `git for-each-ref refs/tags`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitTag {
    pub name: String,
    /// Target commit full hash (annotated tags are peeled).
    pub hash: String,
    pub short_hash: String,
    pub annotated: bool,
    /// Tag message for annotated tags, target commit subject for lightweight tags.
    pub message: String,
    pub creator: String,
    pub date: String,
}

/// One HEAD reflog entry.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitReflogEntry {
    pub hash: String,
    pub short_hash: String,
    /// Selector such as `HEAD@{0}`.
    pub selector: String,
    /// Reflog subject such as `commit: ...` or `checkout: moving from ...`.
    pub subject: String,
    pub date: String,
}
