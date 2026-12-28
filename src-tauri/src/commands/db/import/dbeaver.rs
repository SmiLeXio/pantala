use std::path::{Path, PathBuf};

use serde_json::Value;

use super::super::model::{DbKind, ImportScanResult};
use super::{
    candidate, kind_from_name, parse_bool, parse_jdbc_url, push_skip, read_text, str_field,
    u16_field, unsupported_type_reason,
};

const SOURCE: &str = "dbeaver";

fn is_workspace_dir(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with("workspace")
}

fn scan_file(path: &Path, result: &mut ImportScanResult) {
    let text = match read_text(path) {
        Ok(t) => t,
        Err(err) => {
            push_skip(result, SOURCE, &path.display().to_string(), err);
            return;
        }
    };
    let json: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &path.display().to_string(),
                format!("JSON 解析失败：{}", err),
            );
            return;
        }
    };
    let Some(connections) = json.get("connections").and_then(|c| c.as_object()) else {
        push_skip(
            result,
            SOURCE,
            &path.display().to_string(),
            "缺少 connections 字段",
        );
        return;
    };
    for (id, entry) in connections {
        let Some(obj) = entry.as_object() else {
            push_skip(result, SOURCE, &format!("{}#{}", path.display(), id), "连接条目格式无效");
            continue;
        };
        let entry_val = Value::Object(obj.clone());
        let provider = str_field(&entry_val, &["provider", "driver"]).unwrap_or("");
        let cfg = entry_val
            .get("configuration")
            .filter(|c| c.is_object())
            .unwrap_or(&entry_val);
        let url = str_field(cfg, &["url"]);
        let jdbc = url.and_then(parse_jdbc_url);

        let kind = kind_from_name(provider).or_else(|| jdbc.as_ref().map(|j| j.kind));
        let Some(kind) = kind else {
            push_skip(
                result,
                SOURCE,
                &format!("{}#{}", path.display(), id),
                unsupported_type_reason(provider),
            );
            continue;
        };

        let name = str_field(&entry_val, &["name"]).unwrap_or(id).to_string();
        let source_path = Some(path.display().to_string());

        if kind == DbKind::Sqlite {
            let file_path = str_field(cfg, &["database", "path", "file"])
                .map(str::to_string)
                .or_else(|| jdbc.as_ref().and_then(|j| j.file_path.clone()));
            let Some(file_path) = file_path else {
                push_skip(
                    result,
                    SOURCE,
                    &format!("{}#{}", path.display(), id),
                    "缺少 SQLite 文件路径",
                );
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

        let host = str_field(cfg, &["host", "hostname"])
            .map(str::to_string)
            .or_else(|| jdbc.as_ref().and_then(|j| j.host.clone()));
        if host.as_deref().map(|h| h.trim().is_empty()).unwrap_or(true) {
            push_skip(
                result,
                SOURCE,
                &format!("{}#{}", path.display(), id),
                "缺少主机地址",
            );
            continue;
        }
        let port = u16_field(cfg, &["port"]).or_else(|| jdbc.as_ref().and_then(|j| j.port));
        let database = str_field(cfg, &["database", "schema"])
            .map(str::to_string)
            .or_else(|| jdbc.as_ref().and_then(|j| j.database.clone()));
        let user = str_field(cfg, &["user", "username"]).map(str::to_string);
        let ssl_flag = parse_bool(cfg.get("ssl")).unwrap_or(false);
        let ssl = ssl_flag || jdbc.as_ref().map(|j| j.ssl).unwrap_or(false);
        let ssl_ca_path = cfg
            .get("ssl")
            .and_then(|s| s.as_object())
            .and_then(|o| {
                let v = Value::Object(o.clone());
                str_field(&v, &["ca", "caPath", "rootCert"]).map(str::to_string)
            })
            .or_else(|| str_field(cfg, &["ssl.ca", "sslCa", "ssl_ca"]).map(str::to_string));

        result.candidates.push(candidate(
            SOURCE,
            name,
            kind,
            host,
            port,
            database,
            user,
            None,
            ssl,
            ssl_ca_path,
            source_path,
        ));
    }
}

fn data_source_files(workspace: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let general = workspace.join("General").join(".dbeaver").join("data-sources.json");
    if general.is_file() {
        files.push(general);
    }
    let direct = workspace.join(".dbeaver").join("data-sources.json");
    if direct.is_file() && !files.contains(&direct) {
        files.push(direct);
    }
    files
}

/// `base` is `%APPDATA%\DBeaverData` (or the fixture equivalent).
pub fn scan_base(base: &Path, result: &mut ImportScanResult) {
    if !base.is_dir() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 DBeaver 配置目录");
        return;
    }
    let entries = match std::fs::read_dir(base) {
        Ok(iter) => iter.filter_map(|e| e.ok()).collect::<Vec<_>>(),
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &base.display().to_string(),
                format!("无法读取 DBeaver 配置目录：{}", err),
            );
            return;
        }
    };
    let mut scanned = 0usize;
    for entry in entries {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_workspace_dir(&name) {
            continue;
        }
        for file in data_source_files(&path) {
            scanned += 1;
            scan_file(&file, result);
        }
    }
    if scanned == 0 {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 data-sources.json");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(body: &str) -> ImportScanResult {
        let dir = std::env::temp_dir().join(format!("pantala-import-test-{}", uuid::Uuid::new_v4()));
        let ws = dir.join("workspace6").join("General").join(".dbeaver");
        std::fs::create_dir_all(&ws).unwrap();
        let file = ws.join("data-sources.json");
        std::fs::write(&file, body).unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_base(&dir, &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        result
    }

    #[test]
    fn parses_dbeaver_connections_and_skips_unsupported() {
        let body = r#"{
          "connections": {
            "mysql-1": {
              "provider": "mysql",
              "name": "Shop MySQL",
              "configuration": {
                "host": "db.local",
                "port": "3307",
                "database": "shop",
                "user": "root",
                "ssl": true,
                "ssl.ca": "C:/certs/ca.pem",
                "password": ""
              }
            },
            "pg-1": {
              "provider": "postgresql",
              "name": "Analytics",
              "configuration": {
                "url": "jdbc:postgresql://pg.local:5432/analytics?sslmode=require",
                "user": "analyst"
              }
            },
            "lite-1": {
              "provider": "sqlite",
              "name": "Local File",
              "configuration": { "database": "C:/data/local.sqlite" }
            },
            "ora-1": {
              "provider": "oracle",
              "name": "Legacy Oracle",
              "configuration": { "host": "ora.local" }
            }
          }
        }"#;
        let result = fixture(body);
        assert_eq!(result.candidates.len(), 3);
        let my = result.candidates.iter().find(|c| c.name == "Shop MySQL").unwrap();
        assert_eq!(my.name, "Shop MySQL");
        assert_eq!(my.kind, DbKind::Mysql);
        assert_eq!(my.host.as_deref(), Some("db.local"));
        assert_eq!(my.port, Some(3307));
        assert_eq!(my.database.as_deref(), Some("shop"));
        assert_eq!(my.user.as_deref(), Some("root"));
        assert!(my.ssl);
        assert_eq!(my.ssl_ca_path.as_deref(), Some("C:/certs/ca.pem"));
        assert_eq!(my.source, "dbeaver");

        let pg = result.candidates.iter().find(|c| c.name == "Analytics").unwrap();
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(pg.host.as_deref(), Some("pg.local"));
        assert_eq!(pg.port, Some(5432));
        assert_eq!(pg.database.as_deref(), Some("analytics"));
        assert!(pg.ssl);

        let lite = result.candidates.iter().find(|c| c.name == "Local File").unwrap();
        assert_eq!(lite.kind, DbKind::Sqlite);
        assert_eq!(lite.file_path.as_deref(), Some("C:/data/local.sqlite"));

        assert_eq!(result.skipped.len(), 1);
        assert!(result.skipped[0].reason.contains("oracle"));
    }

    #[test]
    fn invalid_json_is_reported_as_skip() {
        let result = fixture("{not json");
        assert!(result.candidates.is_empty());
        assert!(result.skipped.iter().any(|s| s.reason.contains("JSON")));
    }
}
