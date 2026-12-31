//! Read-only Git commands backed by porcelain CLI output (no libgit2).

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use super::cmd;
use super::error::GitError;
use super::types::*;
use super::{join_rel, native_path, parse_worktrees, truncate_detail};

/// Find the working tree root for `path` for the frontend's repo discovery.
pub(super) async fn git_find_repo(path: String) -> Option<String> {
    let out = cmd::run(&path, &["rev-parse", "--show-toplevel"], true).ok()?;
    if !out.ok {
        return None;
    }
    let raw = out.stdout.trim();
    if raw.is_empty() {
        return None;
    }
    let text = native_path(raw);
    let trimmed = text.trim_end_matches(['\\', '/']);
    if trimmed.is_empty() {
        Some(text)
    } else if trimmed.ends_with(':') {
        Some(format!("{}\\", trimmed))
    } else {
        Some(trimmed.to_string())
    }
}

pub(super) fn has_head(repo: &str) -> bool {
    cmd::run(repo, &["rev-parse", "--verify", "-q", "HEAD"], true)
        .map(|o| o.ok)
        .unwrap_or(false)
}

pub(super) fn local_branch_exists(repo: &str, name: &str) -> bool {
    cmd::run(
        repo,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/heads/{}", name),
        ],
        true,
    )
    .map(|o| o.ok)
    .unwrap_or(false)
}

pub(super) fn remote_branch_exists(repo: &str, name: &str) -> bool {
    cmd::run(
        repo,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/remotes/{}", name),
        ],
        true,
    )
    .map(|o| o.ok)
    .unwrap_or(false)
}

pub(super) fn head_commit_id(repo: &str) -> Option<String> {
    if !has_head(repo) {
        return None;
    }
    cmd::run(repo, &["rev-parse", "--verify", "-q", "HEAD"], true)
        .ok()
        .filter(|out| out.ok)
        .map(|out| out.stdout.trim().to_string())
        .filter(|id| !id.is_empty())
}

pub(super) fn git_dir(repo: &str) -> Option<PathBuf> {
    let out = cmd::run(repo, &["rev-parse", "--git-dir"], true).ok()?;
    if !out.ok {
        return None;
    }
    let raw = out.stdout.trim();
    if raw.is_empty() {
        return None;
    }
    let path = Path::new(raw);
    if path.is_absolute() {
        Some(path.to_path_buf())
    } else {
        Some(Path::new(repo).join(path))
    }
}

pub(super) fn detect_operation(repo: &str) -> Option<String> {
    let dir = git_dir(repo)?;
    if dir.join("MERGE_HEAD").exists() {
        Some("merge".to_string())
    } else if dir.join("rebase-merge").is_dir() || dir.join("rebase-apply").is_dir() {
        Some("rebase".to_string())
    } else if dir.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick".to_string())
    } else {
        None
    }
}

struct StatusInfo {
    branch: String,
    detached: bool,
    upstream: Option<String>,
    ahead: i64,
    behind: i64,
    staged: Vec<GitChange>,
    unstaged: Vec<GitChange>,
    untracked: Vec<GitChange>,
    conflicted: Vec<GitChange>,
}

fn push_by_xy(info: &mut StatusInfo, xy: &str, path: &str) {
    let mut chars = xy.chars();
    let x = chars.next().unwrap_or(' ');
    let y = chars.next().unwrap_or(' ');
    if x != '.' && x != ' ' {
        info.staged.push(GitChange {
            path: path.to_string(),
            status: x.to_string(),
        });
    }
    if y != '.' && y != ' ' {
        info.unstaged.push(GitChange {
            path: path.to_string(),
            status: y.to_string(),
        });
    }
}

