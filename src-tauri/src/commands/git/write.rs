//! Write Git commands. Every operation runs in the per-repository serial queue
//! (`queue::run_write`) and streams stderr progress through `ctx.run_ok`.

use std::path::Path;

use super::cmd::{self, combined_output, GitOutput};
use super::queue::{self, WriteContext};
use super::read::{
    detect_operation, has_head, head_commit_id, local_branch_exists, remote_branch_exists,
    status_entries, worktree_dirty,
};
use super::{
    canonical_or_norm, join_rel, native_path, parse_worktrees, truncate_detail, GitError,
};
use super::types::*;

pub(super) fn git_error(action: &str, detail: &str) -> GitError {
    GitError::classify(action, detail)
}


pub(super) fn validate_branch_name(name: &str) -> Result<String, GitError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(GitError::invalid("分支名称不能为空"));
    }
    if trimmed.starts_with('-') || trimmed.contains(char::is_whitespace) {
        return Err(GitError::invalid("分支名称无效"));
    }
    Ok(trimmed.to_string())
}


pub(super) fn worktree_error(code: &str, message: impl Into<String>, detail: Option<String>) -> GitError {
    let err = GitError::new(code, message);
    match detail {
        Some(detail) => err.with_detail(detail),
        None => err,
    }
}


pub(super) fn find_listed_worktree<'a>(list: &'a [GitWorktree], path: &str) -> Option<&'a GitWorktree> {
    let target = canonical_or_norm(path);
    list.iter().find(|w| canonical_or_norm(&w.path) == target)
}


pub(super) fn validate_worktree_name(name: &str) -> Result<String, GitError> {
    let name = validate_branch_name(name)?;
    if name.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.contains("..")
        || name.contains("//")
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name == "."
    {
        return Err(GitError::invalid("工作树名称包含无效字符"));
    }
    Ok(name)
}


pub(super) fn do_switch(ctx: &WriteContext, name: &str) -> Result<String, GitError> {
    let repo = ctx.repo.as_str();
    let first = ctx.run(&["switch", name])?;
    if first.ok {
        return Ok(name.to_string());
    }
    if remote_branch_exists(repo, name) {
        let local_name = name.split_once('/').map(|(_, rest)| rest).unwrap_or(name);
        if local_branch_exists(repo, local_name) {
            ctx.run_ok(&["switch", local_name], "切换分支")?;
            return Ok(local_name.to_string());
        }
        ctx.run_ok(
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


pub(super) async fn git_abort_operation(repo: String) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "abort", |ctx| {
        let op = detect_operation(&repo).ok_or_else(|| {
            GitError::new("git.noop", "当前没有进行中的合并或变基操作")
        })?;
        let (action, label, msg) = match op.as_str() {
            "merge" => ("放弃合并", "merge", "已放弃合并"),
            "rebase" => ("放弃变基", "rebase", "已放弃变基"),
            _ => ("放弃拣选", "cherry-pick", "已放弃拣选"),
        };
        ctx.run_ok(&[label, "--abort"], action)?;
        Ok(msg.to_string())
    }).await
}


pub(super) async fn git_merge(repo: String, branch: String) -> Result<GitMergeResult, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "merge", |ctx| {
        let branch = validate_branch_name(&branch)?;
        if branch == "HEAD" {
            return Err(GitError::invalid("只能合并本地分支"));
        }
        if !local_branch_exists(&repo, &branch) {
            let msg = format!("只能合并本地分支：未找到本地分支「{}」", branch);
            return Err(GitError::invalid(&msg));
        }
        let current = ctx.run(&["symbolic-ref", "--short", "-q", "HEAD"])?;
        if !current.ok || current.stdout.trim().is_empty() {
            return Err(GitError::invalid("当前不在任何分支上，无法合并"));
        }
        let current_branch = current.stdout.trim().to_string();
        if current_branch == branch {
            return Err(GitError::invalid("不能将分支合并到它自身"));
        }
        if let Some(op) = detect_operation(&repo) {
            let label = match op.as_str() {
                "merge" => "合并",
                "rebase" => "变基",
                "cherry-pick" => "拣选",
                _ => "操作",
            };
            return Err(GitError::new(
                "git.operation_in_progress",
                format!("当前有进行中的{}，请先完成或放弃后再合并", label),
            ));
        }
        if worktree_dirty(&repo)? {
            return Err(GitError::new(
                "git.merge_dirty",
                "工作区有未提交的更改，请先提交或暂存后再合并",
            ));
        }

        let before = head_commit_id(&repo);
        let out = ctx.run(&["merge", "--no-edit", &branch])?;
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
            let parent_count = ctx.run(&["rev-list", "--parents", "-n", "1", "HEAD"])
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
                if let Ok(diff) = ctx.run(&["diff", "--name-only", "--diff-filter=U"]) {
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
    }).await
}


