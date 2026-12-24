use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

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
