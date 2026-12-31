//! Persistent remote host / script / history storage.
//!
//! Host metadata is stored in `remote-hosts.json` under the app config
//! directory. Passwords and private-key passphrases live exclusively in the
//! Windows Credential Manager (`keyring`) under the service
//! `pantala-remote:<hostId>`; they are never written to JSON or logs.

use std::fs;
use std::path::PathBuf;

use chrono::Utc;
use keyring::Entry;
use tauri::{AppHandle, Manager};

use super::types::{
    HistoryEntry, HistoryInput, HostInput, HostView, RemoteHost, RemoteScript, ScriptInput,
};
use crate::commands::error::AppError;

const HOSTS_FILE: &str = "remote-hosts.json";
const SCRIPTS_FILE: &str = "remote-scripts.json";
const HISTORY_FILE: &str = "remote-history.json";
const HISTORY_LIMIT: usize = 200;
const KEYRING_SERVICE_PREFIX: &str = "pantala-remote:";

fn config_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    app.path()
        .app_config_dir()
        .map_err(|e| AppError::new("REMOTE.CONFIG", format!("无法确定配置目录：{}", e)))
}

fn data_path(app: &AppHandle, file: &str) -> Result<PathBuf, AppError> {
    Ok(config_dir(app)?.join(file))
}

fn read_json<T: serde::de::DeserializeOwned>(path: &PathBuf, fallback: T) -> T {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or(fallback),
        Err(_) => fallback,
    }
}

fn write_json<T: serde::Serialize>(path: &PathBuf, value: &T) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| AppError::new("REMOTE.STORE", format!("无法创建配置目录：{}", e)))?;
    }
    let data = serde_json::to_vec_pretty(value)
        .map_err(|e| AppError::new("REMOTE.STORE", format!("序列化配置失败：{}", e)))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &data)
        .map_err(|e| AppError::new("REMOTE.STORE", format!("写入配置失败：{}", e)))?;
    if fs::rename(&tmp, path).is_err() {
        // Some Windows setups/AV scanners briefly lock the target; fall back to
        // a direct overwrite and clean up the temp file.
        fs::write(path, &data)
            .map_err(|e| AppError::new("REMOTE.STORE", format!("写入配置失败：{}", e)))?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn clean_opt(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

fn keyring_entry(host_id: &str, kind: &str) -> Result<Entry, AppError> {
    Entry::new(&format!("{}{}", KEYRING_SERVICE_PREFIX, host_id), kind)
        .map_err(|e| AppError::new("REMOTE.SECRET", format!("无法访问系统凭据管理器：{}", e)))
}

fn set_secret(host_id: &str, kind: &str, value: &str) -> Result<(), AppError> {
    keyring_entry(host_id, kind)?
        .set_password(value)
        .map_err(|e| AppError::new("REMOTE.SECRET", format!("保存凭据失败：{}", e)))
}

fn delete_secret(host_id: &str, kind: &str) -> Result<(), AppError> {
    match keyring_entry(host_id, kind)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::new(
            "REMOTE.SECRET",
            format!("删除已保存凭据失败：{}", e),
        )),
    }
}

fn get_secret(host_id: &str, kind: &str) -> Result<Option<String>, AppError> {
    match keyring_entry(host_id, kind)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::new(
            "REMOTE.SECRET",
            format!("读取系统凭据管理器失败：{}", e),
        )),
    }
}

fn has_secret(host_id: &str, kind: &str) -> bool {
    matches!(get_secret(host_id, kind), Ok(Some(_)))
}

pub fn stored_password(host_id: &str) -> Result<Option<String>, AppError> {
    get_secret(host_id, "password")
}

pub fn stored_passphrase(host_id: &str) -> Result<Option<String>, AppError> {
    get_secret(host_id, "passphrase")
}

// ---------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------

fn load_hosts_raw(app: &AppHandle) -> Vec<RemoteHost> {
    let Ok(path) = data_path(app, HOSTS_FILE) else {
        return Vec::new();
    };
    let mut hosts: Vec<RemoteHost> = read_json(&path, Vec::new());
    hosts.retain(|h| !h.id.is_empty() && !h.name.is_empty());
    hosts
}

fn save_hosts_raw(app: &AppHandle, hosts: &[RemoteHost]) -> Result<(), AppError> {
    let path = data_path(app, HOSTS_FILE)?;
    write_json(&path, &hosts.to_vec())
}

fn host_view(host: RemoteHost) -> HostView {
    let has_password = has_secret(&host.id, "password");
    let has_passphrase = has_secret(&host.id, "passphrase");
    HostView {
        host,
        has_password,
        has_passphrase,
    }
}

pub fn hosts_load(app: &AppHandle) -> Result<Vec<HostView>, AppError> {
    Ok(load_hosts_raw(app).into_iter().map(host_view).collect())
}

pub fn host_get(app: &AppHandle, id: &str) -> Result<RemoteHost, AppError> {
    load_hosts_raw(app)
        .into_iter()
        .find(|h| h.id == id)
        .ok_or_else(|| AppError::new("REMOTE.HOST_NOT_FOUND", "主机不存在或已被删除"))
}

