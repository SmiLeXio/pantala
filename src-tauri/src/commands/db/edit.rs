//! Safe SQL generation for editable table data (cell updates / row deletes).
//!
//! Identifiers always come from validated table metadata on the Rust side and are
//! quoted with the dialect-specific quoting rules. Values are rendered as SQL
//! literals using escape-free hex literals (SQLite / MySQL) or E-strings
//! (PostgreSQL), so user-edited text can never break out of a value.

use serde_json::Value;

use super::model::{DbColumnInfo, DbResult, DbRowUpdate};
use crate::commands::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    MySql,
    Postgres,
    Sqlite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StatementKind {
    Update,
    Delete,
}

#[derive(Debug, Clone)]
pub struct PlannedStatement {
    pub kind: StatementKind,
    pub sql: String,
}

#[derive(Debug, Clone)]
pub struct ChangePlan {
    pub statements: Vec<PlannedStatement>,
    pub updated_rows: u64,
    pub updated_cells: u64,
    pub deleted_rows: u64,
}

fn hex_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 2);
    for byte in text.as_bytes() {
        out.push_str(&format!("{:02X}", byte));
    }
    out
}

pub fn quote_ident(dialect: Dialect, ident: &str) -> String {
    match dialect {
        Dialect::MySql => format!("`{}`", ident.replace('`', "``")),
        Dialect::Postgres | Dialect::Sqlite => format!("\"{}\"", ident.replace('"', "\"\"")),
    }
}

/// Render a JSON value as a safe SQL literal for `dialect`.
pub fn sql_literal(dialect: Dialect, value: &Value) -> DbResult<String> {
    match value {
        Value::Null => Ok("NULL".to_string()),
        Value::Bool(flag) => Ok(match dialect {
            Dialect::Sqlite => {
                if *flag {
                    "1".into()
                } else {
                    "0".into()
                }
            }
            Dialect::MySql | Dialect::Postgres => {
                if *flag {
                    "TRUE".into()
                } else {
                    "FALSE".into()
                }
            }
        }),
        Value::Number(number) => Ok(number.to_string()),
        Value::String(text) => match dialect {
            Dialect::Sqlite => Ok(format!("CAST(X'{}' AS TEXT)", hex_encode(text))),
            Dialect::MySql => Ok(format!("CONVERT(X'{}' USING utf8mb4)", hex_encode(text))),
            Dialect::Postgres => {
                if text.contains('\0') {
                    return Err(AppError::new(
                        "DB.INVALID_VALUE",
                        "PostgreSQL 文本值不能包含 NUL 字符",
                    ));
                }
                // E-strings make backslash escapes explicit; escaped quotes and
                // backslashes cannot terminate the literal early.
                let escaped = text.replace('\\', "\\\\").replace('\'', "\\'");
                Ok(format!("E'{}'", escaped))
            }
        },
        Value::Array(_) | Value::Object(_) => Err(AppError::new(
            "DB.INVALID_VALUE",
            "不支持将二进制或结构化值直接写入单元格",
        )),
    }
}

fn key_literals(dialect: Dialect, key: &[Value], pk_columns: &[&str]) -> DbResult<String> {
    if key.len() != pk_columns.len() {
        return Err(AppError::new(
            "DB.INVALID_KEY",
            "主键值数量与表的主键列不一致，请刷新后重试",
        ));
    }
    let mut parts = Vec::with_capacity(pk_columns.len());
    for (idx, pk) in pk_columns.iter().enumerate() {
        let value = &key[idx];
        if value.is_null() {
            return Err(AppError::new(
                "DB.INVALID_KEY",
                "主键值为空，无法定位要修改的行，请刷新后重试",
            ));
        }
        let literal = sql_literal(dialect, value).map_err(|_| {
            AppError::new("DB.INVALID_KEY", "主键值类型不受支持，无法定位要修改的行")
        })?;
        parts.push(format!("{} = {}", quote_ident(dialect, pk), literal));
    }
    Ok(parts.join(" AND "))
}

