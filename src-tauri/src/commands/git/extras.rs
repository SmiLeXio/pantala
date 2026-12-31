//! Stash, tag and reflog management.
//!
//! Stash entries are addressed by their reflog selector (`stash@{n}`), tags by
//! refname, and reflog rollback runs through the same per-repository write queue
//! as every other mutation.

use super::cmd::{self, combined_output};
use super::queue::{self, WriteContext};
use super::read::{detect_operation, status_entries};
use super::types::*;
use super::GitError;

fn stash_selector(index: u32) -> String {
    format!("stash@{{{}}}", index)
}

fn stash_exists(repo: &str, index: u32) -> bool {
    cmd::run(
        repo,
        &["rev-parse", "--verify", "-q", &stash_selector(index)],
        true,
    )
    .map(|o| o.ok)
    .unwrap_or(false)
}

fn stash_missing(index: u32) -> GitError {
    GitError::new(
        "git.stash_missing",
        format!("暂存记录 stash@{{{}}} 不存在", index),
    )
}

fn short_hash(hash: &str) -> String {
    hash.chars().take(7).collect()
}

pub(super) fn parse_stash_list(text: &str) -> Vec<GitStashEntry> {
    let mut entries = Vec::new();
    for (fallback_index, line) in text.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.splitn(5, '\x1f');
        let selector = parts.next().unwrap_or("").trim().to_string();
        let hash = parts.next().unwrap_or("").trim().to_string();
        if hash.is_empty() {
            continue;
        }
        let raw_short = parts.next().unwrap_or("").trim().to_string();
        let message = parts.next().unwrap_or("").trim().to_string();
        let date = parts.next().unwrap_or("").trim().to_string();
        let index = selector
            .strip_prefix("stash@{")
            .and_then(|s| s.strip_suffix('}'))
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(fallback_index as u32);
        let selector = if selector.is_empty() {
            stash_selector(index)
        } else {
            selector
        };
        entries.push(GitStashEntry {
            selector,
            index,
            short_hash: if raw_short.is_empty() {
                short_hash(&hash)
            } else {
                raw_short
            },
            hash,
            message,
            date,
        });
    }
    entries
}

pub(super) fn parse_name_status_z(text: &str) -> Vec<GitChange> {
    let mut tokens = text.split('\0');
    let mut files = Vec::new();
    loop {
        let status = match tokens.next() {
            Some(s) if !s.is_empty() => s,
            Some(_) => continue,
            None => break,
        };
        let mut path = match tokens.next() {
            Some(p) if !p.is_empty() => p.to_string(),
            _ => break,
        };
        // Rename/copy records include the destination path as a second token;
        // they are normally suppressed with --no-renames, but handle them safely.
        if status.starts_with('R') || status.starts_with('C') {
            if let Some(dest) = tokens.next() {
                if !dest.is_empty() {
                    path = dest.to_string();
                }
            }
        }
        files.push(GitChange {
            path,
            status: status.chars().next().unwrap_or('M').to_string(),
        });
    }
    files
}

pub(super) async fn git_stash_push(
    repo: String,
    message: Option<String>,
    include_untracked: Option<bool>,
) -> Result<String, GitError> {
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "stash-push", |ctx| {
        let msg = message
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty());
        let include = include_untracked.unwrap_or(true);
        let mut args: Vec<&str> = vec!["stash", "push"];
        if include {
            args.push("--include-untracked");
        }
        if let Some(m) = msg {
            args.push("-m");
            args.push(m);
        }
        let out = ctx.run_ok(&args, "暂存更改")?;
        let text = combined_output(&out).to_lowercase();
        if text.contains("no local changes to save") {
            return Err(GitError::new("git.stash_empty", "没有可暂存的更改"));
        }
        Ok(match msg {
            Some(m) => format!("已暂存当前更改：{}", m),
            None => "已暂存当前更改".to_string(),
        })
    })
    .await
}

