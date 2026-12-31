use sqlx::postgres::PgPool;

use super::super::model::DbResult;
use super::err;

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

use sqlx::Row;

use super::super::model::{DbColumnInfo, DbIndexInfo, DbTableInfo};

pub async fn list_tables(pool: &PgPool, _database: Option<&str>) -> DbResult<Vec<DbTableInfo>> {
    let rows = sqlx::query(
        "SELECT n.nspname::text AS schema_name, c.relname::text AS table_name, \
         CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS table_kind, \
         (SELECT COUNT(*) FROM information_schema.columns col \
          WHERE col.table_schema = n.nspname AND col.table_name = c.relname)::bigint AS column_count, \
         CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint ELSE NULL END AS estimated_rows, \
         CASE WHEN c.relkind IN ('r','p','m') THEN pg_total_relation_size(c.oid) ELSE NULL END AS size_bytes \
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
         WHERE c.relkind IN ('r','p','v','m','f') \
           AND n.nspname NOT IN ('pg_catalog','information_schema') \
           AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%' \
         ORDER BY n.nspname, c.relname",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取表列表", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let schema: String = row.try_get("schema_name").map_err(|e| err("读取表列表", e))?;
        let name: String = row.try_get("table_name").map_err(|e| err("读取表列表", e))?;
        let kind: String = row.try_get("table_kind").unwrap_or_else(|_| "table".into());
        let column_count: Option<i64> = row.try_get("column_count").ok();
        let estimated_rows: Option<i64> = row.try_get("estimated_rows").ok();
        let size_bytes: Option<i64> = row.try_get("size_bytes").ok().filter(|v| *v > 0);
        out.push(DbTableInfo {
            schema,
            name,
            kind: if kind == "view" { "view".into() } else { "table".into() },
            column_count,
            estimated_rows,
            size_bytes,
        });
    }
    Ok(out)
}

pub async fn list_columns(
    pool: &PgPool,
    schema: &str,
    table: &str,
) -> DbResult<Vec<DbColumnInfo>> {
    let rows = sqlx::query(
        "SELECT c.column_name::text AS column_name, \
         CASE WHEN c.character_maximum_length IS NOT NULL \
              THEN c.data_type::text || '(' || c.character_maximum_length || ')' \
              ELSE c.data_type::text END AS data_type, \
         (c.is_nullable = 'YES') AS nullable, \
         c.column_default::text AS column_default, \
         EXISTS (SELECT 1 FROM information_schema.table_constraints tc \
                 JOIN information_schema.key_column_usage kcu \
                   ON tc.constraint_name = kcu.constraint_name \
                  AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name \
                 WHERE tc.table_schema = c.table_schema AND tc.table_name = c.table_name \
                   AND tc.constraint_type = 'PRIMARY KEY' AND kcu.column_name = c.column_name) AS is_pk \
         FROM information_schema.columns c \
         WHERE c.table_schema = $1 AND c.table_name = $2 ORDER BY c.ordinal_position",
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取列信息", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("column_name").map_err(|e| err("读取列信息", e))?;
        let data_type: Option<String> = row.try_get("data_type").ok();
        let nullable: bool = row.try_get("nullable").unwrap_or(true);
        let default_value: Option<String> = row.try_get("column_default").ok();
        let primary_key: bool = row.try_get("is_pk").unwrap_or(false);
        out.push(DbColumnInfo {
            name,
            data_type: data_type.unwrap_or_else(|| "UNKNOWN".into()),
            nullable,
            primary_key,
            default_value,
        });
    }
    Ok(out)
}

