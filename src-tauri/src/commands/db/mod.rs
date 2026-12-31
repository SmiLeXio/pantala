mod config;
mod driver;
pub(crate) mod edit;
mod import;
mod model;
mod secret;
mod session;
mod sqlclass;

use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::{Manager, State};

pub use model::*;
pub use session::DbState;

use crate::commands::error::AppError;
use driver::DbPool;
use session::Session;

/// Build a transient connection object from the form input for `db_test_connection`.
fn connection_from_input(input: &DbConnectionInput) -> DbConnection {
    DbConnection {
        id: input.id.clone(),
        name: input.name.clone(),
        kind: input.kind,
        host: input.host.clone(),
        port: input.port.or_else(|| input.kind.default_port()),
        database: input.database.clone(),
        user: input.user.clone(),
        ssl: input.ssl,
        ssl_ca_path: input.ssl_ca_path.clone(),
        file_path: input.file_path.clone(),
        read_only: input.read_only,
        color: input.color.clone(),
        note: input.note.clone(),
        source: input.source.clone(),
        has_password: false,
        password_required: false,
        created_at: 0,
        updated_at: 0,
    }
}

#[tauri::command]
pub async fn db_connections_load(app: tauri::AppHandle) -> Result<Vec<DbConnection>, AppError> {
    config::load_connections(&app)
}

#[tauri::command]
pub async fn db_connection_save(
    app: tauri::AppHandle,
    input: DbConnectionInput,
) -> Result<DbConnection, AppError> {
    let saved = config::save_connection(&app, input)?;
    // Apply read-only changes to already-open pools of this connection immediately.
    let state = app.state::<DbState>();
    for session in state.sessions.lock().unwrap().values() {
        if session.connection_id == saved.id {
            session.set_read_only(saved.read_only);
        }
    }
    Ok(saved)
}

#[tauri::command]
pub async fn db_connection_delete(app: tauri::AppHandle, id: String) -> Result<(), AppError> {
    config::delete_connection(&app, &id)
}

/// Scan other desktop database tools on this machine for connection parameters.
/// Only non-secret fields are read; passwords are never accessed or decrypted.
#[tauri::command]
pub async fn db_scan_local_connections() -> Result<ImportScanResult, AppError> {
    tauri::async_runtime::spawn_blocking(import::scan)
        .await
        .map_err(|e| AppError::new("DB.IMPORT_SCAN", format!("扫描本机连接失败：{}", e)))
}

#[tauri::command]
pub async fn db_test_connection(
    app: tauri::AppHandle,
    input: DbConnectionInput,
) -> Result<DbTestResult, AppError> {
    let started = Instant::now();
    let conn = connection_from_input(&input);
    let password = match input.password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ if !input.id.is_empty() => secret::get_password(&input.id).ok().flatten(),
        _ => None,
    };
    let result = match driver::connect(&conn, password.as_deref(), None).await {
        Ok(pool) => {
            let version = pool.server_version().await;
            match driver::ping(&pool).await {
                Ok(()) => DbTestResult {
                    ok: true,
                    message: "连接成功".to_string(),
                    server_version: version,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                },
                Err(e) => DbTestResult {
                    ok: false,
                    message: e.message,
                    server_version: version,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                },
            }
        }
        Err(e) => DbTestResult {
            ok: false,
            message: match e.detail {
                Some(detail) if !detail.is_empty() && detail != e.message => {
                    format!("{}：{}", e.message, detail)
                }
                _ => e.message,
            },
            server_version: None,
            elapsed_ms: started.elapsed().as_millis() as u64,
        },
    };
    // `pool` is dropped at the end of the match above; sqlx closes idle connections on drop.
    drop(app);
    Ok(result)
}

