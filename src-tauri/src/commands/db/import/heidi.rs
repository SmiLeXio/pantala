use std::path::Path;

use serde_json::{Map, Value};

use super::super::model::{DbKind, ImportScanResult};
use super::{
    candidate, kind_from_name, parse_bool, push_skip, read_text, unsupported_type_reason,
};

const SOURCE: &str = "heidisql";

fn get_ci<'a>(obj: &'a Map<String, Value>, names: &[&str]) -> Option<&'a Value> {
    for (key, value) in obj {
        if names.iter().any(|n| key.eq_ignore_ascii_case(n)) {
            return Some(value);
        }
    }
    None
}

fn str_ci<'a>(obj: &'a Map<String, Value>, names: &[&str]) -> Option<&'a str> {
    get_ci(obj, names)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn u16_ci(obj: &Map<String, Value>, names: &[&str]) -> Option<u16> {
    let v = get_ci(obj, names)?;
    if let Some(n) = v.as_u64() {
        if n > 0 && n <= u16::MAX as u64 {
            return Some(n as u16);
        }
    }
    if let Some(s) = v.as_str() {
        if let Ok(n) = s.trim().parse::<u16>() {
            if n > 0 {
                return Some(n);
            }
        }
    }
    None
}

fn extract_entries(value: &Value) -> Option<Vec<&Map<String, Value>>> {
    match value {
        Value::Array(items) => Some(items.iter().filter_map(|i| i.as_object()).collect()),
        Value::Object(obj) => {
            for key in ["servers", "connections"] {
                if let Some(Value::Array(items)) = obj
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(key))
                    .map(|(_, v)| v)
                {
                    return Some(items.iter().filter_map(|i| i.as_object()).collect());
                }
            }
            // A single connection object.
            if obj.keys().any(|k| k.eq_ignore_ascii_case("host")) {
                Some(vec![obj])
            } else {
                None
            }
        }
        _ => None,
    }
}

fn parse_file(path: &Path, result: &mut ImportScanResult) {
    let path_str = path.display().to_string();
    let text = match read_text(path) {
        Ok(t) => t,
        Err(err) => {
            push_skip(result, SOURCE, &path_str, err);
            return;
        }
    };
    let json: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &path_str,
                format!("JSON 解析失败：{}", err),
            );
            return;
        }
    };
    let Some(entries) = extract_entries(&json) else {
        push_skip(result, SOURCE, &path_str, "未找到服务器列表");
        return;
    };
    for obj in &entries {
        let name = str_ci(obj, &["name", "sessionname", "title", "description"])
            .unwrap_or("HeidiSQL 连接")
            .to_string();
        let item_path = format!("{}#{}", path_str, name);

        let type_raw = str_ci(obj, &["nettype", "type", "dbtype", "engine", "library"])
            .unwrap_or("");
        let port = u16_ci(obj, &["port"]);
        let kind = if type_raw.is_empty() {
            // Older HeidiSQL configs omit NetType; HeidiSQL was originally MySQL-only.
            if port == Some(5432) {
                Some(DbKind::Postgres)
            } else {
                Some(DbKind::Mysql)
            }
        } else {
            kind_from_name(type_raw)
        };
        let Some(kind) = kind else {
            push_skip(result, SOURCE, &item_path, unsupported_type_reason(type_raw));
            continue;
        };
        let ssl = parse_bool(get_ci(obj, &["ssl", "usessl", "ssl_enabled", "sslmode"])).unwrap_or(false);
        let user = str_ci(obj, &["user", "username", "user_name"]).map(str::to_string);
        let database = str_ci(obj, &["database", "schema"]).map(str::to_string);
        let source_path = Some(path_str.clone());

        if kind == DbKind::Sqlite {
            let file_path = str_ci(obj, &["database", "file", "filename", "path"]).map(str::to_string);
            let Some(file_path) = file_path else {
                push_skip(result, SOURCE, &item_path, "缺少 SQLite 文件路径");
                continue;
            };
            result.candidates.push(candidate(
                SOURCE,
                name,
                kind,
                None,
                None,
                None,
                None,
                Some(file_path),
                false,
                None,
                source_path,
            ));
            continue;
        }

        let host = str_ci(obj, &["host", "hostname"]).map(str::to_string);
        let Some(host) = host else {
            push_skip(result, SOURCE, &item_path, "缺少主机地址");
            continue;
        };
        result.candidates.push(candidate(
            SOURCE,
            name,
            kind,
            Some(host),
            port,
            database,
            user,
            None,
            ssl,
            str_ci(obj, &["sslca", "ssl_ca"]).map(str::to_string),
            source_path,
        ));
    }
}

/// `base` is `%APPDATA%\HeidiSQL` (or the fixture equivalent).
pub fn scan_base(base: &Path, result: &mut ImportScanResult) {
    if !base.is_dir() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 HeidiSQL 配置目录");
        return;
    }
    let entries = match std::fs::read_dir(base) {
        Ok(iter) => iter.filter_map(|e| e.ok()).collect::<Vec<_>>(),
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &base.display().to_string(),
                format!("无法读取 HeidiSQL 配置目录：{}", err),
            );
            return;
        }
    };
    let mut scanned = 0usize;
    for entry in entries {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name.starts_with("servers") && name.ends_with(".json") {
            scanned += 1;
            parse_file(&path, result);
        }
    }
    if scanned == 0 {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 servers*.json");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_heidi_array_and_skips_invalid() {
        let dir = std::env::temp_dir().join(format!("pantala-heidi-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("servers.json"),
            r#"[
              {"Name":"Shop","Host":"localhost","Port":"3307","User":"root","Database":"shop","SSL":"1"},
              {"Name":"PG","Host":"pg.local","Port":5432,"NetType":"PostgreSQL","User":"pg"},
              {"Name":"Bad SQLServer","Host":"mssql.local","Port":1433,"NetType":"MSSQL"}
            ]"#,
        )
        .unwrap();
        std::fs::write(dir.join("servers_64.json"), "{broken").unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_base(&dir, &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result.candidates.len(), 2);
        let shop = result.candidates.iter().find(|c| c.name == "Shop").unwrap();
        assert_eq!(shop.kind, DbKind::Mysql);
        assert_eq!(shop.port, Some(3307));
        assert_eq!(shop.database.as_deref(), Some("shop"));
        assert!(shop.ssl);
        let pg = result.candidates.iter().find(|c| c.name == "PG").unwrap();
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(pg.port, Some(5432));
        assert!(result.skipped.iter().any(|s| s.reason.contains("JSON")));
        assert!(result.skipped.iter().any(|s| s.reason.contains("MSSQL")));
    }

    #[test]
    fn parses_heidi_object_wrapper() {
        let dir = std::env::temp_dir().join(format!("pantala-heidi-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("servers.json"),
            r#"{"Servers":[{"SessionName":"Wrapped","Host":"127.0.0.1","Port":3306,"User":"u","Database":"d"}]}"#,
        )
        .unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_base(&dir, &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result.candidates.len(), 1);
        assert_eq!(result.candidates[0].name, "Wrapped");
        assert_eq!(result.candidates[0].port, Some(3306));
    }
}
