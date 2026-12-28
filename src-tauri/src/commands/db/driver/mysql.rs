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

use sqlx::Row;

use super::super::model::{DbColumnInfo, DbIndexInfo, DbTableInfo};

pub async fn list_tables(
    pool: &MySqlPool,
    database: Option<&str>,
) -> DbResult<Vec<DbTableInfo>> {
    let database = database
        .filter(|d| !d.trim().is_empty())
        .ok_or_else(|| crate::commands::error::AppError::new("DB.NO_DATABASE", "请先选择数据库"))?;
    let rows = sqlx::query(
        "SELECT t.TABLE_NAME AS table_name, t.TABLE_TYPE AS table_type, t.TABLE_ROWS AS table_rows, \
         (SELECT COUNT(*) FROM information_schema.COLUMNS c \
          WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME) AS column_count \
         FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA = ? ORDER BY t.TABLE_NAME",
    )
    .bind(database)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取表列表", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("table_name").map_err(|e| err("读取表列表", e))?;
        let table_type: String = row.try_get("table_type").unwrap_or_default();
        let table_rows: Option<i64> = row.try_get("table_rows").ok();
        let column_count: Option<i64> = row.try_get("column_count").ok();
        out.push(DbTableInfo {
            schema: database.to_string(),
            name,
            kind: if table_type.to_uppercase().contains("VIEW") {
                "view".into()
            } else {
                "table".into()
            },
            column_count,
            estimated_rows: table_rows,
        });
    }
    Ok(out)
}

pub async fn list_columns(
    pool: &MySqlPool,
    database: &str,
    table: &str,
) -> DbResult<Vec<DbColumnInfo>> {
    let rows = sqlx::query(
        "SELECT COLUMN_NAME AS column_name, COLUMN_TYPE AS column_type, IS_NULLABLE AS is_nullable, \
         COLUMN_KEY AS column_key, CAST(COLUMN_DEFAULT AS CHAR) AS column_default \
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
         ORDER BY ORDINAL_POSITION",
    )
    .bind(database)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取列信息", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("column_name").map_err(|e| err("读取列信息", e))?;
        let data_type: Option<String> = row.try_get("column_type").ok();
        let nullable: String = row.try_get("is_nullable").unwrap_or_else(|_| "YES".into());
        let key: Option<String> = row.try_get("column_key").ok();
        let default_value: Option<String> = row.try_get("column_default").ok();
        out.push(DbColumnInfo {
            name,
            data_type: data_type.unwrap_or_else(|| "UNKNOWN".into()),
            nullable: nullable.eq_ignore_ascii_case("YES"),
            primary_key: key.as_deref().map(|k| k.eq_ignore_ascii_case("PRI")).unwrap_or(false),
            default_value,
        });
    }
    Ok(out)
}

pub async fn list_indexes(
    pool: &MySqlPool,
    database: &str,
    table: &str,
) -> DbResult<Vec<DbIndexInfo>> {
    let rows = sqlx::query(
        "SELECT INDEX_NAME AS index_name, NON_UNIQUE AS non_unique, COLUMN_NAME AS column_name \
         FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
         ORDER BY INDEX_NAME, SEQ_IN_INDEX",
    )
    .bind(database)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取索引信息", e))?;
    let mut out: Vec<DbIndexInfo> = Vec::new();
    for row in rows {
        let name: String = row.try_get("index_name").map_err(|e| err("读取索引信息", e))?;
        let non_unique: i64 = row.try_get("non_unique").unwrap_or(1);
        let column: String = row.try_get("column_name").unwrap_or_default();
        if let Some(existing) = out.iter_mut().find(|i| i.name == name) {
            if !column.is_empty() {
                existing.columns.push(column);
            }
        } else {
            out.push(DbIndexInfo {
                name,
                unique: non_unique == 0,
                columns: if column.is_empty() { vec![] } else { vec![column] },
            });
        }
    }
    Ok(out)
}
