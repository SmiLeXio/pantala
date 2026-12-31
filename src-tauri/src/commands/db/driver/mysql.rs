use sqlx::mysql::MySqlPool;

use super::super::model::DbResult;
use super::err;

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

/// Read a numeric metadata column regardless of signedness (information_schema
/// counters differ between MySQL / MariaDB / proxy versions).
fn opt_i64_at(row: &sqlx::mysql::MySqlRow, idx: usize) -> Option<i64> {
    row.try_get::<i64, _>(idx)
        .ok()
        .or_else(|| row.try_get::<u64, _>(idx).ok().and_then(|v| i64::try_from(v).ok()))
}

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
          WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME) AS column_count, \
         CASE WHEN t.TABLE_TYPE = 'VIEW' THEN NULL \
              ELSE COALESCE(t.DATA_LENGTH, 0) + COALESCE(t.INDEX_LENGTH, 0) END AS size_bytes \
         FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA = ? ORDER BY t.TABLE_NAME",
    )
    .bind(database)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取表列表", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        // Use positional access: some MySQL-compatible servers/proxies return
        // information_schema aliases in a different case than requested.
        let name: String = row.try_get(0).map_err(|e| err("读取表列表", e))?;
        let table_type: String = row.try_get(1).unwrap_or_default();
        let table_rows: Option<i64> = opt_i64_at(&row, 2);
        let column_count: Option<i64> = opt_i64_at(&row, 3);
        let size_bytes: Option<i64> = opt_i64_at(&row, 4).filter(|v| *v > 0);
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
            size_bytes,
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
        let name: String = row.try_get(0).map_err(|e| err("读取列信息", e))?;
        let data_type: Option<String> = row.try_get(1).ok();
        let nullable: String = row.try_get(2).unwrap_or_else(|_| "YES".into());
        let key: Option<String> = row.try_get(3).ok();
        let default_value: Option<String> = row.try_get(4).ok();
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
        let name: String = row.try_get(0).map_err(|e| err("读取索引信息", e))?;
        let non_unique: i64 = opt_i64_at(&row, 1).unwrap_or(1);
        let column: String = row.try_get(2).unwrap_or_default();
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

use bigdecimal::BigDecimal;
use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use serde_json::Value;
use sqlx::mysql::MySqlRow;
use sqlx::{Column, Executor, TypeInfo, ValueRef};

use super::super::model::{DbPageResult, QueryColumn, QueryResult};
use super::convert::{blob_json, escape_like, int_json, uint_json};

fn try_i64_or_u64(row: &MySqlRow, idx: usize, unsigned: bool) -> Option<Value> {
    if unsigned {
        row.try_get::<u64, _>(idx).ok().map(uint_json)
    } else {
        row.try_get::<i64, _>(idx).ok().map(int_json)
    }
}

fn mysql_value(row: &MySqlRow, idx: usize) -> Result<Value, crate::commands::error::AppError> {
    let raw = row.try_get_raw(idx).map_err(|e| err("读取查询结果", e))?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let name = raw.type_info().name().to_uppercase();
    let unsigned = name.contains("UNSIGNED");
    let value = if name.contains("TINYINT(1)") || name == "BOOLEAN" || name == "BOOL" {
        row.try_get::<bool, _>(idx)
            .map(Value::Bool)
            .or_else(|_| row.try_get::<i64, _>(idx).map(|v| Value::Bool(v != 0)))
            .unwrap_or(Value::Null)
    } else if name.contains("BIGINT") {
        try_i64_or_u64(row, idx, unsigned)
            .or_else(|| row.try_get::<BigDecimal, _>(idx).ok().map(|v| Value::String(v.to_string())))
            .unwrap_or(Value::Null)
    } else if name.contains("INT")
        || name.contains("YEAR")
        || name.contains("BIT")
        || name.contains("SERIAL")
    {
        if name.contains("BIT") && !name.contains("TINYINT") {
            row.try_get::<Vec<u8>, _>(idx)
                .map(|b| blob_json(&b))
                .or_else(|_| try_i64_or_u64(row, idx, unsigned).ok_or(()))
                .unwrap_or(Value::Null)
        } else {
            try_i64_or_u64(row, idx, unsigned)
                .or_else(|| row.try_get::<BigDecimal, _>(idx).ok().map(|v| Value::String(v.to_string())))
                .unwrap_or(Value::Null)
        }
    } else if name.contains("DOUBLE") || name.contains("FLOAT") || name.contains("REAL") {
        match row.try_get::<f64, _>(idx) {
            Ok(v) if v.is_finite() => serde_json::json!(v),
            Ok(v) => Value::String(v.to_string()),
            Err(_) => Value::Null,
        }
    } else if name.contains("DECIMAL") || name.contains("NUMERIC") {
        row.try_get::<BigDecimal, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null)
    } else if name.starts_with("DATETIME") || name == "DATETIME" {
        row.try_get::<NaiveDateTime, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null)
    } else if name.starts_with("TIMESTAMP") {
        row.try_get::<DateTime<Utc>, _>(idx)
            .map(|v| Value::String(v.to_rfc3339()))
            .or_else(|_| row.try_get::<NaiveDateTime, _>(idx).map(|v| Value::String(v.to_string())))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null)
    } else if name.starts_with("DATE") {
        row.try_get::<NaiveDate, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null)
    } else if name.starts_with("TIME") {
        row.try_get::<NaiveTime, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null)
    } else if name == "JSON" {
        row.try_get::<Value, _>(idx).unwrap_or(Value::Null)
    } else if name.contains("BLOB")
        || name.contains("BINARY")
        || name.contains("GEOMETRY")
    {
        row.try_get::<Vec<u8>, _>(idx)
            .map(|b| blob_json(&b))
            .unwrap_or(Value::Null)
    } else {
        row.try_get::<String, _>(idx)
            .map(Value::String)
            .or_else(|_| row.try_get::<Vec<u8>, _>(idx).map(|b| blob_json(&b)))
            .or_else(|_| {
                row.try_get::<u64, _>(idx)
                    .map(uint_json)
                    .or_else(|_| row.try_get::<i64, _>(idx).map(int_json))
            })
            .or_else(|_| {
                row.try_get::<f64, _>(idx).map(|v| {
                    if v.is_finite() {
                        serde_json::json!(v)
                    } else {
                        Value::String(v.to_string())
                    }
                })
            })
            .unwrap_or(Value::Null)
    };
    Ok(value)
}

