//! Conflict inspection and resolution.
//!
//! Conflicted paths come from the porcelain v2 `u` entries; stage information
//! comes from `git ls-files -u -z`. Resolutions (`ours`, `theirs`, `both`,
//! `mark`) run inside the per-repo write queue, as do the continue / skip /
//! abort transitions of merge, rebase and cherry-pick.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path};

use super::cmd::{self, combined_output, GitOutput};
use super::queue::{self, WriteContext};
use super::read::{detect_operation, status_entries};
use super::types::*;
use super::GitError;

#[derive(Debug, Default, Clone, Copy)]
struct Stages {
    base: bool,
    ours: bool,
    theirs: bool,
}

fn parse_ls_files_u(text: &str) -> BTreeMap<String, Stages> {
    let mut map: BTreeMap<String, Stages> = BTreeMap::new();
    for record in text.split('\0') {
        if record.is_empty() {
            continue;
        }
        let Some((meta, path)) = record.split_once('\t') else {
            continue;
        };
        if path.is_empty() {
            continue;
        }
        let stage = meta.split_whitespace().nth(2).unwrap_or("");
        let entry = map.entry(path.to_string()).or_default();
        match stage {
            "1" => entry.base = true,
            "2" => entry.ours = true,
            "3" => entry.theirs = true,
            _ => {}
        }
    }
    map
}

fn conflicting_paths(repo: &str) -> Vec<String> {
    let mut paths: Vec<String> = match status_entries(repo) {
        Ok((_, _, _, entries)) => entries.into_iter().map(|entry| entry.path).collect(),
        Err(_) => Vec::new(),
    };
    if paths.is_empty() {
        if let Ok(out) = cmd::run(repo, &["ls-files", "-u", "-z"], true) {
            if out.ok {
                paths = parse_ls_files_u(&out.stdout).into_keys().collect();
            }
        }
    }
    paths.sort();
    paths.dedup();
    paths
}

fn stages_for(ctx: &WriteContext, path: &str) -> Result<Stages, GitError> {
    let out = ctx.run(&["ls-files", "-u", "-z", "--", path])?;
    if !out.ok {
        return Err(cmd::classify_failure("读取冲突阶段", &out));
    }
    Ok(parse_ls_files_u(&out.stdout)
        .get(path)
        .copied()
        .unwrap_or_default())
}

fn blob_is_binary(repo: &str, stage: &str, path: &str) -> bool {
    let spec = format!(":{}:{}", stage, path);
    match cmd::run(repo, &["show", &spec], true) {
        Ok(out) if out.ok => out.stdout.as_bytes().contains(&0),
        _ => false,
    }
}

pub(super) async fn git_conflict_files(repo: String) -> Result<Vec<GitConflictFile>, GitError> {
    let out = cmd::run_ok(&repo, &["ls-files", "-u", "-z"], "读取冲突文件", true)?;
    let map = parse_ls_files_u(&out.stdout);
    let mut files = Vec::new();
    for (path, stages) in map {
        let mut binary = false;
        for (present, stage) in [
            (stages.base, "1"),
            (stages.ours, "2"),
            (stages.theirs, "3"),
        ] {
            if present && blob_is_binary(&repo, stage, &path) {
                binary = true;
                break;
            }
        }
        files.push(GitConflictFile {
            path,
            has_base: stages.base,
            has_ours: stages.ours,
            has_theirs: stages.theirs,
            binary,
        });
    }
    Ok(files)
}

pub(super) async fn git_operation_status(repo: String) -> Result<GitOperationStatus, GitError> {
    let operation = detect_operation(&repo);
    let conflicted = conflicting_paths(&repo);
    let has_op = operation.is_some();
    Ok(GitOperationStatus {
        can_skip: operation.as_deref() == Some("rebase"),
        can_continue: has_op && conflicted.is_empty(),
        can_abort: has_op,
        operation,
        conflicted,
    })
}

fn validate_rel_path(path: &str) -> Result<String, GitError> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(GitError::invalid("冲突文件路径不能为空"));
    }
    let candidate = Path::new(trimmed);
    if candidate.is_absolute()
        || candidate.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(GitError::invalid("冲突文件路径无效"));
    }
    Ok(trimmed.replace('\\', "/"))
}

