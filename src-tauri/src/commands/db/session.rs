use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::Manager;

use super::driver::DbPool;
use super::model::{DbKind, DbResult, DbSessionInfo};
use crate::commands::error::AppError;

pub const IDLE_TIMEOUT_SECS: u64 = 5 * 60;

pub struct Session {
    pub id: String,
    pub connection_id: String,
    pub kind: DbKind,
    pub database: Option<String>,
    pub server_version: Option<String>,
    pub read_only: AtomicBool,
    pub pool: DbPool,
    pub last_used: AtomicU64,
}

impl Session {
    pub fn touch(&self) {
        self.last_used.store(now_secs(), Ordering::Relaxed);
    }

    pub fn is_read_only(&self) -> bool {
        self.read_only.load(Ordering::Acquire)
    }

    pub fn set_read_only(&self, value: bool) {
        self.read_only.store(value, Ordering::Release);
    }

    pub fn info(&self) -> DbSessionInfo {
        DbSessionInfo {
            session_id: self.id.clone(),
            connection_id: self.connection_id.clone(),
            kind: self.kind,
            database: self.database.clone(),
            server_version: self.server_version.clone(),
            read_only: self.is_read_only(),
        }
    }
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Default)]
pub struct DbState {
    pub sessions: Mutex<HashMap<String, Arc<Session>>>,
    cleanup_running: AtomicBool,
    /// Query cancellation channels keyed by frontend-generated query id.
    pub queries: Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
}

impl DbState {
    pub fn get(&self, session_id: &str) -> DbResult<Arc<Session>> {
        let session = {
            let sessions = self.sessions.lock().unwrap();
            sessions
                .get(session_id)
                .cloned()
                .ok_or_else(|| AppError::new("DB.NO_SESSION", "数据库会话已关闭，请重新打开连接"))?
        };
        session.touch();
        Ok(session)
    }

    pub fn remove(&self, session_id: &str) -> Option<Arc<Session>> {
        self.sessions.lock().unwrap().remove(session_id)
    }
}

/// Starts the idle-reaper loop only after the first session exists. It exits once no
/// sessions remain, so an app that never opens a database runs zero background tasks.
pub fn ensure_cleanup_task(app: &tauri::AppHandle) {
    let state = app.state::<DbState>();
    if state.cleanup_running.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let state = handle.state::<DbState>();
            let now = now_secs();
            let expired: Vec<Arc<Session>> = {
                let mut sessions = state.sessions.lock().unwrap();
                let ids: Vec<String> = sessions
                    .iter()
                    .filter(|(_, s)| {
                        now.saturating_sub(s.last_used.load(Ordering::Relaxed)) >= IDLE_TIMEOUT_SECS
                    })
                    .map(|(id, _)| id.clone())
                    .collect();
                ids.into_iter().filter_map(|id| sessions.remove(&id)).collect()
            };
            for session in expired {
                session.pool.close().await;
            }
            {
                let sessions = state.sessions.lock().unwrap();
                if sessions.is_empty() {
                    state.cleanup_running.store(false, Ordering::SeqCst);
                    break;
                }
            }
        }
    });
}