pub fn row_to_json(row: &MySqlRow) -> Result<Vec<Value>, crate::commands::error::AppError> {
    (0..row.len()).map(|i| mysql_value(row, i)).collect()
}

pub fn columns_from_row(row: &MySqlRow) -> Vec<QueryColumn> {
    row.columns()
        .iter()
        .map(|c| QueryColumn {
            name: c.name().to_string(),
            type_name: c.type_info().name().to_string(),
        })
        .collect()
}

pub async fn describe_columns(pool: &MySqlPool, sql: &str) -> Result<Vec<QueryColumn>, sqlx::Error> {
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

#[allow(clippy::too_many_arguments)]
pub async fn table_data(
    pool: &MySqlPool,
    database: &str,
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
    let qualified = format!("{}.{}", quote_ident(database), quote_ident(table));
    let mut sql = format!("SELECT * FROM {}", qualified);
    let mut pattern: Option<String> = None;
    if let (Some(col), Some(value)) = (filter_column, filter_value) {
        if !col.trim().is_empty() {
            sql.push_str(&format!(
                " WHERE CAST({} AS CHAR) LIKE ? ESCAPE '\\'",
                quote_ident(col)
            ));
            pattern = Some(escape_like(value));
        }
    }
    if let Some(col) = order_by.filter(|c| !c.trim().is_empty()) {
        let dir = match order_dir.unwrap_or("asc").to_ascii_lowercase().as_str() {
            "desc" => "DESC",
            _ => "ASC",
        };
        sql.push_str(&format!(" ORDER BY {} {}", quote_ident(col), dir));
    }
    sql.push_str(&format!(" LIMIT {} OFFSET {}", limit + 1, offset));
    let mut query = sqlx::query(&sql);
    if let Some(p) = &pattern {
        query = query.bind(p);
    }
    let rows = query
        .fetch_all(pool)
        .await
        .map_err(|e| err("读取表数据", e))?;
    let has_more = rows.len() > limit;
    let columns = if let Some(first) = rows.first() {
        columns_from_row(first)
    } else {
        describe_columns(pool, &sql).await.unwrap_or_default()
    };
    let mut out_rows = Vec::with_capacity(rows.len().min(limit));
    for row in rows.iter().take(limit) {
        out_rows.push(row_to_json(row)?);
    }
    let columns_meta = list_columns(pool, database, table).await.unwrap_or_default();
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

pub async fn apply_table_changes(
    pool: &MySqlPool,
    database: &str,
    table: &str,
    updates: &[super::super::model::DbRowUpdate],
    deletes: &[Vec<Value>],
) -> DbResult<super::super::model::DbSaveResult> {
    use super::super::edit::{plan_changes, Dialect, StatementKind};
    use super::super::model::DbSaveResult;

    let started = std::time::Instant::now();
    let columns_meta = list_columns(pool, database, table).await?;
    let qualified = format!("{}.{}", quote_ident(database), quote_ident(table));
    let plan = plan_changes(Dialect::MySql, &qualified, &columns_meta, updates, deletes)?;
    if plan.statements.is_empty() {
        return Ok(DbSaveResult {
            updated_rows: 0,
            updated_cells: 0,
            deleted_rows: 0,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }
    let mut tx = pool.begin().await.map_err(|e| {
        crate::commands::error::AppError::new("DB.SAVE", "保存表更改失败").with_detail(e.to_string())
    })?;
    for stmt in &plan.statements {
        let res = sqlx::query(&stmt.sql).execute(&mut *tx).await.map_err(|e| {
            crate::commands::error::AppError::new("DB.SAVE", "保存表更改失败").with_detail(e.to_string())
        })?;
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
    tx.commit().await.map_err(|e| {
        crate::commands::error::AppError::new("DB.SAVE", "提交表更改失败").with_detail(e.to_string())
    })?;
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
pub async fn execute(pool: &MySqlPool, sql: &str, max_rows: usize) -> DbResult<QueryResult> {
    use futures_util::TryStreamExt;
    let started = std::time::Instant::now();
    let max_rows = max_rows.clamp(1, 100_000);
    if super::super::sqlclass::is_write_statement(sql) {
        let res = sqlx::query(sql)
            .execute(pool)
            .await
            .map_err(exec_error)?;
        return Ok(QueryResult {
            columns: vec![],
            rows: vec![],
            row_count: 0,
            truncated: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            affected_rows: Some(res.rows_affected()),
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