fn validate_host(input: &HostInput) -> Result<(String, String, String, String, u16), AppError> {
    let name = input.name.trim().to_string();
    let address = input.address.trim().to_string();
    let username = input.username.trim().to_string();
    let auth_type = input.auth_type.trim().to_string();
    if name.is_empty() {
        return Err(AppError::new("REMOTE.INVALID_HOST", "主机名称不能为空"));
    }
    if address.is_empty() {
        return Err(AppError::new("REMOTE.INVALID_HOST", "主机地址不能为空"));
    }
    if address.contains(char::is_whitespace) {
        return Err(AppError::new("REMOTE.INVALID_HOST", "主机地址不能包含空白字符"));
    }
    if username.is_empty() {
        return Err(AppError::new("REMOTE.INVALID_HOST", "用户名不能为空"));
    }
    if !matches!(auth_type.as_str(), "password" | "privateKey" | "agent") {
        return Err(AppError::new("REMOTE.INVALID_HOST", "不支持的认证方式"));
    }
    if input.port == 0 {
        return Err(AppError::new("REMOTE.INVALID_HOST", "端口必须在 1–65535 之间"));
    }
    if auth_type == "privateKey" && clean_opt(&input.private_key_path).is_none() {
        return Err(AppError::new("REMOTE.INVALID_HOST", "私钥认证需要选择私钥文件"));
    }
    Ok((name, address, username, auth_type, input.port))
}

pub fn host_save(app: &AppHandle, input: HostInput) -> Result<HostView, AppError> {
    let (name, address, username, auth_type, port) = validate_host(&input)?;
    let mut hosts = load_hosts_raw(app);
    let now = now_ms();
    let existing_idx = input
        .id
        .as_ref()
        .and_then(|id| hosts.iter().position(|h| &h.id == id));
    let id = input
        .id
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let created_at = existing_idx.map(|i| hosts[i].created_at).unwrap_or(now);
    let host = RemoteHost {
        id: id.clone(),
        name,
        address,
        port,
        username,
        auth_type: auth_type.clone(),
        private_key_path: clean_opt(&input.private_key_path),
        group: clean_opt(&input.group),
        color: clean_opt(&input.color),
        note: clean_opt(&input.note),
        created_at,
        updated_at: now,
    };

    if input.clear_secrets {
        delete_secret(&id, "password")?;
        delete_secret(&id, "passphrase")?;
    }
    match auth_type.as_str() {
        "password" => {
            delete_secret(&id, "passphrase")?;
            if let Some(password) = input.password.as_ref().filter(|p| !p.is_empty()) {
                set_secret(&id, "password", password)?;
            }
        }
        "privateKey" => {
            delete_secret(&id, "password")?;
            // An empty passphrase field keeps any previously saved passphrase;
            // typing a new one only persists it when the user opts in.
            if let Some(passphrase) = input.passphrase.as_ref().filter(|p| !p.is_empty()) {
                if input.save_passphrase {
                    set_secret(&id, "passphrase", passphrase)?;
                }
            }
        }
        _ => {
            delete_secret(&id, "password")?;
            delete_secret(&id, "passphrase")?;
        }
    }

    if let Some(idx) = existing_idx {
        hosts[idx] = host.clone();
    } else {
        hosts.push(host.clone());
    }
    save_hosts_raw(app, &hosts)?;
    Ok(host_view(host))
}

pub fn host_delete(app: &AppHandle, id: &str) -> Result<(), AppError> {
    let mut hosts = load_hosts_raw(app);
    let before = hosts.len();
    hosts.retain(|h| h.id != id);
    if hosts.len() != before {
        save_hosts_raw(app, &hosts)?;
    }
    delete_secret(id, "password")?;
    delete_secret(id, "passphrase")?;
    Ok(())
}

pub fn host_set_secret(id: &str, kind: &str, value: &str) -> Result<(), AppError> {
    if kind != "password" && kind != "passphrase" {
        return Err(AppError::new("REMOTE.SECRET", "不支持的凭据类型"));
    }
    if value.is_empty() {
        return Err(AppError::new("REMOTE.SECRET", "凭据内容不能为空"));
    }
    set_secret(id, kind, value)
}

pub fn host_clear_secret(id: &str, kind: &str) -> Result<(), AppError> {
    if kind != "password" && kind != "passphrase" {
        return Err(AppError::new("REMOTE.SECRET", "不支持的凭据类型"));
    }
    delete_secret(id, kind)
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

pub fn scripts_load(app: &AppHandle) -> Result<Vec<RemoteScript>, AppError> {
    let path = data_path(app, SCRIPTS_FILE)?;
    Ok(read_json(&path, Vec::new()))
}

pub fn scripts_save_all(app: &AppHandle, scripts: &[RemoteScript]) -> Result<(), AppError> {
    let path = data_path(app, SCRIPTS_FILE)?;
    write_json(&path, &scripts.to_vec())
}

fn validate_script(input: &ScriptInput) -> Result<(String, String, String), AppError> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::new("REMOTE.INVALID_SCRIPT", "脚本名称不能为空"));
    }
    let command = input.command.trim_end().to_string();
    if command.trim().is_empty() {
        return Err(AppError::new("REMOTE.INVALID_SCRIPT", "命令内容不能为空"));
    }
    let description = input.description.trim().to_string();
    Ok((name, description, command))
}

