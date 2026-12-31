use sqlx::sqlite::SqlitePool;

use super::super::model::DbResult;
use super::err;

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
        // Per-table storage comes from SQLite's optional dbstat virtual table.
        let size_bytes = if kind == "table" {
            sqlx::query_scalar::<_, i64>("SELECT SUM(pgsize) FROM dbstat WHERE name = ?")
                .bind(&name)
                .fetch_one(pool)
                .await
                .ok()
                .filter(|v| *v > 0)
        } else {
            None
        };
        tables.push(DbTableInfo {
            schema: "main".to_string(),
            name,
            kind: if kind == "view" { "view".into() } else { "table".into() },
            column_count,
            estimated_rows,
            size_bytes,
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

use serde_json::Value;
use sqlx::sqlite::SqliteRow;
use sqlx::{Column, Executor, TypeInfo, ValueRef};

use super::super::model::{DbPageResult, QueryColumn, QueryResult};
use super::convert::{blob_json, escape_like, int_json};

fn sqlite_value(row: &SqliteRow, idx: usize) -> Result<Value, crate::commands::error::AppError> {
    let raw = row.try_get_raw(idx).map_err(|e| error("读取查询结果", e))?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let kind = raw.type_info().name().to_uppercase();
    let value = match kind.as_str() {
        "INTEGER" => match row.try_get::<i64, _>(idx) {
            Ok(v) => int_json(v),
            Err(_) => match row.try_get::<f64, _>(idx) {
                Ok(v) if v.is_finite() => serde_json::json!(v),
                _ => Value::Null,
            },
        },
        "REAL" | "FLOAT" | "DOUBLE" | "NUMERIC" => match row.try_get::<f64, _>(idx) {
            Ok(v) if v.is_finite() => serde_json::json!(v),
            _ => match row.try_get::<i64, _>(idx) {
                Ok(v) => int_json(v),
                Err(_) => match row.try_get::<String, _>(idx) {
                    Ok(s) => Value::String(s),
                    Err(_) => Value::Null,
                },
            },
        },
        "TEXT" => match row.try_get::<String, _>(idx) {
            Ok(s) => Value::String(s),
            Err(_) => match row.try_get::<Vec<u8>, _>(idx) {
                Ok(bytes) => blob_json(&bytes),
                Err(_) => Value::Null,
            },
        },
        "BLOB" => match row.try_get::<Vec<u8>, _>(idx) {
            Ok(bytes) => blob_json(&bytes),
            Err(_) => Value::Null,
        },
        "NULL" => Value::Null,
        _ => {
            if let Ok(s) = row.try_get::<String, _>(idx) {
                Value::String(s)
            } else if let Ok(v) = row.try_get::<i64, _>(idx) {
                int_json(v)
            } else if let Ok(v) = row.try_get::<f64, _>(idx) {
                if v.is_finite() {
                    serde_json::json!(v)
                } else {
                    Value::String(v.to_string())
                }
            } else if let Ok(bytes) = row.try_get::<Vec<u8>, _>(idx) {
                blob_json(&bytes)
            } else {
                Value::Null
            }
        }
    };
    Ok(value)
}

pub fn row_to_json(row: &SqliteRow) -> Result<Vec<Value>, crate::commands::error::AppError> {
    (0..row.len()).map(|i| sqlite_value(row, i)).collect()
}

pub async fn describe_columns(
    pool: &SqlitePool,
    sql: &str,
) -> Result<Vec<QueryColumn>, sqlx::Error> {
    let described = pool.describe(sql).await?;
    Ok(described
        .columns
        .iter()
        .map(|c| QueryColumn {
            name: c.name().to_string(),
            type_name: c.type_info().name().to_string(),
        })
        .collect())
}

pub fn columns_from_row(row: &SqliteRow) -> Vec<QueryColumn> {
    row.columns()
        .iter()
        .map(|c| QueryColumn {
            name: c.name().to_string(),
            type_name: c.type_info().name().to_string(),
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
pub async fn table_data(
    pool: &SqlitePool,
    schema: &str,
    table: &str,
    limit: usize,
    offset: usize,
    order_by: Option<&str>,
    order_dir: Option<&str>,
    filter_column: Option<&str>,
    filter_value: Option<&str>,
) -> DbResult<DbPageResult> {
    let started = std::time::Instant::now();
    let limit = limit.clamp(1, 5000);
    let qualified = if schema.trim().is_empty() || schema == "main" {
        quote_ident(table)
    } else {
        format!("{}.{}", quote_ident(schema), quote_ident(table))
    };
    let mut sql = format!("SELECT * FROM {}", qualified);
    let mut binds: Vec<String> = Vec::new();
    if let (Some(col), Some(value)) = (filter_column, filter_value) {
        if !col.trim().is_empty() {
            sql.push_str(&format!(
                " WHERE CAST({} AS TEXT) LIKE ? ESCAPE '\\'",
                quote_ident(col)
            ));
            binds.push(escape_like(value));
        }
    }
    if let Some(col) = order_by.filter(|c| !c.trim().is_empty()) {
        let dir = match order_dir.unwrap_or("asc").to_ascii_lowercase().as_str() {
            "desc" => "DESC",
            _ => "ASC",
        };
        sql.push_str(&format!(" ORDER BY {} {}", quote_ident(col), dir));
    }
    sql.push_str(" LIMIT ? OFFSET ?");
    let mut query = sqlx::query(&sql);
    for bind in &binds {
        query = query.bind(bind);
    }
    query = query.bind((limit + 1) as i64).bind(offset as i64);
    let rows = query
        .fetch_all(pool)
        .await
        .map_err(|e| error("读取表数据", e))?;
    let has_more = rows.len() > limit;
    let columns = if let Some(first) = rows.first() {
        columns_from_row(first)
    } else {
        describe_columns(pool, &sql)
            .await
            .unwrap_or_default()
    };
    let mut out_rows = Vec::with_capacity(rows.len().min(limit));
    for row in rows.iter().take(limit) {
        out_rows.push(row_to_json(row)?);
    }
    let columns_meta = list_columns(pool, schema, table).await.unwrap_or_default();
    let primary_keys = columns_meta
        .into_iter()
        .filter(|c| c.primary_key)
        .map(|c| c.name)
        .collect();
    Ok(DbPageResult {
        columns,
        rows: out_rows,
        primary_keys,
        elapsed_ms: started.elapsed().as_millis() as u64,
        has_more,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn apply_table_changes(
    pool: &SqlitePool,
    schema: &str,
    table: &str,
    updates: &[super::super::model::DbRowUpdate],
    deletes: &[Vec<Value>],
) -> DbResult<super::super::model::DbSaveResult> {
    use super::super::edit::{plan_changes, Dialect, StatementKind};
    use super::super::model::DbSaveResult;

    let started = std::time::Instant::now();
    let columns_meta = list_columns(pool, schema, table).await?;
    let qualified = if schema.trim().is_empty() || schema == "main" {
        quote_ident(table)
    } else {
        format!("{}.{}", quote_ident(schema), quote_ident(table))
    };
    let plan = plan_changes(Dialect::Sqlite, &qualified, &columns_meta, updates, deletes)?;
    if plan.statements.is_empty() {
        return Ok(DbSaveResult {
            updated_rows: 0,
            updated_cells: 0,
            deleted_rows: 0,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| crate::commands::error::AppError::new("DB.SAVE", "保存表更改失败").with_detail(e.to_string()))?;
    for stmt in &plan.statements {
        let res = sqlx::query(&stmt.sql)
            .execute(&mut *tx)
            .await
            .map_err(|e| crate::commands::error::AppError::new("DB.SAVE", "保存表更改失败").with_detail(e.to_string()))?;
        let affected = res.rows_affected();
        let label = match stmt.kind {
            StatementKind::Update => "更新",
            StatementKind::Delete => "删除",
        };
        if affected != 1 {
            return Err(crate::commands::error::AppError::new(
                "DB.ROW_CHANGED",
                format!("保存已取消：{}行时影响了 {} 行，数据可能已被其他会话修改，请刷新后重试", label, affected),
            ));
        }
    }
    tx.commit()
        .await
        .map_err(|e| crate::commands::error::AppError::new("DB.SAVE", "提交表更改失败").with_detail(e.to_string()))?;
    Ok(DbSaveResult {
        updated_rows: plan.updated_rows,
        updated_cells: plan.updated_cells,
        deleted_rows: plan.deleted_rows,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn exec_error(e: sqlx::Error) -> crate::commands::error::AppError {
    crate::commands::error::AppError::new("DB.EXECUTE", "SQL 执行失败").with_detail(e.to_string())
}

/// Execute one statement. Reads stream rows up to `max_rows` (plus one extra probe
/// row to detect truncation); writes report affected rows.
pub async fn execute(pool: &SqlitePool, sql: &str, max_rows: usize) -> DbResult<QueryResult> {
    use futures_util::TryStreamExt;
    let started = std::time::Instant::now();
    let max_rows = max_rows.clamp(1, 100_000);
    if super::super::sqlclass::is_write_statement(sql) {
        // `sqlite3_changes()` keeps the previous DML count after DDL statements, so
        // measure the delta of `total_changes()` to report 0 for CREATE/DROP/ALTER.
        let before = sqlx::query_scalar::<_, i64>("SELECT total_changes()")
            .fetch_one(pool)
            .await
            .unwrap_or(0);
        sqlx::query(sql)
            .execute(pool)
            .await
            .map_err(exec_error)?;
        let after = sqlx::query_scalar::<_, i64>("SELECT total_changes()")
            .fetch_one(pool)
            .await
            .unwrap_or(before);
        let affected = (after - before).max(0) as u64;
        return Ok(QueryResult {
            columns: vec![],
            rows: vec![],
            row_count: 0,
            truncated: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            affected_rows: Some(affected),
            kind: "write".into(),
        });
    }
    let mut stream = sqlx::query(sql).fetch(pool);
    let mut columns: Vec<QueryColumn> = Vec::new();
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut truncated = false;
    while let Some(row) = stream.try_next().await.map_err(exec_error)? {
        if rows.len() >= max_rows {
            truncated = true;
            break;
        }
        if columns.is_empty() {
            columns = columns_from_row(&row);
        }
        rows.push(row_to_json(&row)?);
    }
    if columns.is_empty() {
        columns = describe_columns(pool, sql).await.unwrap_or_default();
    }
    Ok(QueryResult {
        columns,
        row_count: rows.len(),
        rows,
        truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
        affected_rows: None,
        kind: "rows".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::db::model::{DbColumnChange, DbRowUpdate};
    use serde_json::json;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn memory_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("open in-memory sqlite");
        sqlx::query("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT UNIQUE, qty INTEGER)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO items (id, name, qty) VALUES (1, 'a', 1), (2, 'b', 2)")
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    #[tokio::test]
    async fn applies_updates_and_deletes_in_one_transaction() {
        let pool = memory_pool().await;
        // Second update violates UNIQUE -> the whole save (including first update) rolls back.
        let conflict = vec![
            DbRowUpdate {
                key: vec![json!(1)],
                changes: vec![DbColumnChange {
                    column: "name".into(),
                    value: json!("c"),
                }],
            },
            DbRowUpdate {
                key: vec![json!(2)],
                changes: vec![DbColumnChange {
                    column: "name".into(),
                    value: json!("c"),
                }],
            },
        ];
        assert!(apply_table_changes(&pool, "main", "items", &conflict, &[]).await.is_err());
        let name: String = sqlx::query_scalar("SELECT name FROM items WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(name, "a");

        let updates = vec![DbRowUpdate {
            key: vec![json!(1)],
            changes: vec![
                DbColumnChange {
                    column: "name".into(),
                    value: json!("it's"),
                },
                DbColumnChange {
                    column: "qty".into(),
                    value: json!("5"),
                },
            ],
        }];
        let result = apply_table_changes(&pool, "main", "items", &updates, &[vec![json!(2)]])
            .await
            .unwrap();
        assert_eq!(result.updated_rows, 1);
        assert_eq!(result.updated_cells, 2);
        assert_eq!(result.deleted_rows, 1);
        let row: (String, i64) = sqlx::query_as("SELECT name, qty FROM items WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(row, ("it's".to_string(), 5));
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM items")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 1);

        // Stale key must abort instead of silently updating zero rows.
        let stale = vec![DbRowUpdate {
            key: vec![json!(99)],
            changes: vec![DbColumnChange {
                column: "name".into(),
                value: json!("x"),
            }],
        }];
        let err = apply_table_changes(&pool, "main", "items", &stale, &[])
            .await
            .unwrap_err();
        assert_eq!(err.code, "DB.ROW_CHANGED");
    }

    #[tokio::test]
    async fn rejects_tables_without_primary_key() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE logs (msg TEXT)")
            .execute(&pool)
            .await
            .unwrap();
        let err = apply_table_changes(&pool, "main", "logs", &[], &[vec![json!("x")]])
            .await
            .unwrap_err();
        assert_eq!(err.code, "DB.NO_PRIMARY_KEY");
    }
}