fn parse_status_v2(text: &str) -> StatusInfo {
    let mut info = StatusInfo {
        branch: "(无提交)".to_string(),
        detached: false,
        upstream: None,
        ahead: 0,
        behind: 0,
        staged: Vec::new(),
        unstaged: Vec::new(),
        untracked: Vec::new(),
        conflicted: Vec::new(),
    };
    let mut oid = String::new();
    let mut head_name: Option<String> = None;
    let records: Vec<&str> = text.split('\0').collect();
    let mut i = 0;
    while i < records.len() {
        let record = records[i];
        i += 1;
        if record.is_empty() {
            continue;
        }
        if let Some(rest) = record.strip_prefix("# branch.oid ") {
            oid = rest.trim().to_string();
        } else if let Some(rest) = record.strip_prefix("# branch.head ") {
            head_name = Some(rest.trim().to_string());
        } else if let Some(rest) = record.strip_prefix("# branch.upstream ") {
            let upstream = rest.trim();
            if !upstream.is_empty() {
                info.upstream = Some(upstream.to_string());
            }
        } else if let Some(rest) = record.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(ahead) = part.strip_prefix('+') {
                    info.ahead = ahead.parse().unwrap_or(0);
                } else if let Some(behind) = part.strip_prefix('-') {
                    info.behind = behind.parse().unwrap_or(0);
                }
            }
        } else if record.starts_with("# ") {
            continue;
        } else if let Some(path) = record.strip_prefix("? ") {
            info.untracked.push(GitChange {
                path: path.to_string(),
                status: "?".to_string(),
            });
        } else if record.starts_with("! ") {
            continue;
        } else if let Some(rest) = record.strip_prefix("1 ") {
            let mut parts = rest.splitn(8, ' ');
            let xy = parts.next().unwrap_or("..");
            for _ in 0..6 {
                parts.next();
            }
            let path = parts.next().unwrap_or("");
            if !path.is_empty() {
                push_by_xy(&mut info, xy, path);
            }
        } else if let Some(rest) = record.strip_prefix("2 ") {
            let mut parts = rest.splitn(9, ' ');
            let xy = parts.next().unwrap_or("..");
            for _ in 0..6 {
                parts.next();
            }
            parts.next(); // rename score
            let path = parts.next().unwrap_or("");
            if !path.is_empty() {
                push_by_xy(&mut info, xy, path);
            }
            // The original pathname is the following NUL-terminated record.
            if i < records.len() {
                i += 1;
            }
        } else if let Some(rest) = record.strip_prefix("u ") {
            let mut parts = rest.splitn(10, ' ');
            let _xy = parts.next();
            for _ in 0..8 {
                parts.next();
            }
            let path = parts.next().unwrap_or("");
            if !path.is_empty() {
                info.conflicted.push(GitChange {
                    path: path.to_string(),
                    status: "!".to_string(),
                });
            }
        }
    }
    match head_name {
        Some(name) if name == "(detached)" => {
            info.detached = true;
            info.branch = if oid.len() >= 7 && oid != "(initial)" {
                oid[..7].to_string()
            } else if oid.is_empty() || oid == "(initial)" {
                "(无提交)".to_string()
            } else {
                oid.clone()
            };
        }
        Some(name) if !name.is_empty() => info.branch = name,
        _ => {
            if !oid.is_empty() && oid != "(initial)" {
                // Missing branch header: fall back to detached short hash.
                info.detached = true;
                info.branch = oid.chars().take(7).collect();
            }
        }
    }
    info
}

fn read_status(repo: &str) -> Result<StatusInfo, GitError> {
    let out = cmd::run_ok(
        repo,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=normal",
        ],
        "读取状态",
        true,
    )?;
    Ok(parse_status_v2(&out.stdout))
}

pub(super) async fn git_status(repo: String) -> Result<GitRepoStatus, GitError> {
    let info = read_status(&repo)?;
    let operation = detect_operation(&repo);
    Ok(GitRepoStatus {
        root: repo,
        branch: info.branch,
        detached: info.detached,
        upstream: info.upstream,
        ahead: info.ahead,
        behind: info.behind,
        staged: info.staged,
        unstaged: info.unstaged,
        untracked: info.untracked,
        conflicted: info.conflicted,
        operation,
    })
}

pub(super) fn status_entries(
    repo: &str,
) -> Result<(Vec<GitChange>, Vec<GitChange>, Vec<GitChange>, Vec<GitChange>), GitError> {
    let info = read_status(repo)?;
    Ok((info.staged, info.unstaged, info.untracked, info.conflicted))
}

pub(super) fn worktree_dirty(repo: &str) -> Result<bool, GitError> {
    let (staged, unstaged, untracked, conflicted) = status_entries(repo)?;
    Ok(!staged.is_empty() || !unstaged.is_empty() || !untracked.is_empty() || !conflicted.is_empty())
}

