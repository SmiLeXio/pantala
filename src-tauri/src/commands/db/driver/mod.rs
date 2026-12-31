use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use sqlx::mysql::{MySqlConnectOptions, MySqlPool, MySqlPoolOptions, MySqlSslMode};
use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions, PgSslMode};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use sqlx::{Connection};

use super::model::{
    DbConnection, DbKind, DbPageResult, DbResult, DbRowUpdate, DbSaveResult, QueryResult,
};
use crate::commands::error::AppError;

pub mod convert;
pub mod mysql;
pub mod postgres;
pub mod sqlite;

#[derive(Clone)]
pub enum DbPool {
    MySql(MySqlPool),
    Postgres(PgPool),
    Sqlite {
        pool: SqlitePool,
        interrupt: Arc<AtomicBool>,
    },
}

impl DbPool {
    pub async fn close(&self) {
        match self {
            DbPool::MySql(pool) => pool.close().await,
            DbPool::Postgres(pool) => pool.close().await,
            DbPool::Sqlite { pool, .. } => pool.close().await,
        }
    }

    /// Signal a running query to stop. SQLite uses a progress handler installed on
    /// each pooled connection; network databases are cancelled by dropping the
    /// in-flight future at the command layer.
    pub fn request_cancel(&self) {
        if let DbPool::Sqlite { interrupt, .. } = self {
            interrupt.store(true, Ordering::SeqCst);
        }
    }

    /// Clear a previous SQLite interrupt before starting the next query. Only called
    /// after the interrupted future has finished unwinding, so no other query can
    /// observe the flag in between.
    pub fn reset_cancel(&self) {
        if let DbPool::Sqlite { interrupt, .. } = self {
            interrupt.store(false, Ordering::SeqCst);
        }
    }

    pub async fn execute(&self, sql: &str, max_rows: usize) -> DbResult<QueryResult> {
        match self {
            DbPool::MySql(pool) => mysql::execute(pool, sql, max_rows).await,
            DbPool::Postgres(pool) => postgres::execute(pool, sql, max_rows).await,
            DbPool::Sqlite { pool, .. } => sqlite::execute(pool, sql, max_rows).await,
        }
    }

    pub async fn server_version(&self) -> Option<String> {
        match self {
            DbPool::MySql(pool) => {
                sqlx::query_scalar::<_, String>("SELECT VERSION()")
                    .fetch_one(pool)
                    .await
                    .ok()
            }
            DbPool::Postgres(pool) => {
                sqlx::query_scalar::<_, String>("SHOW server_version")
                    .fetch_one(pool)
                    .await
                    .ok()
            }
            DbPool::Sqlite { pool, .. } => {
                sqlx::query_scalar::<_, String>("SELECT sqlite_version()")
                    .fetch_one(pool)
                    .await
                    .ok()
            }
        }
    }

    pub async fn list_databases(&self) -> DbResult<Vec<String>> {
        match self {
            DbPool::MySql(pool) => mysql::list_databases(pool).await,
            DbPool::Postgres(pool) => postgres::list_databases(pool).await,
            DbPool::Sqlite { pool, .. } => sqlite::list_databases(pool).await,
        }
    }

    pub async fn list_tables(&self, database: Option<&str>) -> DbResult<Vec<super::model::DbTableInfo>> {
        match self {
            DbPool::MySql(pool) => mysql::list_tables(pool, database).await,
            DbPool::Postgres(pool) => postgres::list_tables(pool, database).await,
            DbPool::Sqlite { pool, .. } => sqlite::list_tables(pool).await,
        }
    }

    pub async fn list_columns(
        &self,
        database: Option<&str>,
        schema: &str,
        table: &str,
    ) -> DbResult<Vec<super::model::DbColumnInfo>> {
        match self {
            DbPool::MySql(pool) => {
                let db = database.ok_or_else(|| AppError::new("DB.NO_DATABASE", "请先选择数据库"))?;
                mysql::list_columns(pool, db, table).await
            }
            DbPool::Postgres(pool) => postgres::list_columns(pool, schema, table).await,
            DbPool::Sqlite { pool, .. } => sqlite::list_columns(pool, schema, table).await,
        }
    }

