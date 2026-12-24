use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use ignore::WalkState;
use regex::bytes::{Regex as BytesRegex, RegexBuilder};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use super::error::AppError;
use super::fs::{walk_builder, ListOptions};

pub const EVENT_BATCH: &str = "quickopen://batch";
pub const EVENT_DONE: &str = "quickopen://done";

/// Max number of fuzzy matches returned for one query.
const MAX_RESULTS: usize = 300;
/// Number of matches per streamed event.
const BATCH_SIZE: usize = 32;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct QuickOpenItem {
    pub path: String,
    pub name: String,
    pub root: String,
    pub rel_path: String,
    pub score: i32,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct QuickOpenBatch {
    id: u64,
    items: Vec<QuickOpenItem>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct QuickOpenDone {
    id: u64,
    cancelled: bool,
}

/// Shared cancellation flags for in-flight quick-open searches, keyed by search id.
#[derive(Clone, Default)]
pub struct SearchState {
    cancels: Arc<Mutex<HashMap<u64, Arc<AtomicBool>>>>,
}

/// Case-insensitive subsequence match on the file name, with a simple quality score.
/// Returns None when `query` is not a subsequence of `name` (case-insensitive).
pub fn fuzzy_score(query: &str, name: &str) -> Option<i32> {
    let q: Vec<char> = query.to_lowercase().chars().collect();
    if q.is_empty() {
        return None;
    }
    let n: Vec<char> = name.to_lowercase().chars().collect();
    if q.len() > n.len() {
        return None;
    }

    let mut score = 100i32;
    let mut ni = 0usize;
    let mut prev_match: Option<usize> = None;
    for &qc in &q {
        let mut found = None;
        while ni < n.len() {
            if n[ni] == qc {
                found = Some(ni);
                ni += 1;
                break;
            }
            ni += 1;
        }
        let pos = found?;

        match prev_match {
            Some(prev) => {
                let gap = pos - prev - 1;
                if gap == 0 {
                    score += 18; // consecutive characters
                } else {
                    score -= (gap.min(20) as i32) * 2;
                }
            }
            None => {
                // First matched character: reward matches at word boundaries / start.
                let boundary = pos == 0
                    || matches!(
                        n.get(pos - 1),
                        Some('_') | Some('-') | Some('.') | Some(' ') | Some('/') | Some('\\')
                    );
                if boundary {
                    score += 25;
                }
                score -= pos.min(30) as i32;
            }
        }
        prev_match = Some(pos);
    }

    if n == q {
        score += 120;
    } else if n.starts_with(&q) {
        score += 50;
    }
    // Shorter names are usually more relevant.
    score -= name.chars().count().min(80) as i32;
    Some(score)
}

fn rel_path_string(path: &Path) -> String {
    path.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Walk every root (respecting .gitignore / .ignore and hidden settings), score file names
/// against `query`, and stream matches back through events. Returns immediately.
#[tauri::command]
pub fn search_files(
    app: AppHandle,
    query: String,
    roots: Vec<String>,
    options: Option<ListOptions>,
    id: u64,
    state: State<'_, SearchState>,
) -> Result<(), AppError> {
    let query = query.trim().to_string();
    let options = options.unwrap_or_default();
    let cancel = Arc::new(AtomicBool::new(false));
    let cancels_map = state.cancels.clone();
    {
        let mut cancels = cancels_map
            .lock()
            .map_err(|_| AppError::new("SEARCH.STATE", "搜索状态不可用"))?;
        cancels.insert(id, cancel.clone());
    }

    thread::spawn(move || {
        let mut batch: Vec<QuickOpenItem> = Vec::with_capacity(BATCH_SIZE);
        let mut total = 0usize;
        let mut cancelled = false;

        if !query.is_empty() {
            'roots: for root in &roots {
                let root_path = Path::new(root);
                if !root_path.is_dir() {
                    continue;
                }
                let walker = walk_builder(root_path, options, None)
                    .threads(1)
                    .build();
                for entry in walker.flatten() {
                    if cancel.load(Ordering::Relaxed) {
                        cancelled = true;
                        break 'roots;
                    }
                    let Some(ft) = entry.file_type() else {
                        continue;
                    };
                    if !ft.is_file() {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().into_owned();
                    let Some(score) = fuzzy_score(&query, &name) else {
                        continue;
                    };
                    let rel_path = entry
                        .path()
                        .strip_prefix(root_path)
                        .map(rel_path_string)
                        .unwrap_or_default();
                    batch.push(QuickOpenItem {
                        path: entry.path().to_string_lossy().into_owned(),
                        name,
                        root: root.clone(),
                        rel_path,
                        score,
                    });
                    total += 1;
                    if batch.len() >= BATCH_SIZE {
                        let _ = app.emit(
                            EVENT_BATCH,
                            QuickOpenBatch {
                                id,
                                items: std::mem::take(&mut batch),
                            },
                        );
                    }
                    if total >= MAX_RESULTS {
                        break 'roots;
                    }
                }
            }
        }

        if !batch.is_empty() {
            let _ = app.emit(
                EVENT_BATCH,
                QuickOpenBatch {
                    id,
                    items: batch,
                },
            );
        }
        let _ = app.emit(EVENT_DONE, QuickOpenDone { id, cancelled });
        if let Ok(mut cancels) = cancels_map.lock() {
            cancels.remove(&id);
        }
    });

    Ok(())
}

#[tauri::command]
pub fn cancel_search(id: u64, state: State<'_, SearchState>) -> Result<(), AppError> {
    let cancels = state
        .cancels
        .lock()
        .map_err(|_| AppError::new("SEARCH.STATE", "搜索状态不可用"))?;
    if let Some(flag) = cancels.get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Content search (streaming, grouped by file)
// ---------------------------------------------------------------------------

pub const EVENT_CONTENT: &str = "search://content";

/// Maximum matches reported per file and per query.
const MAX_MATCHES_PER_FILE: usize = 200;
const MAX_CONTENT_MATCHES: usize = 5000;
/// Files larger than this are skipped to keep searches responsive.
const MAX_SEARCH_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// Preview text is truncated to this many characters.
const PREVIEW_CHARS: usize = 400;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ContentMatch {
    /// 1-based line number.
    pub line: usize,
    /// 1-based character column.
    pub column: usize,
    /// Match length in characters.
    pub length: usize,
    /// Line preview (trimmed to PREVIEW_CHARS characters).
    pub text: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ContentFileResult {
    pub path: String,
    pub name: String,
    pub root: String,
    pub rel_path: String,
    pub matches: Vec<ContentMatch>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ContentSearchEvent {
    id: u64,
    files: Vec<ContentFileResult>,
    matches: usize,
    done: bool,
    cancelled: bool,
    limited: bool,
    error: Option<String>,
}

fn preview_line(line: &str) -> String {
    let cleaned = line.trim_end_matches('\r');
    let mut out: String = cleaned.chars().take(PREVIEW_CHARS).collect();
    if cleaned.chars().count() > PREVIEW_CHARS {
        out.push('…');
    }
    out
}

fn is_probably_binary(bytes: &[u8]) -> bool {
    let probe = &bytes[..bytes.len().min(8192)];
    probe.contains(&0)
}

fn byte_slice_chars(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.chars().count(),
        Err(_) => String::from_utf8_lossy(bytes).chars().count(),
    }
}

/// Reserve up to `want` matches from the global budget, returning how many were granted.
fn reserve_matches(total: &AtomicUsize, want: usize) -> usize {
    let mut cur = total.load(Ordering::Relaxed);
    loop {
        let allow = want.min(MAX_CONTENT_MATCHES.saturating_sub(cur));
        if allow == 0 {
            return 0;
        }
        match total.compare_exchange_weak(
            cur,
            cur + allow,
            Ordering::SeqCst,
            Ordering::Relaxed,
        ) {
            Ok(_) => return allow,
            Err(v) => cur = v,
        }
    }
}

fn search_file(
    path: &Path,
    root: &str,
    root_path: &Path,
    matcher: &BytesRegex,
    cancel: &AtomicBool,
) -> (Option<ContentFileResult>, bool, bool) {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return (None, false, false),
    };
    if meta.len() > MAX_SEARCH_FILE_BYTES || meta.len() == 0 {
        return (None, false, false);
    }
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => return (None, false, false),
    };
    if is_probably_binary(&bytes) {
        return (None, false, false);
    }
    let mut matches: Vec<ContentMatch> = Vec::new();
    let mut cancelled = false;
    let mut limited = false;
    let mut line_no = 0usize;
    for raw_line in bytes.split(|&b| b == b'\n') {
        line_no += 1;
        if line_no & 0x1FF == 0 && cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        if matches.len() >= MAX_MATCHES_PER_FILE {
            limited = true;
            break;
        }
        let line = raw_line.strip_suffix(b"\r").unwrap_or(raw_line);
        if !matcher.is_match(line) {
            continue;
        }
        let preview: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        for m in matcher.find_iter(line) {
            let column = byte_slice_chars(&line[..m.start()]) + 1;
            let length = byte_slice_chars(m.as_bytes()).max(1);
            let text = preview
                .get_or_init(|| preview_line(&String::from_utf8_lossy(line)))
                .clone();
            matches.push(ContentMatch {
                line: line_no,
                column,
                length,
                text,
            });
            if matches.len() >= MAX_MATCHES_PER_FILE {
                limited = true;
                break;
            }
        }
    }
    if cancel.load(Ordering::Relaxed) {
        cancelled = true;
    }
    if cancelled {
        return (None, true, false);
    }
    if matches.is_empty() {
        return (None, false, limited);
    }
    let rel_path = path
        .strip_prefix(root_path)
        .map(rel_path_string)
        .unwrap_or_default();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| rel_path.clone());
    (
        Some(ContentFileResult {
            path: path.to_string_lossy().into_owned(),
            name,
            root: root.to_string(),
            rel_path,
            matches,
        }),
        false,
        limited,
    )
}

/// Search file contents under every root and stream per-file results through
/// `search://content` events. Regex, case sensitivity and whole-word matching
/// are supported. Cancellation reuses `SearchState` / `cancel_search`.
#[tauri::command]
pub fn search_content(
    app: AppHandle,
    query: String,
    roots: Vec<String>,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
    options: Option<ListOptions>,
    id: u64,
    state: State<'_, SearchState>,
) -> Result<(), AppError> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err(AppError::new("SEARCH.EMPTY", "搜索内容不能为空"));
    }
    let raw_pattern = if regex {
        query.clone()
    } else {
        regex::escape(&query)
    };
    let pattern = if whole_word {
        format!(r"\b(?:{})\b", raw_pattern)
    } else {
        raw_pattern
    };
    let matcher = RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|e| AppError {
            code: "SEARCH.INVALID_REGEX".to_string(),
            message: "无效的正则表达式".to_string(),
            detail: Some(e.to_string()),
        })?;
    let options = options.unwrap_or_default();
    let cancel = Arc::new(AtomicBool::new(false));
    let cancels_map = state.cancels.clone();
    {
        let mut cancels = cancels_map
            .lock()
            .map_err(|_| AppError::new("SEARCH.STATE", "搜索状态不可用"))?;
        cancels.insert(id, cancel.clone());
    }

    thread::spawn(move || {
        let total_matches = Arc::new(AtomicUsize::new(0));
        let limited = Arc::new(AtomicBool::new(false));
        let worker_count = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8);

        'roots: for root in &roots {
            let root_path = Path::new(root);
            if !root_path.is_dir() {
                continue;
            }
            if cancel.load(Ordering::Relaxed) || total_matches.load(Ordering::Relaxed) >= MAX_CONTENT_MATCHES {
                break;
            }
            let walker = walk_builder(root_path, options, None)
                .threads(worker_count)
                .build_parallel();
            let root_owned = root.clone();
            let root_path_owned = root_path.to_path_buf();
            walker.run(|| {
                let app = app.clone();
                let root = root_owned.clone();
                let root_path = root_path_owned.clone();
                let cancel = cancel.clone();
                let total = total_matches.clone();
                let limited = limited.clone();
                let matcher = matcher.clone();
                Box::new(move |result| {
                    if cancel.load(Ordering::Relaxed) {
                        return WalkState::Quit;
                    }
                    let Ok(entry) = result else {
                        return WalkState::Continue;
                    };
                    let Some(ft) = entry.file_type() else {
                        return WalkState::Continue;
                    };
                    if !ft.is_file() {
                        return WalkState::Continue;
                    }
                    if total.load(Ordering::Relaxed) >= MAX_CONTENT_MATCHES {
                        limited.store(true, Ordering::Relaxed);
                        return WalkState::Quit;
                    }
                    let (file_result, hit_cancel, file_limited) = search_file(
                        entry.path(),
                        &root,
                        &root_path,
                        &matcher,
                        &cancel,
                    );
                    if hit_cancel {
                        return WalkState::Quit;
                    }
                    if file_limited {
                        limited.store(true, Ordering::Relaxed);
                    }
                    if let Some(mut file) = file_result {
                        let wanted = file.matches.len();
                        let allowed = reserve_matches(&total, wanted);
                        if allowed == 0 {
                            limited.store(true, Ordering::Relaxed);
                            return WalkState::Quit;
                        }
                        if allowed < wanted {
                            file.matches.truncate(allowed);
                            limited.store(true, Ordering::Relaxed);
                        }
                        let running = total.load(Ordering::Relaxed);
                        let _ = app.emit(
                            EVENT_CONTENT,
                            ContentSearchEvent {
                                id,
                                files: vec![file],
                                matches: running,
                                done: false,
                                cancelled: false,
                                limited: false,
                                error: None,
                            },
                        );
                        if running >= MAX_CONTENT_MATCHES {
                            return WalkState::Quit;
                        }
                    }
                    WalkState::Continue
                })
            });
            if cancel.load(Ordering::Relaxed) {
                break 'roots;
            }
            if total_matches.load(Ordering::Relaxed) >= MAX_CONTENT_MATCHES {
                limited.store(true, Ordering::Relaxed);
                break 'roots;
            }
        }
        let cancelled = cancel.load(Ordering::Relaxed);
        let total = total_matches.load(Ordering::Relaxed);
        let is_limited = limited.load(Ordering::Relaxed) || total >= MAX_CONTENT_MATCHES;
        let _ = app.emit(
            EVENT_CONTENT,
            ContentSearchEvent {
                id,
                files: Vec::new(),
                matches: total,
                done: true,
                cancelled,
                limited: is_limited,
                error: None,
            },
        );
        if let Ok(mut cancels) = cancels_map.lock() {
            cancels.remove(&id);
        }
    });

    Ok(())
}
