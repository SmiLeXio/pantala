use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use notify::event::ModifyKind;
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use super::error::AppError;

pub const EVENT_CHANGE: &str = "fs://change";
/// Coalesce filesystem events for this long before notifying the frontend.
const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WatchChange {
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FsChangePayload {
    changes: Vec<WatchChange>,
}

struct WatcherInner {
    watcher: RecommendedWatcher,
    watched: HashSet<PathBuf>,
}

pub struct WatchState {
    inner: Mutex<Option<WatcherInner>>,
    tx: Sender<notify::Result<Event>>,
}

impl WatchState {
    /// Spawns the debounce worker; the OS watcher is created lazily on first use.
    pub fn new(app: AppHandle) -> Self {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || debounce_worker(app, rx));
        Self {
            inner: Mutex::new(None),
            tx,
        }
    }
}

/// Event kind priority when merging multiple events for the same path inside one window.
fn kind_priority(kind: &str) -> u8 {
    match kind {
        "remove" => 4,
        "rename" => 3,
        "create" => 2,
        "modify" => 1,
        _ => 0,
    }
}

fn priority_kind(priority: u8) -> &'static str {
    match priority {
        4 => "remove",
        3 => "rename",
        2 => "create",
        1 => "modify",
        _ => "other",
    }
}

/// Turn a notify event into (path, kind) pairs. Access events are ignored because our own reads
/// would otherwise cause feedback loops.
fn classify(event: &Event) -> Vec<(PathBuf, &'static str)> {
    let kind = match event.kind {
        EventKind::Access(_) => return Vec::new(),
        EventKind::Create(_) => "create",
        EventKind::Remove(_) => "remove",
        EventKind::Modify(ModifyKind::Name(_)) => "rename",
        EventKind::Modify(_) => "modify",
        _ => "other",
    };
    event
        .paths
        .iter()
        .filter(|p| !p.components().any(|c| c.as_os_str() == ".git"))
        .cloned()
        .map(|p| (p, kind))
        .collect()
}

fn debounce_worker(app: AppHandle, rx: Receiver<notify::Result<Event>>) {
    let mut pending: BTreeMap<PathBuf, u8> = BTreeMap::new();
    let mut deadline: Option<Instant> = None;

    loop {
        let timeout = match deadline {
            Some(d) => d.saturating_duration_since(Instant::now()),
            None => Duration::from_secs(3600),
        };
        match rx.recv_timeout(timeout) {
            Ok(Ok(event)) => {
                let mut changed = false;
                for (path, kind) in classify(&event) {
                    let priority = kind_priority(kind);
                    let slot = pending.entry(path).or_insert(0);
                    if priority > *slot {
                        *slot = priority;
                    }
                    changed = true;
                }
                if changed && deadline.is_none() {
                    deadline = Some(Instant::now() + DEBOUNCE);
                }
            }
            Ok(Err(_)) => {}
            Err(RecvTimeoutError::Timeout) => {
                if let Some(d) = deadline {
                    if Instant::now() >= d {
                        let changes: Vec<WatchChange> = pending
                            .iter()
                            .map(|(path, priority)| WatchChange {
                                path: path.to_string_lossy().into_owned(),
                                kind: priority_kind(*priority).to_string(),
                            })
                            .collect();
                        pending.clear();
                        deadline = None;
                        if !pending.is_empty() || !changes.is_empty() {
                            let _ = app.emit(EVENT_CHANGE, FsChangePayload { changes });
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn configure_watcher(state: &WatchState) -> Result<(), AppError> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| AppError::new("WATCH.STATE", "文件监听状态不可用"))?;
    if guard.is_some() {
        return Ok(());
    }
    let tx = state.tx.clone();
    let watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| {
            let _ = tx.send(res);
        },
        Config::default(),
    )
    .map_err(|e| AppError {
        code: "WATCH.INIT".to_string(),
        message: "初始化文件监听失败".to_string(),
        detail: Some(e.to_string()),
    })?;
    *guard = Some(WatcherInner {
        watcher,
        watched: HashSet::new(),
    });
    Ok(())
}

/// Replace all watched roots. Each root is watched non-recursively; expanded subdirectories are
/// added individually via `watch_dir`, so ignored trees like node_modules are never watched.
#[tauri::command]
pub fn set_watch_roots(roots: Vec<String>, state: State<'_, WatchState>) -> Result<(), AppError> {
    configure_watcher(&state)?;
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| AppError::new("WATCH.STATE", "文件监听状态不可用"))?;
    let Some(inner) = guard.as_mut() else {
        return Ok(());
    };
    let old: Vec<PathBuf> = inner.watched.drain().collect();
    for path in old {
        let _ = inner.watcher.unwatch(&path);
    }
    for root in roots {
        let path = PathBuf::from(root);
        if !path.is_dir() {
            continue;
        }
        if inner.watcher.watch(&path, RecursiveMode::NonRecursive).is_ok() {
            inner.watched.insert(path);
        }
    }
    Ok(())
}

/// Start watching a single directory (non-recursive).
#[tauri::command]
pub fn watch_dir(path: String, state: State<'_, WatchState>) -> Result<(), AppError> {
    configure_watcher(&state)?;
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| AppError::new("WATCH.STATE", "文件监听状态不可用"))?;
    let Some(inner) = guard.as_mut() else {
        return Ok(());
    };
    let dir = PathBuf::from(path);
    if inner.watched.contains(&dir) {
        return Ok(());
    }
    if !dir.is_dir() {
        return Ok(());
    }
    inner
        .watcher
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| AppError {
            code: "WATCH.FAILED".to_string(),
            message: format!("无法监听目录：{}", dir.display()),
            detail: Some(e.to_string()),
        })?;
    inner.watched.insert(dir);
    Ok(())
}

/// Stop watching a single directory.
#[tauri::command]
pub fn unwatch_dir(path: String, state: State<'_, WatchState>) -> Result<(), AppError> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| AppError::new("WATCH.STATE", "文件监听状态不可用"))?;
    let Some(inner) = guard.as_mut() else {
        return Ok(());
    };
    let dir = PathBuf::from(path);
    if inner.watched.remove(&dir) {
        let _ = inner.watcher.unwatch(&dir);
    }
    Ok(())
}