/// Merge conflict markers by keeping both sides: `<<<<<<<`/`|||||||`/`=======`/
/// `>>>>>>>` marker lines are removed and ours + theirs content is retained.
fn union_merge(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut in_ours = false;
    let mut in_base = false;
    let mut in_theirs = false;
    let mut blocks = 0usize;

    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        if !in_ours && !in_theirs && line.starts_with("<<<<<<<") {
            in_ours = true;
            in_base = false;
            blocks += 1;
            continue;
        }
        if in_ours && line.starts_with("|||||||") {
            in_ours = false;
            in_base = true;
            continue;
        }
        if (in_ours || in_base) && line.starts_with("=======") && line.chars().all(|c| c == '=') {
            in_ours = false;
            in_base = false;
            in_theirs = true;
            continue;
        }
        if in_theirs && line.starts_with(">>>>>>>") {
            in_theirs = false;
            continue;
        }
        if in_base {
            continue;
        }
        out.push_str(raw);
    }
    (out, blocks)
}

pub(super) async fn git_resolve_conflict(
    repo: String,
    path: String,
    mode: String,
) -> Result<String, GitError> {
    let path = validate_rel_path(&path)?;
    let mode = mode.trim().to_lowercase();
    if !matches!(mode.as_str(), "ours" | "theirs" | "both" | "mark") {
        return Err(GitError::invalid("未知的冲突解决方式"));
    }
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "resolve", |ctx| {
        let stages = stages_for(ctx, &path)?;
        if !stages.base && !stages.ours && !stages.theirs {
            return Err(GitError::invalid("该文件当前没有未解决的冲突"));
        }
        match mode.as_str() {
            "mark" => {
                ctx.run_ok(&["add", "--", &path], "标记已解决")?;
                Ok("已标记为已解决并暂存".to_string())
            }
            "ours" => {
                if stages.ours {
                    ctx.run_ok(&["checkout", "--ours", "--", &path], "采用当前分支的版本")?;
                    ctx.run_ok(&["add", "--", &path], "标记已解决")?;
                    Ok("已采用当前分支的版本并标记为已解决".to_string())
                } else {
                    // Current branch deleted the file: resolving to ours removes it.
                    ctx.run_ok(&["rm", "-f", "--", &path], "删除冲突文件")?;
                    Ok("已采用当前分支的版本（删除文件）并标记为已解决".to_string())
                }
            }
            "theirs" => {
                if stages.theirs {
                    ctx.run_ok(&["checkout", "--theirs", "--", &path], "采用传入的版本")?;
                    ctx.run_ok(&["add", "--", &path], "标记已解决")?;
                    Ok("已采用传入的版本并标记为已解决".to_string())
                } else {
                    ctx.run_ok(&["rm", "-f", "--", &path], "删除冲突文件")?;
                    Ok("已采用传入的版本（删除文件）并标记为已解决".to_string())
                }
            }
            _ => {
                let abs = Path::new(&ctx.repo).join(&path);
                let bytes = fs::read(&abs).map_err(|err| {
                    GitError::new("git.failed", "无法读取冲突文件")
                        .with_detail(format!("{}: {}", path, err))
                })?;
                if bytes.contains(&0) {
                    return Err(GitError::new(
                        "git.failed",
                        "二进制文件无法自动合并，请选择采用当前或传入版本",
                    )
                    .with_detail(format!("文件 {} 包含二进制内容", path)));
                }
                let text = String::from_utf8_lossy(&bytes).into_owned();
                let (merged, _blocks) = union_merge(&text);
                fs::write(&abs, merged.as_bytes()).map_err(|err| {
                    GitError::new("git.failed", "无法写入合并后的冲突文件")
                        .with_detail(format!("{}: {}", path, err))
                })?;
                ctx.run_ok(&["add", "--", &path], "标记已解决")?;
                Ok("已保留双方内容并标记为已解决".to_string())
            }
        }
    })
    .await
}

fn operation_names(op: &str) -> (&'static str, &'static str) {
    match op {
        "merge" => ("merge", "合并"),
        "rebase" => ("rebase", "变基"),
        _ => ("cherry-pick", "拣选"),
    }
}

