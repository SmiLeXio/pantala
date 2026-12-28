use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use super::model::{DbConnection, DbConnectionInput, DbKind, DbResult, QueryHistoryEntry};
use super::secret;
use crate::commands::error::AppError;

#[derive(Debug, Serialize, Deserialize)]
struct ConnectionsFile {
    #[serde(default = "one")]
    version: u32,
    #[serde(default)]
    connections: Vec<DbConnection>,
}

fn one() -> u32 {
    1
}

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn config_dir(app: &tauri::AppHandle) -> DbResult<PathBuf> {
    app.path()
        .app_config_dir()
        .map_err(|e| AppError::new("CONFIG.PATH", format!("无法确定配置目录：{}", e)))
}

fn connections_path(app: &tauri::AppHandle) -> DbResult<PathBuf> {
    Ok(config_dir(app)?.join("db-connections.json"))
}

fn history_path(app: &tauri::AppHandle) -> DbResult<PathBuf> {
    Ok(config_dir(app)?.join("db-history.json"))
}

fn write_json<T: Serialize>(path: &PathBuf, value: &T) -> DbResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| AppError::io("创建配置目录", parent, e))?;
    }
    let text = serde_json::to_string_pretty(value)
        .map_err(|e| AppError::new("DB.CONFIG", format!("序列化配置失败：{}", e)))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, format!("{}\n", text))
        .map_err(|e| AppError::io("写入配置", &tmp, e))?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| AppError::io("保存配置", path, e))
}

fn read_connections(app: &tauri::AppHandle) -> DbResult<Vec<DbConnection>> {
    let path = connections_path(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(&path).map_err(|e| AppError::io("读取连接配置", &path, e))?;
    let parsed: ConnectionsFile = serde_json::from_str(&text).map_err(|e| {
        AppError::new(
            "DB.CONFIG",
            format!("连接配置文件格式无效：{}", path.display()),
        )
        .with_detail(e.to_string())
    })?;
    Ok(parsed.connections)
}

fn needs_password(kind: DbKind, source: Option<&str>, has_password: bool) -> bool {
    kind != DbKind::Sqlite
        && source.map(|s| !s.trim().is_empty()).unwrap_or(false)
        && !has_password
}

fn decorate(mut conn: DbConnection) -> DbConnection {
    conn.has_password = matches!(secret::get_password(&conn.id), Ok(Some(_)));
    conn.password_required = needs_password(conn.kind, conn.source.as_deref(), conn.has_password);
    conn
}

pub fn load_connections(app: &tauri::AppHandle) -> DbResult<Vec<DbConnection>> {
    let mut conns = read_connections(app)?;
    for conn in &mut conns {
        let has = matches!(secret::get_password(&conn.id), Ok(Some(_)));
        conn.has_password = has;
        conn.password_required = needs_password(conn.kind, conn.source.as_deref(), has);
    }
    Ok(conns)
}

pub fn find_connection(app: &tauri::AppHandle, id: &str) -> DbResult<DbConnection> {
    read_connections(app)?
        .into_iter()
        .find(|c| c.id == id)
        .map(decorate)
        .ok_or_else(|| AppError::new("DB.NOT_FOUND", format!("找不到连接：{}", id)))
}

pub fn save_connection(
    app: &tauri::AppHandle,
    input: DbConnectionInput,
) -> DbResult<DbConnection> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return Err(AppError::new("DB.INVALID", "连接 ID 不能为空"));
    }
    if input.name.trim().is_empty() {
        return Err(AppError::new("DB.INVALID", "连接名称不能为空"));
    }
    if input.kind == super::model::DbKind::Sqlite
        && input
            .file_path
            .as_deref()
            .map(|v| v.trim().is_empty())
            .unwrap_or(true)
    {
        return Err(AppError::new("DB.INVALID", "SQLite 连接需要填写数据库文件路径"));
    }
    if input.kind != super::model::DbKind::Sqlite
        && input
            .host
            .as_deref()
            .map(|v| v.trim().is_empty())
            .unwrap_or(true)
    {
        return Err(AppError::new("DB.INVALID", "请填写主机地址"));
    }

    let mut conns = read_connections(app)?;
    let existing = conns.iter().find(|c| c.id == id).cloned();
    let now = now_secs();

    if input.clear_password {
        secret::delete_password(&id)?;
    }
    if let Some(password) = input.password.as_deref() {
        if !password.is_empty() {
            secret::set_password(&id, password)?;
        }
    }

    let has_password = matches!(secret::get_password(&id), Ok(Some(_)));
    let trimmed = |v: &Option<String>| -> Option<String> {
        v.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let conn = DbConnection {
        id: id.clone(),
        name: input.name.trim().to_string(),
        kind: input.kind,
        host: trimmed(&input.host),
        port: input.port.or_else(|| input.kind.default_port()),
        database: trimmed(&input.database),
        user: trimmed(&input.user),
        ssl: input.ssl,
        ssl_ca_path: trimmed(&input.ssl_ca_path),
        file_path: trimmed(&input.file_path),
        read_only: input.read_only,
        color: trimmed(&input.color),
        note: trimmed(&input.note),
        source: trimmed(&input.source),
        has_password,
        password_required: needs_password(input.kind, input.source.as_deref(), has_password),
        created_at: existing.as_ref().map(|c| c.created_at).unwrap_or(now),
        updated_at: now,
    };

    if let Some(slot) = conns.iter_mut().find(|c| c.id == id) {
        *slot = conn.clone();
    } else {
        conns.push(conn.clone());
    }
    write_json(
        &connections_path(app)?,
        &ConnectionsFile {
            version: 1,
            connections: conns,
        },
    )?;
    Ok(conn)
}

pub fn delete_connection(app: &tauri::AppHandle, id: &str) -> DbResult<()> {
    let mut conns = read_connections(app)?;
    conns.retain(|c| c.id != id);
    write_json(
        &connections_path(app)?,
        &ConnectionsFile {
            version: 1,
            connections: conns,
        },
    )?;
    let _ = secret::delete_password(id);
    Ok(())
}

pub fn load_history(app: &tauri::AppHandle) -> DbResult<Vec<QueryHistoryEntry>> {
    let path = history_path(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(&path).map_err(|e| AppError::io("读取查询历史", &path, e))?;
    serde_json::from_str(&text).map_err(|e| {
        AppError::new("DB.HISTORY", "查询历史文件格式无效").with_detail(e.to_string())
    })
}

pub fn save_history(app: &tauri::AppHandle, entries: Vec<QueryHistoryEntry>) -> DbResult<()> {
    // Keep at most 200 entries per connection as a hard bound regardless of caller.
    let mut counts = std::collections::HashMap::<String, usize>::new();
    let mut out = Vec::new();
    for entry in entries.into_iter().rev() {
        let count = counts.entry(entry.connection_id.clone()).or_insert(0);
        if *count < 200 {
            *count += 1;
            out.push(entry);
        }
    }
    out.reverse();
    write_json(&history_path(app)?, &out)
}

impl AppError {
    pub fn with_detail(mut self, detail: String) -> Self {
        self.detail = Some(detail);
        self
    }
}