pub(super) async fn git_worktree_remove(
    repo: String,
    path: String,
    force: Option<bool>,
) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "worktree-remove", |ctx| {
        let force = force.unwrap_or(false);
        let trimmed_path = path.trim();
        if trimmed_path.is_empty() {
            return Err(worktree_error(
                "git.worktree_not_allowed",
                "只能移除当前仓库工作树列表中的链接工作树",
                None,
            ));
        }

        let list_out = ctx.run_ok(&["worktree", "list", "--porcelain"], "读取工作树")?;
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
        let out = ctx.run_in(&cwd, &args)?;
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
        let _ = ctx.run_in(&cwd, &["worktree", "prune"]);
        Ok(format!("已移除工作树 {}", name))
    }).await
}


pub(super) async fn git_worktree_prune(repo: String) -> Result<Vec<GitWorktree>, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "worktree-prune", |ctx| {
        let list_out = ctx.run_ok(&["worktree", "list", "--porcelain"], "读取工作树")?;
        let existing = parse_worktrees(&list_out.stdout, &repo);
        let cwd = existing
            .first()
            .map(|w| w.path.clone())
            .unwrap_or_else(|| repo.clone());
        ctx.run_ok_in(&cwd, &["worktree", "prune"], "清理失效工作树")?;
        let list_out = ctx.run_ok_in(&cwd, &["worktree", "list", "--porcelain"], "读取工作树")?;
        Ok(parse_worktrees(&list_out.stdout, &repo))
    }).await
}


pub(super) async fn git_worktree_add(
    app: tauri::AppHandle,
    repo: String,
    name: String,
    base: Option<String>,
) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "worktree-add", |ctx| {
        use tauri::Manager;
        let name = validate_worktree_name(&name)?;
        let base = base.unwrap_or_default().trim().to_string();
        if base.starts_with('-') {
            return Err(GitError::invalid("基准分支无效"));
        }

        let list_out = ctx.run_ok(&["worktree", "list", "--porcelain"], "读取工作树")?;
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
            .map_err(|e| GitError::new("git.worktree", format!("无法确定工作树目录：{}", e)))?;
        let folder = name.replace(['/', '\\'], "-");
        let target = app_dir.join("worktrees").join(&repo_name).join(&folder);
        if target.exists() {
            let msg = format!("工作树目录已存在：{}", target.display());
            return Err(GitError::invalid(&msg));
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                GitError::new("git.worktree", "无法创建工作树目录").with_detail(e.to_string())
            })?;
        }
        let target_str = target.to_string_lossy().into_owned();

        let local_exists = local_branch_exists(&repo, &name);
        if local_exists {
            ctx.run_ok(&["worktree", "add", &target_str, &name], "新建工作树")?;
        } else {
            let base_ref = if base.is_empty() { "HEAD" } else { base.as_str() };
            ctx.run_ok(
                &["worktree", "add", "-b", &name, &target_str, base_ref],
                "新建工作树",
            )?;
        }
        Ok(native_path(&target_str))
    }).await
}