#[tauri::command]
pub async fn db_open_session(
    app: tauri::AppHandle,
    connection_id: String,
    database: Option<String>,
) -> Result<DbSessionInfo, AppError> {
    let conn = config::find_connection(&app, &connection_id)?;
    let requested_db = database
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            if conn.kind == DbKind::Sqlite {
                Some("main".to_string())
            } else {
                conn.database.clone()
            }
        });

    {
        let state = app.state::<DbState>();
        let existing = {
            let sessions = state.sessions.lock().unwrap();
            sessions
                .values()
                .find(|s| s.connection_id == connection_id && s.database == requested_db)
                .cloned()
        };
        if let Some(session) = existing {
            session.touch();
            session::ensure_cleanup_task(&app);
            return Ok(session.info());
        }
    }

    let password = match secret::get_password(&connection_id) {
        Ok(pw) => pw,
        Err(_) => None,
    };
    let pool: DbPool =
        driver::connect(&conn, password.as_deref(), requested_db.as_deref()).await?;
    let version = pool.server_version().await;
    let state = app.state::<DbState>();
    let id = uuid::Uuid::new_v4().to_string();
    let session = Arc::new(Session {
        id: id.clone(),
        connection_id,
        kind: conn.kind,
        database: requested_db,
        server_version: version,
        read_only: std::sync::atomic::AtomicBool::new(conn.read_only),
        pool,
        last_used: std::sync::atomic::AtomicU64::new(session::now_secs()),
    });
    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, session.clone());
    session::ensure_cleanup_task(&app);
    Ok(session.info())
}