fn operation_outcome(
    ctx: &WriteContext,
    git_op: &str,
    verb: &str,
    out: GitOutput,
    success_message: &str,
) -> Result<GitOperationResult, GitError> {
    let raw_detail = combined_output(&out);
    let detail = if raw_detail.is_empty() {
        None
    } else {
        Some(raw_detail)
    };
    if out.ok {
        let remaining_op = detect_operation(&ctx.repo);
        if remaining_op.is_none() {
            return Ok(GitOperationResult {
                status: "done".to_string(),
                message: success_message.to_string(),
                operation: None,
                conflicted: Vec::new(),
                detail,
            });
        }
        // Some flows (e.g. rebase --skip leaving further commits) stay in progress.
        let conflicted = conflicting_paths(&ctx.repo);
        let message = if conflicted.is_empty() {
            format!("{}仍在进行中，请继续处理", verb)
        } else {
            format!(
                "{}遇到新的冲突（{} 个冲突文件），请解决后继续",
                verb,
                conflicted.len()
            )
        };
        return Ok(GitOperationResult {
            status: "conflict".to_string(),
            message,
            operation: remaining_op,
            conflicted,
            detail,
        });
    }
    let still = detect_operation(&ctx.repo);
    if still.as_deref() == Some(git_op) {
        let conflicted = conflicting_paths(&ctx.repo);
        let message = if conflicted.is_empty() {
            format!("{}未能完成，请检查工作区后重试", verb)
        } else {
            format!(
                "{}遇到新的冲突（{} 个冲突文件），请解决后继续",
                verb,
                conflicted.len()
            )
        };
        return Ok(GitOperationResult {
            status: "conflict".to_string(),
            message,
            operation: still,
            conflicted,
            detail,
        });
    }
    Err(cmd::classify_failure(verb, &out))
}

pub(super) async fn git_operation_action(
    repo: String,
    action: String,
) -> Result<GitOperationResult, GitError> {
    let action = action.trim().to_lowercase();
    if !matches!(action.as_str(), "continue" | "skip" | "abort") {
        return Err(GitError::invalid("未知的操作"));
    }
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "operation", |ctx| {
        let op = detect_operation(&ctx.repo).ok_or_else(|| {
            GitError::new("git.noop", "当前没有进行中的合并、变基或拣选操作")
        })?;
        let (git_op, verb) = operation_names(&op);
        match action.as_str() {
            "abort" => {
                let label = format!("放弃{}", verb);
                ctx.run_ok(&[git_op, "--abort"], &label)?;
                Ok(GitOperationResult {
                    status: "done".to_string(),
                    message: format!("已放弃{}", verb),
                    operation: detect_operation(&ctx.repo),
                    conflicted: Vec::new(),
                    detail: None,
                })
            }
            "skip" => {
                if git_op != "rebase" {
                    return Err(GitError::invalid("只有变基操作支持跳过当前提交"));
                }
                let out = ctx.run(&["rebase", "--skip"])?;
                let msg = "已跳过当前提交";
                operation_outcome(ctx, git_op, verb, out, msg)
            }
            _ => {
                let conflicted = conflicting_paths(&ctx.repo);
                if !conflicted.is_empty() {
                    return Err(GitError::new(
                        "git.conflict",
                        format!(
                            "仍有 {} 个冲突文件未解决，请先解决并标记为已解决",
                            conflicted.len()
                        ),
                    )
                    .with_detail(conflicted.join("\n")));
                }
                let out = ctx.run(&[git_op, "--continue"])?;
                let success = match git_op {
                    "merge" => "已完成合并提交",
                    "rebase" => "变基已完成",
                    _ => "已继续拣选",
                };
                operation_outcome(ctx, git_op, verb, out, success)
            }
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ls_files_u_stages() {
        let raw = "100644 aaa 1\tsrc/app.ts\0100644 bbb 2\tsrc/app.ts\0100755 ccc 3\tsrc/app.ts\0100644 ddd 2\tdir/other file.txt\0";
        let map = parse_ls_files_u(raw);
        let app = map.get("src/app.ts").unwrap();
        assert!(app.base && app.ours && app.theirs);
        let other = map.get("dir/other file.txt").unwrap();
        assert!(!other.base && other.ours && !other.theirs);
    }

    #[test]
    fn union_merge_keeps_both_sides_and_normal_text() {
        let input = "top\n<<<<<<< HEAD\nours line\n||||||| base\nbase line\n=======\ntheirs line\n>>>>>>> feature\nbottom\n";
        let (merged, blocks) = union_merge(input);
        assert_eq!(blocks, 1);
        assert_eq!(merged, "top\nours line\ntheirs line\nbottom\n");
    }

    #[test]
    fn union_merge_without_markers_is_identity() {
        let input = "just\ntext\n";
        let (merged, blocks) = union_merge(input);
        assert_eq!(blocks, 0);
        assert_eq!(merged, input);
    }

    #[test]
    fn rejects_escaping_paths() {
        assert!(validate_rel_path("../secret").is_err());
        assert!(validate_rel_path("/etc/passwd").is_err());
        assert!(validate_rel_path("dir\\file.txt").is_ok());
    }
}
