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

use sqlx::Row;

use super::super::model::{DbColumnInfo, DbIndexInfo, DbTableInfo};

pub async fn list_tables(pool: &SqlitePool) -> DbResult<Vec<DbTableInfo>> {
    let rows = sqlx::query(
        "SELECT name, type FROM sqlite_master \
         WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| error("读取表列表", e))?;
    let count_limit = rows.len() <= 300;
    let mut tables = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("name").map_err(|e| error("读取表列表", e.into()))?;
        let kind: String = row.try_get("type").map_err(|e| error("读取表列表", e.into()))?;
        let column_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM pragma_table_info(?)",
        )
        .bind(&name)
        .fetch_one(pool)
        .await
        .ok();
        let estimated_rows = if count_limit && kind == "table" {
            let sql = format!("SELECT COUNT(*) FROM {}", quote_ident(&name));
            sqlx::query_scalar::<_, i64>(&sql)
                .fetch_one(pool)
                .await
                .ok()
        } else {
            None
        };
        tables.push(DbTableInfo {
            schema: "main".to_string(),
            name,
            kind: if kind == "view" { "view".into() } else { "table".into() },
            column_count,
            estimated_rows,
        });
    }
    Ok(tables)
}

pub async fn list_columns(
    pool: &SqlitePool,
    _schema: &str,
    table: &str,
) -> DbResult<Vec<DbColumnInfo>> {
    let rows = sqlx::query(
        "SELECT name, type, \"notnull\" AS notnull_flag, CAST(dflt_value AS TEXT) AS default_value, pk \
         FROM pragma_table_info(?) ORDER BY cid",
    )
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| error("读取列信息", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("name").map_err(|e| error("读取列信息", e.into()))?;
        let data_type: Option<String> = row.try_get("type").ok();
        let not_null: i64 = row.try_get("notnull_flag").unwrap_or(0);
        let pk: i64 = row.try_get("pk").unwrap_or(0);
        let default_value: Option<String> = row.try_get("default_value").ok();
        out.push(DbColumnInfo {
            name,
            data_type: data_type
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "ANY".to_string()),
            nullable: not_null == 0,
            primary_key: pk != 0,
            default_value,
        });
    }
    Ok(out)
}

pub async fn list_indexes(
    pool: &SqlitePool,
    _schema: &str,
    table: &str,
) -> DbResult<Vec<DbIndexInfo>> {
    let rows = sqlx::query(
        "SELECT name, \"unique\" AS is_unique, origin FROM pragma_index_list(?) ORDER BY seq",
    )
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| error("读取索引信息", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let origin: String = row.try_get("origin").unwrap_or_default();
        if origin == "pk" {
            continue;
        }
        let name: String = row.try_get("name").map_err(|e| error("读取索引信息", e.into()))?;
        let unique: i64 = row.try_get("is_unique").unwrap_or(0);
        let cols = sqlx::query_scalar::<_, String>(
            "SELECT name FROM pragma_index_info(?) ORDER BY seqno",
        )
        .bind(&name)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
        out.push(DbIndexInfo {
            name,
            unique: unique != 0,
            columns: cols,
        });
    }
    Ok(out)
}