pub(super) async fn git_checkout(repo: String, name: String, dirty_mode: Option<String>) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "checkout", |ctx| {
        let mode = dirty_mode.unwrap_or_default();
        let mut stashed = false;
        if mode == "stash" && worktree_dirty(&repo)? {
            ctx.run_ok(
                &["stash", "push", "-u", "-m", "pantala: 切换分支前自动暂存"],
                "暂存工作区更改",
            )?;
            stashed = true;
        }
        match do_switch(ctx, &name) {
            Ok(branch) => Ok(format!("已切换到分支 {}", branch)),
            Err(err) => {
                if stashed {
                    let _ = ctx.run(&["stash", "pop"]);
                }
                Err(err)
            }
        }
    }).await
}


pub(super) async fn git_create_branch(repo: String, name: String) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "branch-create", |ctx| {
        let name = validate_branch_name(&name)?;
        ctx.run_ok(&["switch", "-c", &name], "新建分支")?;
        Ok(format!("已创建并切换到分支 {}", name))
    }).await
}


pub(super) async fn git_rename_branch(repo: String, old_name: String, new_name: String) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "branch-rename", |ctx| {
        let new_name = validate_branch_name(&new_name)?;
        ctx.run_ok(&["branch", "-m", &old_name, &new_name], "重命名分支")?;
        Ok(format!("已重命名为 {}", new_name))
    }).await
}


pub(super) async fn git_delete_branch(repo: String, name: String, force: bool) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "branch-delete", |ctx| {
        let flag = if force { "-D" } else { "-d" };
        ctx.run_ok(&["branch", flag, &name], "删除分支")?;
        Ok(format!("已删除分支 {}", name))
    }).await
}


pub(super) async fn git_apply_patch(
    repo: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "apply", |ctx| {
        if patch.trim().is_empty() {
            return Err(GitError::new("git.apply", "补丁内容为空"));
        }
        let mut args: Vec<&str> = vec!["apply", "--recount", "--whitespace=nowarn"];
        if cached {
            args.push("--cached");
        }
        if reverse {
            args.push("--reverse");
        }
        args.push("-");
        let out = ctx.run_with_stdin(&args, &patch)?;
        if !out.ok {
            let detail = if out.stderr.trim().is_empty() {
                &out.stdout
            } else {
                &out.stderr
            };
            return Err(git_error("应用补丁", detail));
        }
        Ok(())
    }).await
}


pub(super) async fn git_stage(repo: String, paths: Vec<String>) -> Result<(), GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "stage", |ctx| {
        if paths.is_empty() {
            return Ok(());
        }
        let mut args: Vec<&str> = vec!["add", "--"];
        args.extend(paths.iter().map(String::as_str));
        ctx.run_ok(&args, "暂存")?;
        Ok(())
    }).await
}


pub(super) async fn git_unstage(repo: String, paths: Vec<String>) -> Result<(), GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "unstage", |ctx| {
        if paths.is_empty() {
            return Ok(());
        }
        if has_head(&repo) {
            let mut args: Vec<&str> = vec!["restore", "--staged", "--"];
            args.extend(paths.iter().map(String::as_str));
            ctx.run_ok(&args, "取消暂存")?;
        } else {
            let mut args: Vec<&str> = vec!["rm", "--cached", "-q", "--ignore-unmatch", "--"];
            args.extend(paths.iter().map(String::as_str));
            ctx.run_ok(&args, "取消暂存")?;
        }
        Ok(())
    }).await
}


pub(super) async fn git_discard(repo: String, paths: Vec<String>) -> Result<(), GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "discard", |ctx| {
        if paths.is_empty() {
            return Ok(());
        }
        let (_staged, _unstaged, untracked, _conflicted) = status_entries(&repo)?;
        let untracked_set: std::collections::HashSet<&str> = untracked.iter().map(|c| c.path.as_str()).collect();
        let mut tracked: Vec<&str> = Vec::new();
        for p in &paths {
            if untracked_set.contains(p.as_str()) {
                let abs = join_rel(&repo, p);
                trash::delete(&abs).map_err(|e| {
                    GitError::new("git.discard", format!("删除未跟踪文件失败：{}", p))
                        .with_detail(e.to_string())
                })?;
            } else {
                tracked.push(p.as_str());
            }
        }
        if !tracked.is_empty() {
            let mut args: Vec<&str> = vec!["restore", "--worktree", "--"];
            args.extend(tracked);
            ctx.run_ok(&args, "丢弃更改")?;
        }
        Ok(())
    }).await
}


