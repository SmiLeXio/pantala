use sqlx::sqlite::SqlitePool;

use super::super::model::{DbKind, DbResult};
use super::err;

pub fn kind() -> DbKind {
    DbKind::Sqlite
}

pub async fn list_databases(_pool: &SqlitePool) -> DbResult<Vec<String>> {
    Ok(vec!["main".to_string()])
}

pub fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

pub fn error(action: &str, e: sqlx::Error) -> crate::commands::error::AppError {
    err(action, e)
}