pub(super) async fn git_stash_list(repo: String) -> Result<Vec<GitStashEntry>, GitError> {
    let out = cmd::run(
        &repo,
        &[
            "stash",
            "list",
            "--format=%gd%x1f%H%x1f%h%x1f%gs%x1f%aI",
        ],
        true,
    )?;
    if !out.ok {
        let lower = out.stderr.to_lowercase();
        if lower.contains("no stash entries")
            || lower.contains("does not have any commits")
            || lower.contains("do not have the initial commit")
        {
            return Ok(Vec::new());
        }
        return Err(cmd::classify_failure("读取暂存列表", &out));
    }
    Ok(parse_stash_list(&out.stdout))
}

pub(super) async fn git_stash_files(
    repo: String,
    index: u32,
) -> Result<Vec<GitChange>, GitError> {
    if !stash_exists(&repo, index) {
        return Err(stash_missing(index));
    }
    let selector = stash_selector(index);
    let with_untracked = cmd::run(
        &repo,
        &[
            "stash",
            "show",
            "--include-untracked",
            "--name-status",
            "-z",
            "--no-renames",
            &selector,
        ],
        true,
    )?;
    let out = if with_untracked.ok {
        with_untracked
    } else {
        let lower = with_untracked.stderr.to_lowercase();
        if lower.contains("unknown option") || lower.contains("usage:") {
            cmd::run_ok(
                &repo,
                &[
                    "stash",
                    "show",
                    "--name-status",
                    "-z",
                    "--no-renames",
                    &selector,
                ],
                "读取暂存文件",
                true,
            )?
        } else {
            return Err(cmd::classify_failure("读取暂存文件", &with_untracked));
        }
    };
    Ok(parse_name_status_z(&out.stdout))
}

pub(super) async fn git_stash_apply(
    repo: String,
    index: u32,
    pop: bool,
) -> Result<GitStashApplyResult, GitError> {
    let state = super::require_state()?;
    queue::run_write(
        &state,
        &repo,
        if pop { "stash-pop" } else { "stash-apply" },
        |ctx| {
            if !stash_exists(&repo, index) {
                return Err(stash_missing(index));
            }
            let selector = stash_selector(index);
            let action = if pop { "弹出暂存" } else { "应用暂存" };
            let out = ctx.run(&["stash", if pop { "pop" } else { "apply" }, &selector])?;
            if out.ok {
                return Ok(GitStashApplyResult {
                    status: "applied".to_string(),
                    message: if pop {
                        format!("已弹出暂存 {}", selector)
                    } else {
                        format!("已应用暂存 {}", selector)
                    },
                    operation: None,
                    conflicted: Vec::new(),
                    detail: None,
                });
            }
            let detail = combined_output(&out);
            let (_, _, _, conflicted) = status_entries(&repo).unwrap_or_default();
            let conflicted: Vec<String> = conflicted.into_iter().map(|c| c.path).collect();
            if !conflicted.is_empty() {
                return Ok(GitStashApplyResult {
                    status: "conflict".to_string(),
                    message: format!(
                        "{} {} 时发生冲突，请解决冲突文件{}",
                        action,
                        selector,
                        if pop { "（暂存记录仍保留）" } else { "" }
                    ),
                    operation: detect_operation(&repo),
                    conflicted,
                    detail: if detail.is_empty() { None } else { Some(detail) },
                });
            }
            Err(cmd::classify_failure(action, &out))
        },
    )
    .await
}

pub(super) async fn git_stash_drop(repo: String, index: u32) -> Result<String, GitError> {
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "stash-drop", |ctx| {
        if !stash_exists(&repo, index) {
            return Err(stash_missing(index));
        }
        let selector = stash_selector(index);
        ctx.run_ok(&["stash", "drop", &selector], "删除暂存")?;
        Ok(format!("已删除暂存 {}", selector))
    })
    .await
}

fn validate_tag_name(name: &str) -> Result<String, GitError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(GitError::new("git.tag_invalid", "标签名称不能为空"));
    }
    if trimmed.starts_with('-')
        || trimmed.contains(char::is_whitespace)
        || trimmed.chars().any(|c| c.is_control())
        || trimmed == "@"
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.ends_with('.')
        || trimmed.contains("//")
        || ["~", "^", ":", "?", "*", "[", "\\", "..", "@{"]
            .iter()
            .any(|needle| trimmed.contains(needle))
        || trimmed
            .split('/')
            .any(|part| part.is_empty() || part.starts_with('.') || part.ends_with(".lock"))
    {
        return Err(GitError::new(
            "git.tag_invalid",
            "标签名称不符合 Git 引用命名规则",
        ));
    }
    Ok(trimmed.to_string())
}