pub(super) async fn git_ignore_path(repo: String, rel_path: String) -> Result<(), GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "ignore", |ctx| {
        let rel = rel_path.trim().replace('\\', "/");
        if rel.is_empty() || rel.contains('\n') {
            return Err(GitError::invalid("无效的忽略路径"));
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
        std::fs::write(&file, next).map_err(|e| {
            GitError::new("git.ignore", "写入 .gitignore 失败").with_detail(e.to_string())
        })?;
        Ok(())
    }).await
}


pub(super) async fn git_commit(repo: String, message: String, amend: bool) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "commit", |ctx| {
        let msg = message.trim();
        if msg.is_empty() && !amend {
            return Err(GitError::invalid("提交信息不能为空"));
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
        let out = ctx.run_ok(&args, "提交")?;
        Ok(combined_output(&out))
    }).await
}


pub(super) async fn git_fetch(repo: String) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "fetch", |ctx| {
        let out = ctx.run_ok(&["fetch", "--all", "--prune"], "获取远程")?;
        let text = combined_output(&out);
        if text.is_empty() {
            Ok("已获取远程更新".to_string())
        } else {
            Ok(text)
        }
    }).await
}


fn ahead_behind(ctx: &WriteContext) -> Result<(i64, i64), GitError> {
    let out = ctx.run_ok(
        &["rev-list", "--left-right", "--count", "HEAD...@{u}"],
        "比较远端提交",
    )?;
    let mut nums = out.stdout.split_whitespace();
    let ahead = nums.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    let behind = nums.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    Ok((ahead, behind))
}

fn resolve_auto_pull_mode(ctx: &WriteContext) -> String {
    if let Ok(out) = ctx.run(&["config", "--bool", "--get", "pull.rebase"]) {
        if out.ok && out.stdout.trim() == "true" {
            return "rebase".to_string();
        }
    }
    if let Ok(out) = ctx.run(&["config", "--get", "pull.ff"]) {
        if out.ok && out.stdout.trim().eq_ignore_ascii_case("only") {
            return "ff-only".to_string();
        }
    }
    "ff-only".to_string()
}