fn parse_index_columns(indexdef: &str) -> Vec<String> {
    let Some(open) = indexdef.find('(') else {
        return vec![];
    };
    let Some(close) = indexdef.rfind(')') else {
        return vec![];
    };
    if close <= open {
        return vec![];
    }
    let inner = &indexdef[open + 1..close];
    let mut cols = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for ch in inner.chars() {
        match ch {
            '(' => {
                depth += 1;
                current.push(ch);
            }
            ')' => {
                depth -= 1;
                current.push(ch);
            }
            ',' if depth == 0 => {
                cols.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    if !current.trim().is_empty() {
        cols.push(current.trim().to_string());
    }
    cols.into_iter()
        .map(|raw| {
            let mut part = raw.trim().trim_matches('"').to_string();
            // Strip trailing sort / opclass hints like `DESC`, `ASC NULLS LAST`, `text_ops`.
            for suffix in [" NULLS LAST", " NULLS FIRST", " DESC", " ASC"] {
                if part.to_uppercase().ends_with(suffix) {
                    part.truncate(part.len() - suffix.len());
                }
            }
            if let Some(space) = part.find(' ') {
                let head = &part[..space];
                if !head.contains('(') {
                    part = head.to_string();
                }
            }
            part.trim_matches('"').to_string()
        })
        .filter(|c| !c.is_empty())
        .collect()
}

pub async fn list_indexes(
    pool: &PgPool,
    schema: &str,
    table: &str,
) -> DbResult<Vec<DbIndexInfo>> {
    let rows = sqlx::query(
        "SELECT indexname::text AS index_name, indexdef::text AS index_def \
         FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname",
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .map_err(|e| err("读取索引信息", e))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let name: String = row.try_get("index_name").map_err(|e| err("读取索引信息", e))?;
        let def: String = row.try_get("index_def").unwrap_or_default();
        out.push(DbIndexInfo {
            name,
            unique: def.to_uppercase().contains("UNIQUE INDEX"),
            columns: parse_index_columns(&def),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::parse_index_columns;

    #[test]
    fn parses_index_columns_from_pg_indexdef() {
        assert_eq!(
            parse_index_columns("CREATE UNIQUE INDEX idx ON public.t USING btree (user_id, lower(email))"),
            vec!["user_id", "lower(email)"]
        );
        assert_eq!(
            parse_index_columns("CREATE INDEX i ON public.t USING btree (name DESC NULLS LAST)"),
            vec!["name"]
        );
    }
}

use bigdecimal::BigDecimal;
use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use serde_json::Value;
use sqlx::postgres::PgRow;
use sqlx::{Column, Executor, TypeInfo, ValueRef};

use super::super::model::{DbPageResult, QueryColumn, QueryResult};
use super::convert::{blob_json, escape_like, int_json};

fn pg_value(row: &PgRow, idx: usize) -> Result<Value, crate::commands::error::AppError> {
    let raw = row.try_get_raw(idx).map_err(|e| err("读取查询结果", e))?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let name = raw.type_info().name().to_uppercase();
    let value = match name.as_str() {
        "BOOL" => row.try_get::<bool, _>(idx).map(Value::Bool).unwrap_or(Value::Null),
        "INT2" => row
            .try_get::<i16, _>(idx)
            .map(|v| int_json(v as i64))
            .unwrap_or(Value::Null),
        "INT4" => row
            .try_get::<i32, _>(idx)
            .map(|v| int_json(v as i64))
            .unwrap_or(Value::Null),
        "INT8" => row
            .try_get::<i64, _>(idx)
            .map(int_json)
            .unwrap_or(Value::Null),
        "FLOAT4" => match row.try_get::<f32, _>(idx) {
            Ok(v) if v.is_finite() => serde_json::json!(v),
            Ok(v) => Value::String(v.to_string()),
            Err(_) => Value::Null,
        },
        "FLOAT8" => match row.try_get::<f64, _>(idx) {
            Ok(v) if v.is_finite() => serde_json::json!(v),
            Ok(v) => Value::String(v.to_string()),
            Err(_) => Value::Null,
        },
        "NUMERIC" => row
            .try_get::<BigDecimal, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .or_else(|_| row.try_get::<String, _>(idx).map(Value::String))
            .unwrap_or(Value::Null),
        "JSON" | "JSONB" => row.try_get::<Value, _>(idx).unwrap_or(Value::Null),
        "UUID" => row
            .try_get::<uuid::Uuid, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .unwrap_or(Value::Null),
        "DATE" => row
            .try_get::<NaiveDate, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .unwrap_or(Value::Null),
        "TIME" => row
            .try_get::<NaiveTime, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .unwrap_or(Value::Null),
        "TIMESTAMP" => row
            .try_get::<NaiveDateTime, _>(idx)
            .map(|v| Value::String(v.to_string()))
            .unwrap_or(Value::Null),
        "TIMESTAMPTZ" => row
            .try_get::<DateTime<Utc>, _>(idx)
            .map(|v| Value::String(v.to_rfc3339()))
            .or_else(|_| row.try_get::<NaiveDateTime, _>(idx).map(|v| Value::String(v.to_string())))
            .unwrap_or(Value::Null),
        "BYTEA" => row
            .try_get::<Vec<u8>, _>(idx)
            .map(|b| blob_json(&b))
            .unwrap_or(Value::Null),
        "TEXT" | "VARCHAR" | "BPCHAR" | "CHAR" | "NAME" | "UNKNOWN" | "XML" | "CITEXT" => row
            .try_get::<String, _>(idx)
            .map(Value::String)
            .unwrap_or(Value::Null),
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
            } else if let Ok(b) = row.try_get::<Vec<u8>, _>(idx) {
                blob_json(&b)
            } else {
                Value::String(format!("<{}>", name))
            }
        }
    };
    Ok(value)
}

pub fn row_to_json(row: &PgRow) -> Result<Vec<Value>, crate::commands::error::AppError> {
    (0..row.len()).map(|i| pg_value(row, i)).collect()
}

pub fn columns_from_row(row: &PgRow) -> Vec<QueryColumn> {
    row.columns()
        .iter()
        .map(|c| QueryColumn {
            name: c.name().to_string(),
            type_name: c.type_info().name().to_string(),
        })
        .collect()
}

pub async fn describe_columns(pool: &PgPool, sql: &str) -> Result<Vec<QueryColumn>, sqlx::Error> {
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
    pool: &PgPool,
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
    let schema = if schema.trim().is_empty() { "public" } else { schema };
    let qualified = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let mut sql = format!("SELECT * FROM {}", qualified);
    let mut pattern: Option<String> = None;
    let mut bind_idx = 1;
    if let (Some(col), Some(value)) = (filter_column, filter_value) {
        if !col.trim().is_empty() {
            sql.push_str(&format!(
                " WHERE CAST({} AS TEXT) ILIKE ${} ESCAPE '\\'",
                quote_ident(col),
                bind_idx
            ));
            bind_idx += 1;
            pattern = Some(escape_like(value));
        }
    }
    let _ = bind_idx;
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

pub async fn apply_table_changes(
    pool: &PgPool,
    schema: &str,
    table: &str,
    updates: &[super::super::model::DbRowUpdate],
    deletes: &[Vec<Value>],
) -> DbResult<super::super::model::DbSaveResult> {
    use super::super::edit::{plan_changes, Dialect, StatementKind};
    use super::super::model::DbSaveResult;

    let started = std::time::Instant::now();
    let schema = if schema.trim().is_empty() { "public" } else { schema };
    let columns_meta = list_columns(pool, schema, table).await?;
    let qualified = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let plan = plan_changes(Dialect::Postgres, &qualified, &columns_meta, updates, deletes)?;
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
pub async fn execute(pool: &PgPool, sql: &str, max_rows: usize) -> DbResult<QueryResult> {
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
