use sqlx::mysql::MySqlPool;

use super::super::model::{DbKind, DbResult};
use super::err;

pub fn kind() -> DbKind {
    DbKind::Mysql
}

pub async fn list_databases(pool: &MySqlPool) -> DbResult<Vec<String>> {
    let names = sqlx::query_scalar::<_, String>("SHOW DATABASES")
        .fetch_all(pool)
        .await
        .map_err(|e| err("读取数据库列表", e))?;
    Ok(names)
}

pub fn quote_ident(ident: &str) -> String {
    format!("`{}`", ident.replace('`', "``"))
}