/// Validate pending edits against real table metadata and build the SQL statements
/// that will run inside one transaction.
pub fn plan_changes(
    dialect: Dialect,
    qualified_table: &str,
    columns: &[DbColumnInfo],
    updates: &[DbRowUpdate],
    deletes: &[Vec<Value>],
) -> DbResult<ChangePlan> {
    let pk_columns: Vec<&str> = columns
        .iter()
        .filter(|c| c.primary_key)
        .map(|c| c.name.as_str())
        .collect();
    if pk_columns.is_empty() {
        return Err(AppError::new(
            "DB.NO_PRIMARY_KEY",
            "该表没有主键，无法安全编辑或删除行",
        ));
    }

    let mut statements = Vec::with_capacity(updates.len() + deletes.len());
    let mut updated_rows = 0u64;
    let mut updated_cells = 0u64;

    for update in updates {
        if update.changes.is_empty() {
            continue;
        }
        let mut seen = std::collections::HashSet::new();
        let mut assignments = Vec::with_capacity(update.changes.len());
        for change in &update.changes {
            let Some(column) = columns.iter().find(|c| c.name == change.column) else {
                return Err(AppError::new(
                    "DB.INVALID_COLUMN",
                    format!("表中不存在列：{}", change.column),
                ));
            };
            if !seen.insert(column.name.as_str()) {
                return Err(AppError::new(
                    "DB.INVALID_CHANGE",
                    format!("同一单元格被重复修改：{}", column.name),
                ));
            }
            let literal = sql_literal(dialect, &change.value)?;
            assignments.push(format!(
                "{} = {}",
                quote_ident(dialect, &column.name),
                literal
            ));
            updated_cells += 1;
        }
        let where_sql = key_literals(dialect, &update.key, &pk_columns)?;
        statements.push(PlannedStatement {
            kind: StatementKind::Update,
            sql: format!(
                "UPDATE {} SET {} WHERE {}",
                qualified_table,
                assignments.join(", "),
                where_sql
            ),
        });
        updated_rows += 1;
    }

    let mut deleted_rows = 0u64;
    for key in deletes {
        let where_sql = key_literals(dialect, key, &pk_columns)?;
        statements.push(PlannedStatement {
            kind: StatementKind::Delete,
            sql: format!("DELETE FROM {} WHERE {}", qualified_table, where_sql),
        });
        deleted_rows += 1;
    }

    Ok(ChangePlan {
        statements,
        updated_rows,
        updated_cells,
        deleted_rows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn columns() -> Vec<DbColumnInfo> {
        vec![
            DbColumnInfo {
                name: "id".into(),
                data_type: "INTEGER".into(),
                nullable: false,
                primary_key: true,
                default_value: None,
            },
            DbColumnInfo {
                name: "na\"me".into(),
                data_type: "TEXT".into(),
                nullable: true,
                primary_key: false,
                default_value: None,
            },
        ]
    }

    #[test]
    fn sqlite_literals_escape_via_hex() {
        let lit = sql_literal(Dialect::Sqlite, &json!("a'b\\c\n")).unwrap();
        assert_eq!(lit, "CAST(X'6127625C630A' AS TEXT)");
        assert_eq!(sql_literal(Dialect::Sqlite, &Value::Null).unwrap(), "NULL");
        assert_eq!(sql_literal(Dialect::Sqlite, &json!(42)).unwrap(), "42");
        assert_eq!(sql_literal(Dialect::Sqlite, &json!(true)).unwrap(), "1");
    }

    #[test]
    fn postgres_e_strings_escape_quotes_and_backslashes() {
        let lit = sql_literal(Dialect::Postgres, &json!("it's \\ ok")).unwrap();
        assert_eq!(lit, r"E'it\'s \\ ok'");
        assert!(sql_literal(Dialect::Postgres, &json!("a\0b")).is_err());
    }

    #[test]
    fn plan_requires_primary_key_and_quotes_identifiers() {
        let update = DbRowUpdate {
            key: vec![json!(7)],
            changes: vec![crate::commands::db::DbColumnChange {
                column: "na\"me".into(),
                value: json!("x'y"),
            }],
        };
        let plan = plan_changes(
            Dialect::Sqlite,
            "\"t\"",
            &columns(),
            &[update.clone()],
            &[vec![json!(8)]],
        )
        .unwrap();
        assert_eq!(plan.updated_cells, 1);
        assert_eq!(plan.deleted_rows, 1);
        assert!(plan.statements[0].sql.contains("\"na\"\"me\" = CAST(X'782779' AS TEXT)"));
        assert!(plan.statements[0].sql.contains("\"id\" = 7"));
        assert_eq!(plan.statements[1].sql, "DELETE FROM \"t\" WHERE \"id\" = 8");

        let mut no_pk = columns();
        no_pk[0].primary_key = false;
        let err = plan_changes(Dialect::Sqlite, "\"t\"", &no_pk, &[update], &[]).unwrap_err();
        assert_eq!(err.code, "DB.NO_PRIMARY_KEY");
    }

    #[test]
    fn plan_rejects_unknown_column_and_bad_key() {
        let bad_column = DbRowUpdate {
            key: vec![json!(1)],
            changes: vec![crate::commands::db::DbColumnChange {
                column: "nope".into(),
                value: json!("x"),
            }],
        };
        assert_eq!(
            plan_changes(Dialect::Sqlite, "\"t\"", &columns(), &[bad_column], &[])
                .unwrap_err()
                .code,
            "DB.INVALID_COLUMN"
        );
        let bad_key = DbRowUpdate {
            key: vec![Value::Null],
            changes: vec![crate::commands::db::DbColumnChange {
                column: "id".into(),
                value: json!(2),
            }],
        };
        assert_eq!(
            plan_changes(Dialect::Sqlite, "\"t\"", &columns(), &[bad_key], &[])
                .unwrap_err()
                .code,
            "DB.INVALID_KEY"
        );
    }
}
