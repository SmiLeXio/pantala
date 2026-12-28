use sqlx::postgres::PgPool;

use super::super::model::{DbKind, DbResult};
use super::err;

pub fn kind() -> DbKind {
    DbKind::Postgres
}

pub async fn list_databases(pool: &PgPool) -> DbResult<Vec<String>> {
    let names = sqlx::query_scalar::<_, String>(
        "SELECT datname FROM pg_database WHERE datistemplate = false AND datallowconn = true ORDER BY datname",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取数据库列表", e))?;
    Ok(names)
}

pub fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}