    pub async fn list_indexes(
        &self,
        database: Option<&str>,
        schema: &str,
        table: &str,
    ) -> DbResult<Vec<super::model::DbIndexInfo>> {
        match self {
            DbPool::MySql(pool) => {
                let db = database.ok_or_else(|| AppError::new("DB.NO_DATABASE", "请先选择数据库"))?;
                mysql::list_indexes(pool, db, table).await
            }
            DbPool::Postgres(pool) => postgres::list_indexes(pool, schema, table).await,
            DbPool::Sqlite { pool, .. } => sqlite::list_indexes(pool, schema, table).await,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn table_data(
        &self,
        database: Option<&str>,
        schema: &str,
        table: &str,
        limit: usize,
        offset: usize,
        order_by: Option<&str>,
        order_dir: Option<&str>,
        filter_column: Option<&str>,
        filter_value: Option<&str>,
    ) -> DbResult<DbPageResult> {
        match self {
            DbPool::MySql(pool) => {
                let db = database.ok_or_else(|| AppError::new("DB.NO_DATABASE", "请先选择数据库"))?;
                mysql::table_data(pool, db, table, limit, offset, order_by, order_dir, filter_column, filter_value).await
            }
            DbPool::Postgres(pool) => {
                postgres::table_data(pool, schema, table, limit, offset, order_by, order_dir, filter_column, filter_value).await
            }
            DbPool::Sqlite { pool, .. } => {
                sqlite::table_data(pool, schema, table, limit, offset, order_by, order_dir, filter_column, filter_value).await
            }
        }
    }

    /// Apply pending cell updates and row deletions in a single transaction.
    #[allow(clippy::too_many_arguments)]
    pub async fn apply_table_changes(
        &self,
        database: Option<&str>,
        schema: &str,
        table: &str,
        updates: &[DbRowUpdate],
        deletes: &[Vec<serde_json::Value>],
    ) -> DbResult<DbSaveResult> {
        match self {
            DbPool::MySql(pool) => {
                let db = database.ok_or_else(|| AppError::new("DB.NO_DATABASE", "请先选择数据库"))?;
                mysql::apply_table_changes(pool, db, table, updates, deletes).await
            }
            DbPool::Postgres(pool) => {
                postgres::apply_table_changes(pool, schema, table, updates, deletes).await
            }
            DbPool::Sqlite { pool, .. } => {
                sqlite::apply_table_changes(pool, schema, table, updates, deletes).await
            }
        }
    }
}

pub fn err(action: &str, e: impl std::fmt::Display) -> AppError {
    AppError::new("DB.CONNECT", format!("{}失败", action)).with_detail(e.to_string())
}

pub async fn connect(
    conn: &DbConnection,
    password: Option<&str>,
    database_override: Option<&str>,
) -> DbResult<DbPool> {
    let timeout = Duration::from_secs(10);
    match conn.kind {
        DbKind::Sqlite => {
            let path = conn
                .file_path
                .as_deref()
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .ok_or_else(|| AppError::new("DB.INVALID", "SQLite 连接缺少数据库文件路径"))?;
            if !std::path::Path::new(path).exists() {
                return Err(AppError::new(
                    "DB.CONNECT",
                    format!("SQLite 数据库文件不存在：{}", path),
                ));
            }
            let mut options = SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false)
                .foreign_keys(true)
                .busy_timeout(Duration::from_secs(5));
            if conn.read_only {
                options = options.read_only(true);
            }
            let interrupt = Arc::new(AtomicBool::new(false));
            let interrupt_for_hook = interrupt.clone();
            // SQLite 单连接串行执行，避免长查询占满池后又互锁。
            SqlitePoolOptions::new()
                .max_connections(1)
                .acquire_timeout(timeout)
                .after_connect(move |conn, _meta| {
                    let interrupt = interrupt_for_hook.clone();
                    Box::pin(async move {
                        let mut handle = conn.lock_handle().await?;
                        // Returning `false` from the progress callback interrupts the
                        // running statement, which is how cancel/timeout stop long queries.
                        handle.set_progress_handler(1000, move || {
                            !interrupt.load(Ordering::Relaxed)
                        });
                        Ok(())
                    })
                })
                .connect_with(options)
                .await
                .map(|pool| DbPool::Sqlite { pool, interrupt })
                .map_err(|e| err("连接 SQLite", e))
        }
        DbKind::Mysql => {
            let mut options = MySqlConnectOptions::new();
            if let Some(host) = conn.host.as_deref().filter(|s| !s.is_empty()) {
                options = options.host(host);
            }
            options = options.port(conn.port.unwrap_or(3306));
            if let Some(user) = conn.user.as_deref().filter(|s| !s.is_empty()) {
                options = options.username(user);
            }
            if let Some(password) = password.filter(|p| !p.is_empty()) {
                options = options.password(password);
            }
            let database = database_override
                .or(conn.database.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(db) = database {
                options = options.database(db);
            }
            options = if conn.ssl {
                if let Some(ca) = conn.ssl_ca_path.as_deref().filter(|s| !s.is_empty()) {
                    options
                        .ssl_mode(MySqlSslMode::VerifyCa)
                        .ssl_ca(ca)
                } else {
                    options.ssl_mode(MySqlSslMode::Required)
                }
            } else {
                options.ssl_mode(MySqlSslMode::Disabled)
            };
            MySqlPoolOptions::new()
                .max_connections(4)
                .acquire_timeout(timeout)
                .connect_with(options)
                .await
                .map(DbPool::MySql)
                .map_err(|e| err("连接 MySQL", e))
        }
        DbKind::Postgres => {
            // Prefer a rustls-backed options builder; connect_with handles TLS negotiation.
            let mut options = PgConnectOptions::new()
                .host(conn.host.as_deref().filter(|s| !s.is_empty()).unwrap_or("localhost"))
                .port(conn.port.unwrap_or(5432));
            if let Some(user) = conn.user.as_deref().filter(|s| !s.is_empty()) {
                options = options.username(user);
            }
            if let Some(password) = password.filter(|p| !p.is_empty()) {
                options = options.password(password);
            }
            let database = database_override
                .or(conn.database.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(db) = database {
                options = options.database(db);
            }
            options = if conn.ssl {
                if let Some(ca) = conn.ssl_ca_path.as_deref().filter(|s| !s.is_empty()) {
                    options
                        .ssl_mode(PgSslMode::VerifyCa)
                        .ssl_root_cert(ca)
                } else {
                    options.ssl_mode(PgSslMode::Require)
                }
            } else {
                options.ssl_mode(PgSslMode::Disable)
            };
            PgPoolOptions::new()
                .max_connections(4)
                .acquire_timeout(timeout)
                .connect_with(options)
                .await
                .map(DbPool::Postgres)
                .map_err(|e| err("连接 PostgreSQL", e))
        }
    }
}

/// Small raw connectivity probe used by `db_test_connection`.
pub async fn ping(pool: &DbPool) -> DbResult<()> {
    match pool {
        DbPool::MySql(pool) => {
            let mut conn = pool.acquire().await.map_err(|e| err("连接 MySQL", e))?;
            conn.ping().await.map_err(|e| err("连接 MySQL", e))
        }
        DbPool::Postgres(pool) => {
            let mut conn = pool.acquire().await.map_err(|e| err("连接 PostgreSQL", e))?;
            conn.ping().await.map_err(|e| err("连接 PostgreSQL", e))
        }
        DbPool::Sqlite { pool, .. } => {
            sqlx::query("SELECT 1")
                .execute(pool)
                .await
                .map(|_| ())
                .map_err(|e| err("连接 SQLite", e))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::db::model::DbConnection;

    fn temp_sqlite_path(tag: &str) -> std::path::PathBuf {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "pantala-db-test-{}-{}.sqlite",
            tag,
            uuid::Uuid::new_v4()
        ));
        path
    }

    #[test]
    fn sqlite_connect_ping_and_list_databases() {
        tauri::async_runtime::block_on(async {
            let path = temp_sqlite_path("d0");
            let options = SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .expect("create test sqlite file");
            sqlx::query("CREATE TABLE demo (id INTEGER PRIMARY KEY, name TEXT)")
                .execute(&pool)
                .await
                .unwrap();
            pool.close().await;

            let conn = DbConnection {
                id: "test-sqlite".into(),
                name: "test".into(),
                kind: DbKind::Sqlite,
                host: None,
                port: None,
                database: None,
                user: None,
                ssl: false,
                ssl_ca_path: None,
                file_path: Some(path.to_string_lossy().into_owned()),
                read_only: false,
                color: None,
                note: None,
                source: None,
                has_password: false,
                password_required: false,
                created_at: 0,
                updated_at: 0,
            };
            let pool = connect(&conn, None, None).await.expect("connect sqlite");
            ping(&pool).await.expect("ping sqlite");
            assert!(pool.server_version().await.is_some());
            assert_eq!(pool.list_databases().await.unwrap(), vec!["main".to_string()]);
            pool.close().await;
            let _ = std::fs::remove_file(path);
        });
    }

    #[test]
    fn sqlite_missing_file_is_a_clear_error() {
        tauri::async_runtime::block_on(async {
            let path = temp_sqlite_path("missing");
            let conn = DbConnection {
                id: "test-sqlite".into(),
                name: "test".into(),
                kind: DbKind::Sqlite,
                host: None,
                port: None,
                database: None,
                user: None,
                ssl: false,
                ssl_ca_path: None,
                file_path: Some(path.to_string_lossy().into_owned()),
                read_only: false,
                color: None,
                note: None,
                source: None,
                has_password: false,
                password_required: false,
                created_at: 0,
                updated_at: 0,
            };
            let err = match connect(&conn, None, None).await {
                Ok(_) => panic!("expected missing file error"),
                Err(e) => e,
            };
            assert_eq!(err.code, "DB.CONNECT");
            assert!(err.message.contains("不存在"));
        });
    }
}