fn tag_exists(repo: &str, name: &str) -> bool {
    cmd::run(
        repo,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/tags/{}", name),
        ],
        true,
    )
    .map(|o| o.ok)
    .unwrap_or(false)
}

pub(super) fn parse_tags(text: &str) -> Vec<GitTag> {
    let mut tags = Vec::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.splitn(10, '\x1f');
        let name = parts.next().unwrap_or("").trim().to_string();
        if name.is_empty() {
            continue;
        }
        let object_type = parts.next().unwrap_or("").trim();
        let object_name = parts.next().unwrap_or("").trim().to_string();
        let object_short = parts.next().unwrap_or("").trim().to_string();
        let peeled_type = parts.next().unwrap_or("").trim();
        let peeled_name = parts.next().unwrap_or("").trim().to_string();
        let peeled_short = parts.next().unwrap_or("").trim().to_string();
        let creator = parts.next().unwrap_or("").trim().to_string();
        let date = parts.next().unwrap_or("").trim().to_string();
        let message = parts.next().unwrap_or("").trim().to_string();
        let annotated = object_type == "tag";
        let (hash, short) = if annotated && peeled_type == "commit" && !peeled_name.is_empty() {
            (peeled_name, peeled_short)
        } else {
            (object_name, object_short)
        };
        if hash.is_empty() {
            continue;
        }
        tags.push(GitTag {
            name,
            short_hash: if short.is_empty() {
                short_hash(&hash)
            } else {
                short
            },
            hash,
            annotated,
            message,
            creator,
            date,
        });
    }
    tags
}

pub(super) async fn git_tags(repo: String) -> Result<Vec<GitTag>, GitError> {
    let format = "%(refname:short)%1f%(objecttype)%1f%(objectname)%1f%(objectname:short)%1f%(*objecttype)%1f%(*objectname)%1f%(*objectname:short)%1f%(taggername)%1f%(creatordate:iso-strict)%1f%(contents:subject)";
    let out = cmd::run_ok(
        &repo,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            &format!("--format={}", format),
            "refs/tags",
        ],
        "读取标签",
        true,
    )?;
    Ok(parse_tags(&out.stdout))
}

pub(super) async fn git_tag_create(
    repo: String,
    name: String,
    message: Option<String>,
    target: Option<String>,
) -> Result<String, GitError> {
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "tag-create", |ctx| {
        let name = validate_tag_name(&name)?;
        let full_ref = format!("refs/tags/{}", name);
        let check = cmd::run(&repo, &["check-ref-format", &full_ref], true)?;
        if !check.ok {
            return Err(GitError::new(
                "git.tag_invalid",
                "标签名称不符合 Git 引用命名规则",
            ));
        }
        if tag_exists(&repo, &name) {
            return Err(GitError::new(
                "git.tag_exists",
                format!("标签「{}」已存在", name),
            ));
        }
        let target_raw = target
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("HEAD");
        if target_raw.starts_with('-')
            || target_raw.contains(char::is_whitespace)
            || target_raw.chars().any(|c| c.is_control())
        {
            return Err(GitError::new("git.tag_invalid", "无效的标签目标"));
        }
        let rev = format!("{}^{{commit}}", target_raw);
        let resolved = cmd::run(&repo, &["rev-parse", "--verify", "-q", &rev], true)?;
        if !resolved.ok || resolved.stdout.trim().is_empty() {
            return Err(GitError::new(
                "git.tag_invalid",
                format!("找不到标签目标提交：{}", target_raw),
            ));
        }
        let commit = resolved.stdout.trim().to_string();
        let msg = message
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty());
        match msg {
            Some(m) => {
                ctx.run_ok(&["tag", "-a", &name, "-m", m, &commit], "创建标签")?;
            }
            None => {
                ctx.run_ok(&["tag", &name, &commit], "创建标签")?;
            }
        }
        Ok(format!("已创建标签 {}", name))
    })
    .await
}