pub(super) async fn git_branches(repo: String) -> Result<Vec<GitBranch>, GitError> {
    let fmt = "%(refname)%09%(refname:short)%09%(objectname:short)%09%(HEAD)%09%(upstream:short)%09%(subject)";
    let out = cmd::run_ok(
        &repo,
        &[
            "for-each-ref",
            &format!("--format={}", fmt),
            "refs/heads",
            "refs/remotes",
        ],
        "读取分支",
        true,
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
            if local_name.as_deref() == Some("") {
                continue;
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

pub(super) async fn git_worktrees(repo: String) -> Result<Vec<GitWorktree>, GitError> {
    let out = cmd::run_ok(&repo, &["worktree", "list", "--porcelain"], "读取工作树", true)?;
    Ok(parse_worktrees(&out.stdout, &repo))
}

fn parse_numstat_z(text: &str, map: &mut HashMap<String, (u32, u32)>) {
    let mut tokens = text.split('\0');
    while let Some(entry) = tokens.next() {
        if entry.is_empty() {
            continue;
        }
        let mut parts = entry.splitn(3, '\t');
        let add = parts.next().unwrap_or("");
        let del = parts.next().unwrap_or("");
        let mut path = parts.next().unwrap_or("").to_string();
        if path.is_empty() {
            // Rename records with -z put the original path in the next token.
            if let Some(orig) = tokens.next() {
                path = orig.to_string();
            }
            if path.is_empty() {
                continue;
            }
        }
        let additions = add.parse::<u32>().ok();
        let deletions = del.parse::<u32>().ok();
        let slot = map.entry(path).or_insert((0, 0));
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

pub(super) async fn git_change_stats(
    repo: String,
    untracked: Vec<String>,
) -> Result<Vec<GitFileStat>, GitError> {
    let mut map: HashMap<String, (u32, u32)> = HashMap::new();
    if has_head(&repo) {
        let out = cmd::run_ok(
            &repo,
            &["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "HEAD"],
            "读取行数统计",
            true,
        )?;
        parse_numstat_z(&out.stdout, &mut map);
    } else {
        for args in [
            vec!["diff", "--cached", "--numstat", "-z", "--no-renames", "--no-ext-diff"],
            vec!["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff"],
        ] {
            if let Ok(out) = cmd::run(&repo, &args, true) {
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

pub(super) async fn git_commit_files(repo: String, hash: String) -> Result<Vec<GitChange>, GitError> {
    let out = cmd::run_ok(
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
        true,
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

pub(super) async fn git_log(repo: String, limit: Option<u32>) -> Result<Vec<GitCommit>, GitError> {
    let n = limit.unwrap_or(60).clamp(1, 500);
    let format = "%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%D%x1f%s";
    let out = cmd::run(
        &repo,
        &[
            "log",
            "-z",
            &format!("-n{}", n),
            "--date=iso-strict",
            &format!("--format={}", format),
        ],
        true,
    )?;
    if !out.ok {
        let lower = out.stderr.to_lowercase();
        if lower.contains("does not have any commits")
            || lower.contains("does not have any commits yet")
            || lower.contains("bad default revision")
            || lower.contains("unknown revision")
            || lower.contains("ambiguous argument")
            || lower.contains("your current branch")
        {
            return Ok(Vec::new());
        }
        let err = cmd::classify_failure("读取历史", &out);
        return Err(err);
    }
    let mut commits = Vec::new();
    for record in out.stdout.split('\0') {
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
    let out = cmd::run(repo, &["show", spec], true).ok()?;
    if out.ok {
        Some(out.stdout)
    } else {
        None
    }
}

fn normalized_rev(rev: &str) -> Result<String, GitError> {
    let rev = rev.trim();
    if rev.is_empty() || rev.starts_with('-') || rev.contains(char::is_whitespace) {
        return Err(GitError::new("git.invalid", "无效的提交标识"));
    }
    Ok(rev.to_string())
}

fn normalized_stash_rev(rev: &str) -> Result<String, GitError> {
    let index = rev
        .trim()
        .strip_prefix("stash@{")
        .and_then(|s| s.strip_suffix('}'))
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| GitError::new("git.invalid", "无效的暂存标识"))?;
    Ok(format!("stash@{{{}}}", index))
}

fn git_object_exists(repo: &str, spec: &str) -> bool {
    cmd::run(repo, &["cat-file", "-e", spec], true)
        .map(|o| o.ok)
        .unwrap_or(false)
}

/// Untracked files saved with `stash push -u` live in the stash commit's third
/// parent and are absent from both the base commit and the stash tree.
fn stash_file_is_untracked(repo: &str, rev: &str, path: &str) -> bool {
    git_object_exists(repo, &format!("{}^3:{}", rev, path))
        && !git_object_exists(repo, &format!("{}:{}", rev, path))
}

pub(super) async fn git_diff(
    repo: String,
    path: String,
    mode: String,
    rev: Option<String>,
) -> Result<String, GitError> {
    match mode.as_str() {
        "staged" => {
            let out = cmd::run_ok(
                &repo,
                &[
                    "diff",
                    "--cached",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-renames",
                    "--",
                    &path,
                ],
                "读取差异",
                true,
            )?;
            Ok(out.stdout)
        }
        "unstaged" => {
            let out = cmd::run_ok(
                &repo,
                &[
                    "diff",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-renames",
                    "--",
                    &path,
                ],
                "读取差异",
                true,
            )?;
            Ok(out.stdout)
        }
        "untracked" | "conflict" => {
            Ok(synthetic_untracked_patch(&path, &read_worktree_text(&repo, &path)))
        }
        "commit" => {
            let rev = normalized_rev(rev.as_deref().unwrap_or(""))?;
            let out = cmd::run_ok(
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
                true,
            )?;
            Ok(out.stdout)
        }
        "stash" => {
            let rev = normalized_stash_rev(rev.as_deref().unwrap_or(""))?;
            let out = if stash_file_is_untracked(&repo, &rev, &path) {
                cmd::run_ok(
                    &repo,
                    &[
                        "show",
                        "--format=",
                        "--no-color",
                        "--no-ext-diff",
                        "--no-renames",
                        &format!("{}^3", rev),
                        "--",
                        &path,
                    ],
                    "读取暂存差异",
                    true,
                )?
            } else {
                cmd::run_ok(
                    &repo,
                    &[
                        "diff",
                        "--no-color",
                        "--no-ext-diff",
                        "--no-renames",
                        &format!("{}^1", rev),
                        &rev,
                        "--",
                        &path,
                    ],
                    "读取暂存差异",
                    true,
                )?
            };
            Ok(out.stdout)
        }
        _ => Err(GitError::new("git.invalid", "未知的差异模式")),
    }
}

pub(super) async fn git_file_pair(
    repo: String,
    path: String,
    mode: String,
    rev: Option<String>,
) -> Result<GitFilePair, GitError> {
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
            let has_parent = cmd::run(
                &repo,
                &["rev-parse", "--verify", "-q", &format!("{}^", rev)],
                true,
            )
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
        "stash" => {
            let rev = normalized_stash_rev(rev.as_deref().unwrap_or(""))?;
            let old = git_show_blob(&repo, &format!("{}^1:{}", rev, path)).unwrap_or_default();
            let new = if stash_file_is_untracked(&repo, &rev, &path) {
                git_show_blob(&repo, &format!("{}^3:{}", rev, path)).unwrap_or_default()
            } else {
                git_show_blob(&repo, &format!("{}:{}", rev, path)).unwrap_or_default()
            };
            Ok(GitFilePair {
                old,
                new,
                old_label: "暂存前".to_string(),
                new_label: "暂存内容".to_string(),
            })
        }
        _ => Err(GitError::new("git.invalid", "未知的差异模式")),
    }
}

// keep truncate_detail referenced here for future custom parsers
#[allow(dead_code)]
fn _truncate(text: &str) -> String {
    truncate_detail(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2_status() {
        let raw = "# branch.oid df1d41075daf4263aa403195438ca5fed56ea64\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +1 -2\0\
1 .M N... 100644 100644 100644 aaa bbb src/a b.txt\0\
2 RM N... 100644 100644 100644 aaa bbb R100 b.txt\0a.txt\0\
u UU N... 100644 100644 100644 100644 a b c conflict.txt\0\
? new file.txt\0";
        let info = parse_status_v2(raw);
        assert_eq!(info.branch, "main");
        assert!(!info.detached);
        assert_eq!(info.upstream.as_deref(), Some("origin/main"));
        assert_eq!((info.ahead, info.behind), (1, 2));
        assert_eq!(info.staged.len(), 1);
        assert_eq!(info.staged[0].path, "b.txt");
        assert_eq!(info.staged[0].status, "R");
        assert_eq!(info.unstaged.len(), 2);
        assert_eq!(info.unstaged[0].path, "src/a b.txt");
        assert_eq!(info.conflicted[0].path, "conflict.txt");
        assert_eq!(info.untracked[0].path, "new file.txt");
    }

    #[test]
    fn parses_unborn_and_detached() {
        let info = parse_status_v2("# branch.oid (initial)\0# branch.head master\0");
        assert_eq!(info.branch, "master");
        assert!(!info.detached);
        let info = parse_status_v2("# branch.oid 1234567890abcdef\0# branch.head (detached)\0");
        assert!(info.detached);
        assert_eq!(info.branch, "1234567");
    }
}