pub fn script_save(app: &AppHandle, input: ScriptInput) -> Result<RemoteScript, AppError> {
    let (name, description, command) = validate_script(&input)?;
    let mut scripts = scripts_load(app)?;
    let now = now_ms();
    let existing_idx = input
        .id
        .as_ref()
        .and_then(|id| scripts.iter().position(|s| &s.id == id));
    let id = input
        .id
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let created_at = existing_idx.map(|i| scripts[i].created_at).unwrap_or(now);
    let script = RemoteScript {
        id,
        name,
        description,
        command,
        target_all: input.target_all,
        target_host_ids: input.target_host_ids,
        target_groups: input.target_groups,
        created_at,
        updated_at: now,
    };
    if let Some(idx) = existing_idx {
        scripts[idx] = script.clone();
    } else {
        scripts.push(script.clone());
    }
    scripts_save_all(app, &scripts)?;
    Ok(script)
}

pub fn script_delete(app: &AppHandle, id: &str) -> Result<(), AppError> {
    let mut scripts = scripts_load(app)?;
    scripts.retain(|s| s.id != id);
    scripts_save_all(app, &scripts)
}

fn sanitize_imported(raw: serde_json::Value) -> Vec<RemoteScript> {
    let list = raw
        .get("scripts")
        .and_then(|v| v.as_array())
        .cloned()
        .or_else(|| raw.as_array().cloned())
        .unwrap_or_default();
    let mut out = Vec::new();
    let now = now_ms();
    for item in list {
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let command = item
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim_end()
            .to_string();
        if name.is_empty() || command.trim().is_empty() {
            continue;
        }
        let strings = |key: &str| -> Vec<String> {
            item.get(key)
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        };
        out.push(RemoteScript {
            id,
            name,
            description: item
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            command,
            target_all: item
                .get("targetAll")
                .and_then(|v| v.as_bool())
                .unwrap_or(true),
            target_host_ids: strings("targetHostIds"),
            target_groups: strings("targetGroups"),
            created_at: item
                .get("createdAt")
                .and_then(|v| v.as_i64())
                .unwrap_or(now),
            updated_at: now,
        });
    }
    out
}

pub fn scripts_import(app: &AppHandle, source: &str) -> Result<Vec<RemoteScript>, AppError> {
    let raw: serde_json::Value = serde_json::from_str(source)
        .map_err(|e| AppError::new("REMOTE.IMPORT", format!("脚本文件不是有效的 JSON：{}", e)))?;
    let imported = sanitize_imported(raw);
    if imported.is_empty() {
        return Err(AppError::new("REMOTE.IMPORT", "脚本文件中没有可导入的脚本"));
    }
    let mut scripts = scripts_load(app)?;
    for script in imported {
        if let Some(idx) = scripts.iter().position(|s| s.id == script.id) {
            scripts[idx] = script;
        } else {
            scripts.push(script);
        }
    }
    scripts_save_all(app, &scripts)?;
    Ok(scripts)
}

pub fn scripts_export(
    app: &AppHandle,
    ids: Option<Vec<String>>,
) -> Result<Vec<RemoteScript>, AppError> {
    let scripts = scripts_load(app)?;
    Ok(match ids {
        Some(ids) if !ids.is_empty() => scripts
            .into_iter()
            .filter(|s| ids.contains(&s.id))
            .collect(),
        _ => scripts,
    })
}

// ---------------------------------------------------------------------------
// History (newest first, capped at 200 entries)
// ---------------------------------------------------------------------------

pub fn history_load(app: &AppHandle) -> Result<Vec<HistoryEntry>, AppError> {
    let path = data_path(app, HISTORY_FILE)?;
    let mut entries: Vec<HistoryEntry> = read_json(&path, Vec::new());
    entries.truncate(HISTORY_LIMIT);
    Ok(entries)
}

pub fn history_append(app: &AppHandle, input: HistoryInput) -> Result<Vec<HistoryEntry>, AppError> {
    let mut entries = history_load(app)?;
    entries.insert(
        0,
        HistoryEntry {
            id: uuid::Uuid::new_v4().to_string(),
            time: now_ms(),
            script_id: input.script_id,
            script_name: input.script_name,
            host_id: input.host_id,
            host_name: input.host_name,
            command: input.command,
            result: input.result,
            detail: input.detail,
        },
    );
    entries.truncate(HISTORY_LIMIT);
    let path = data_path(app, HISTORY_FILE)?;
    write_json(&path, &entries)?;
    Ok(entries)
}

pub fn history_clear(app: &AppHandle) -> Result<(), AppError> {
    let path = data_path(app, HISTORY_FILE)?;
    write_json(&path, &Vec::<HistoryEntry>::new())
}