pub(super) async fn git_tag_delete(repo: String, name: String) -> Result<String, GitError> {
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "tag-delete", |ctx| {
        let name = validate_tag_name(&name)?;
        if !tag_exists(&repo, &name) {
            return Err(GitError::new(
                "git.tag_missing",
                format!("标签「{}」不存在", name),
            ));
        }
        ctx.run_ok(&["tag", "-d", &name], "删除标签")?;
        Ok(format!("已删除标签 {}", name))
    })
    .await
}

pub(super) fn parse_reflog(text: &str) -> Vec<GitReflogEntry> {
    let mut entries = Vec::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.splitn(5, '\x1f');
        let hash = parts.next().unwrap_or("").trim().to_string();
        if hash.is_empty() {
            continue;
        }
        let raw_short = parts.next().unwrap_or("").trim().to_string();
        let selector = parts.next().unwrap_or("").trim().to_string();
        let subject = parts.next().unwrap_or("").trim().to_string();
        let date = parts.next().unwrap_or("").trim().to_string();
        entries.push(GitReflogEntry {
            short_hash: if raw_short.is_empty() {
                short_hash(&hash)
            } else {
                raw_short
            },
            hash,
            selector,
            subject,
            date,
        });
    }
    entries
}

pub(super) async fn git_reflog(
    repo: String,
    limit: Option<u32>,
) -> Result<Vec<GitReflogEntry>, GitError> {
    let n = limit.unwrap_or(100).clamp(1, 500);
    let out = cmd::run(
        &repo,
        &[
            "reflog",
            "--format=%H%x1f%h%x1f%gd%x1f%gs%x1f%aI",
            &format!("-n{}", n),
        ],
        true,
    )?;
    if !out.ok {
        let lower = out.stderr.to_lowercase();
        if lower.contains("does not have any commits")
            || lower.contains("do not have the initial commit")
            || lower.contains("no reflog")
            || lower.contains("unknown revision")
            || lower.contains("ambiguous argument")
            || lower.contains("your current branch")
        {
            return Ok(Vec::new());
        }
        return Err(cmd::classify_failure("读取 Reflog", &out));
    }
    Ok(parse_reflog(&out.stdout))
}

fn validate_reset_hash(hash: &str) -> Result<String, GitError> {
    let raw = hash.trim();
    if raw.len() < 7
        || raw.len() > 64
        || raw.starts_with('-')
        || !raw.chars().all(|c| c.is_ascii_hexdigit())
    {
        return Err(GitError::invalid("无效的提交哈希"));
    }
    Ok(raw.to_string())
}

fn reset_mode_label(mode: &str) -> &'static str {
    match mode {
        "soft" => "软重置",
        "hard" => "硬重置",
        _ => "混合重置",
    }
}