fn conflict_paths(repo: &str) -> Vec<String> {
    let mut conflicted: Vec<String> = match status_entries(repo) {
        Ok((_, _, _, entries)) => entries.into_iter().map(|entry| entry.path).collect(),
        Err(_) => Vec::new(),
    };
    if conflicted.is_empty() {
        if let Ok(diff) = cmd::run(repo, &["diff", "--name-only", "--diff-filter=U"], true) {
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
    conflicted
}

/// Pull with a selectable reconciliation strategy.
///
/// `auto` fetches, reports `up_to_date`, fast-forwards when possible and
/// returns `diverged` (without changing history) so the caller can ask the user
/// to choose rebase or merge. Explicit `ff-only` / `merge` / `rebase` run that
/// strategy directly. Conflicts are returned as a normal `conflict` outcome.
pub(super) async fn git_pull(
    repo: String,
    strategy: Option<String>,
) -> Result<GitPullResult, GitError> {
    let requested = strategy.unwrap_or_else(|| "auto".to_string());
    if !matches!(requested.as_str(), "auto" | "ff-only" | "merge" | "rebase") {
        return Err(GitError::invalid("未知的拉取策略"));
    }
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "pull", |ctx| {
        if let Some(op) = detect_operation(&repo) {
            let label = match op.as_str() {
                "merge" => "合并",
                "rebase" => "变基",
                _ => "拣选",
            };
            return Err(GitError::new(
                "git.operation_in_progress",
                format!("当前有进行中的{}，请先完成或放弃后再拉取", label),
            ));
        }
        let upstream = ctx.run(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?;
        if !upstream.ok || upstream.stdout.trim().is_empty() {
            return Err(GitError::new(
                "git.no_upstream",
                "当前分支没有设置上游远程分支，无法拉取",
            ));
        }
        let upstream_name = upstream.stdout.trim().to_string();
        ctx.run_ok(&["fetch", "--prune"], "获取远程")?;
        let (ahead, behind) = ahead_behind(ctx)?;
        if behind == 0 {
            return Ok(GitPullResult {
                status: "up_to_date".to_string(),
                message: "已是最新，没有需要拉取的提交".to_string(),
                ahead,
                behind,
                operation: None,
                conflicted: Vec::new(),
                detail: None,
                preferred: None,
            });
        }
        let preferred = if requested == "auto" {
            Some(resolve_auto_pull_mode(ctx))
        } else {
            None
        };
        if ahead > 0 && behind > 0 && requested == "auto" {
            return Ok(GitPullResult {
                status: "diverged".to_string(),
                message: format!(
                    "本地与远端已分叉：本地领先 {} 个提交，{} 领先 {} 个提交",
                    ahead, upstream_name, behind
                ),
                ahead,
                behind,
                operation: None,
                conflicted: Vec::new(),
                detail: None,
                preferred,
            });
        }
        let mode = if requested == "auto" {
            preferred.clone().unwrap_or_else(|| "ff-only".to_string())
        } else {
            requested.clone()
        };
        let (status, message, op_name, out) = match mode.as_str() {
            "ff-only" => (
                "fast_forward",
                "已快进更新到最新提交",
                "merge",
                ctx.run(&["merge", "--ff-only", "@{u}"]),
            ),
            "merge" => (
                "merged",
                "已合并远端提交",
                "merge",
                ctx.run(&["merge", "--no-edit", "@{u}"]),
            ),
            _ => (
                "rebased",
                "已变基到最新提交",
                "rebase",
                ctx.run(&["rebase", "@{u}"]),
            ),
        };
        let out = out?;
        if out.ok {
            let detail = combined_output(&out);
            return Ok(GitPullResult {
                status: status.to_string(),
                message: message.to_string(),
                ahead,
                behind,
                operation: None,
                conflicted: Vec::new(),
                detail: if detail.is_empty() { None } else { Some(detail) },
                preferred,
            });
        }
        if detect_operation(&repo).as_deref() == Some(op_name) {
            let conflicted = conflict_paths(&repo);
            let verb = if op_name == "rebase" { "变基" } else { "合并" };
            let message = if conflicted.is_empty() {
                format!("拉取{}时发生冲突，请解决冲突后继续", verb)
            } else {
                format!(
                    "拉取{}时发生冲突（{} 个冲突文件），请解决后继续",
                    verb,
                    conflicted.len()
                )
            };
            let detail = combined_output(&out);
            return Ok(GitPullResult {
                status: "conflict".to_string(),
                message,
                ahead,
                behind,
                operation: Some(op_name.to_string()),
                conflicted,
                detail: if detail.is_empty() { None } else { Some(detail) },
                preferred,
            });
        }
        Err(cmd::classify_failure("拉取", &out))
    })
    .await
}


pub(super) async fn git_push(repo: String) -> Result<String, GitError> {

    let state = super::require_state()?;
    queue::run_write(&state, &repo, "push", |ctx| {
        let up = ctx.run(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?;
        let out = if up.ok && !up.stdout.trim().is_empty() {
            ctx.run_ok(&["push"], "推送")?
        } else {
            let remotes = ctx.run(&["remote"])?;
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
                .ok_or_else(|| GitError::invalid("没有配置远程仓库，无法推送"))?;
            let branch = ctx.run(&["symbolic-ref", "--short", "-q", "HEAD"])?;
            if !branch.ok || branch.stdout.trim().is_empty() {
                return Err(GitError::invalid("分离头指针状态无法推送，请先切换到分支"));
            }
            let branch = branch.stdout.trim();
            ctx.run_ok(&["push", "-u", &remote, branch], "推送")?
        };
        let text = combined_output(&out);
        if text.is_empty() {
            Ok("已推送到远程".to_string())
        } else {
            Ok(text)
        }
    }).await
}