#[tauri::command]
pub async fn db_disconnect(state: State<'_, DbState>, session_id: String) -> Result<(), AppError> {
    if let Some(session) = state.remove(&session_id) {
        session.pool.close().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn db_list_databases(
    state: State<'_, DbState>,
    session_id: String,
) -> Result<Vec<String>, AppError> {
    let session = state.get(&session_id)?;
    session.pool.list_databases().await
}

#[tauri::command]
pub async fn db_list_tables(
    state: State<'_, DbState>,
    session_id: String,
) -> Result<Vec<DbTableInfo>, AppError> {
    let session = state.get(&session_id)?;
    session.pool.list_tables(session.database.as_deref()).await
}

#[tauri::command]
pub async fn db_list_columns(
    state: State<'_, DbState>,
    session_id: String,
    schema: String,
    table: String,
) -> Result<Vec<DbColumnInfo>, AppError> {
    let session = state.get(&session_id)?;
    session
        .pool
        .list_columns(session.database.as_deref(), &schema, &table)
        .await
}

#[tauri::command]
pub async fn db_list_indexes(
    state: State<'_, DbState>,
    session_id: String,
    schema: String,
    table: String,
) -> Result<Vec<DbIndexInfo>, AppError> {
    let session = state.get(&session_id)?;
    session
        .pool
        .list_indexes(session.database.as_deref(), &schema, &table)
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn db_table_data(
    state: State<'_, DbState>,
    session_id: String,
    schema: String,
    table: String,
    limit: usize,
    offset: usize,
    order_by: Option<String>,
    order_dir: Option<String>,
    filter_column: Option<String>,
    filter_value: Option<String>,
) -> Result<DbPageResult, AppError> {
    let session = state.get(&session_id)?;
    session
        .pool
        .table_data(
            session.database.as_deref(),
            &schema,
            &table,
            limit,
            offset,
            order_by.as_deref(),
            order_dir.as_deref(),
            filter_column.as_deref(),
            filter_value.as_deref(),
        )
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn db_table_save(
    state: State<'_, DbState>,
    session_id: String,
    schema: String,
    table: String,
    updates: Vec<DbRowUpdate>,
    deletes: Vec<Vec<serde_json::Value>>,
    allow_write: Option<bool>,
) -> Result<DbSaveResult, AppError> {
    let session = state.get(&session_id)?;
    if session.is_read_only() {
        return Err(AppError::new(
            "DB.READ_ONLY",
            "当前连接为只读模式，已拒绝保存更改",
        ));
    }
    if !allow_write.unwrap_or(false) {
        return Err(AppError::new(
            "DB.READ_ONLY",
            "只读模式已开启：拒绝保存更改，可在设置中开启「允许数据库写操作」后重试",
        ));
    }
    if updates.is_empty() && deletes.is_empty() {
        return Ok(DbSaveResult {
            updated_rows: 0,
            updated_cells: 0,
            deleted_rows: 0,
            elapsed_ms: 0,
        });
    }
    session
        .pool
        .apply_table_changes(
            session.database.as_deref(),
            &schema,
            &table,
            &updates,
            &deletes,
        )
        .await
}

#[tauri::command]
pub async fn db_execute(
    state: State<'_, DbState>,
    session_id: String,
    query_id: String,
    sql: String,
    max_rows: Option<usize>,
    timeout_ms: Option<u64>,
    allow_write: Option<bool>,
) -> Result<QueryResult, AppError> {
    let session = state.get(&session_id)?;
    let sql_trim = sql.trim();
    if sql_trim.is_empty() {
        return Err(AppError::new("DB.EMPTY_SQL", "SQL 语句为空"));
    }
    if sqlclass::is_write_statement(sql_trim) {
        if session.is_read_only() {
            return Err(AppError::new(
                "DB.READ_ONLY",
                "当前连接为只读模式，已拒绝执行写操作",
            ));
        }
        if !allow_write.unwrap_or(false) {
            return Err(AppError::new(
                "DB.READ_ONLY",
                "只读模式已开启：拒绝执行写操作，可在设置中开启「允许数据库写操作」后重试",
            ));
        }
    }
    let max_rows = max_rows.unwrap_or(1000).clamp(1, 100_000);
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(30_000).clamp(1_000, 600_000));
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    state.queries.lock().unwrap().insert(query_id.clone(), tx);
    let pool = session.pool.clone();
    pool.reset_cancel();
    let is_sqlite = matches!(pool, DbPool::Sqlite { .. });

    let result = {
        let fut = pool.execute(sql_trim, max_rows);
        tokio::pin!(fut);
        tokio::select! {
            res = &mut fut => res,
            _ = rx => {
                pool.request_cancel();
                if is_sqlite {
                    let _ = tokio::time::timeout(Duration::from_secs(2), &mut fut).await;
                }
                Err(AppError::new("DB.CANCELLED", "查询已取消"))
            }
            _ = tokio::time::sleep(timeout) => {
                pool.request_cancel();
                if is_sqlite {
                    let _ = tokio::time::timeout(Duration::from_secs(2), &mut fut).await;
                }
                Err(AppError::new(
                    "DB.TIMEOUT",
                    format!("查询超时（超过 {} 秒），已取消执行", timeout.as_secs()),
                ))
            }
        }
    };
    if is_sqlite {
        pool.reset_cancel();
    }
    state.queries.lock().unwrap().remove(&query_id);
    result
}

#[tauri::command]
pub async fn db_cancel_query(state: State<'_, DbState>, query_id: String) -> Result<(), AppError> {
    if let Some(tx) = state.queries.lock().unwrap().remove(&query_id) {
        let _ = tx.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn db_history_load(app: tauri::AppHandle) -> Result<Vec<QueryHistoryEntry>, AppError> {
    config::load_history(&app)
}

#[tauri::command]
pub async fn db_history_save(
    app: tauri::AppHandle,
    entries: Vec<QueryHistoryEntry>,
) -> Result<(), AppError> {
    config::save_history(&app, entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_input_defaults_ports_by_kind() {
        let input = DbConnectionInput {
            id: "1".into(),
            name: "n".into(),
            kind: DbKind::Mysql,
            host: Some("localhost".into()),
            port: None,
            database: None,
            user: None,
            ssl: false,
            ssl_ca_path: None,
            file_path: None,
            read_only: false,
            color: None,
            note: None,
            source: None,
            password: None,
            clear_password: false,
        };
        let conn = connection_from_input(&input);
        assert_eq!(conn.port, Some(3306));
    }
}