pub(super) async fn git_reflog_reset(
    repo: String,
    hash: String,
    mode: String,
) -> Result<String, GitError> {
    let state = super::require_state()?;
    queue::run_write(&state, &repo, "reset", |ctx: &WriteContext| {
        let mode = mode.trim().to_lowercase();
        if !matches!(mode.as_str(), "soft" | "mixed" | "hard") {
            return Err(GitError::invalid("未知的重置模式"));
        }
        let raw = validate_reset_hash(&hash)?;
        if let Some(op) = detect_operation(&repo) {
            let label = match op.as_str() {
                "merge" => "合并",
                "rebase" => "变基",
                "cherry-pick" => "拣选",
                _ => "操作",
            };
            return Err(GitError::new(
                "git.operation_in_progress",
                format!("当前有进行中的{}，请先完成或放弃后再重置", label),
            ));
        }
        let resolved = cmd::run(
            &repo,
            &[
                "rev-parse",
                "--verify",
                "-q",
                &format!("{}^{{commit}}", raw),
            ],
            true,
        )?;
        if !resolved.ok || resolved.stdout.trim().is_empty() {
            return Err(GitError::invalid("找不到该提交，无法重置"));
        }
        let commit = resolved.stdout.trim().to_string();
        ctx.run_ok(&["reset", &format!("--{}", mode), &commit], "重置分支")?;
        Ok(format!(
            "已重置当前分支到 {}（{}）",
            short_hash(&commit),
            reset_mode_label(&mode)
        ))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_stash_list_entries() {
        let raw = "stash@{0}\u{1f}0aac1e787ecdb5daff2e63986b46c61073fffd21\u{1f}0aac1e7\u{1f}On master: probe msg\u{1f}2026-12-31T14:15:10+08:00\n\
stash@{1}\u{1f}abcdef1234567890\u{1f}\u{1f}WIP on main: abc\u{1f}\n";
        let list = parse_stash_list(raw);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].index, 0);
        assert_eq!(list[0].selector, "stash@{0}");
        assert_eq!(list[0].short_hash, "0aac1e7");
        assert_eq!(list[0].message, "On master: probe msg");
        assert_eq!(list[1].index, 1);
        assert_eq!(list[1].short_hash, "abcdef1");
        assert_eq!(list[1].message, "WIP on main: abc");
    }

    #[test]
    fn parses_stash_name_status_with_untracked() {
        let raw = "M\0a.txt\0A\0u.txt\0R100\0old.txt\0new.txt\0";
        let files = parse_name_status_z(raw);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].path, "a.txt");
        assert_eq!(files[0].status, "M");
        assert_eq!(files[1].status, "A");
        assert_eq!(files[1].path, "u.txt");
        assert_eq!(files[2].path, "new.txt");
    }

    #[test]
    fn validates_tag_names() {
        assert!(validate_tag_name("v1.0.0").is_ok());
        assert!(validate_tag_name("release/2026-01").is_ok());
        for bad in [
            "",
            "has space",
            "-dash",
            "a..b",
            "@",
            "bad~tag",
            "bad^tag",
            "bad:tag",
            "bad?tag",
            "bad*tag",
            "bad[tag",
            "bad\\tag",
            "a@{b}",
            "/lead",
            "trail/",
            "trail.",
            "a//b",
            ".hidden",
            "x.lock",
        ] {
            assert!(validate_tag_name(bad).is_err(), "should reject {bad:?}");
        }
    }

    #[test]
    fn parses_annotated_and_lightweight_tags() {
        let raw = "v1\u{1f}tag\u{1f}1111111111111111\u{1f}1111111\u{1f}commit\u{1f}2222222222222222\u{1f}2222222\u{1f}Alice\u{1f}2026-12-31T14:15:13+08:00\u{1f}release one\n\
light\u{1f}commit\u{1f}2222222222222222\u{1f}2222222\u{1f}\u{1f}\u{1f}\u{1f}\u{1f}2026-12-31T14:15:10+08:00\u{1f}init\n";
        let tags = parse_tags(raw);
        assert_eq!(tags.len(), 2);
        assert!(tags[0].annotated);
        assert_eq!(tags[0].hash, "2222222222222222");
        assert_eq!(tags[0].short_hash, "2222222");
        assert_eq!(tags[0].creator, "Alice");
        assert_eq!(tags[0].message, "release one");
        assert!(!tags[1].annotated);
        assert_eq!(tags[1].hash, "2222222222222222");
        assert_eq!(tags[1].message, "init");
    }

    #[test]
    fn parses_reflog_entries() {
        let raw = "85a62002a929ad13\u{1f}85a6200\u{1f}HEAD@{0}\u{1f}commit: feat(remote): M21\u{1f}2026-12-31T14:08:22+08:00\n\
37e1706429aafd77\u{1f}37e1706\u{1f}HEAD@{1}\u{1f}checkout: moving from a to b\u{1f}2026-12-31T13:25:33+08:00\n";
        let log = parse_reflog(raw);
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].selector, "HEAD@{0}");
        assert_eq!(log[0].subject, "commit: feat(remote): M21");
        assert_eq!(log[1].selector, "HEAD@{1}");
        assert_eq!(log[1].short_hash, "37e1706");
    }

    #[test]
    fn validates_reset_hash() {
        assert_eq!(validate_reset_hash(" 85a62002a929 ").unwrap(), "85a62002a929");
        assert!(validate_reset_hash("85a6200").is_ok());
        assert!(validate_reset_hash("abc").is_err());
        assert!(validate_reset_hash("-85a6200").is_err());
        assert!(validate_reset_hash("zzzzzzz").is_err());
        assert!(validate_reset_hash("HEAD@{0}").is_err());
    }
}
