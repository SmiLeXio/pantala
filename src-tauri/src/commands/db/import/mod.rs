//! Read-only importers for database connections configured in other desktop tools.
//!
//! No tool's stored password is ever read or decrypted: we only extract non-secret
//! connection parameters (host, port, database, user, SSL, SQLite file). Imported
//! credentials are flagged `passwordRequired` in Pantala until the user fills them in.

use std::fs;
use std::path::Path;

use super::model::{DbKind, ImportCandidate, ImportScanResult, ImportSkip};

pub mod dbeaver;
pub mod heidi;
pub mod jetbrains;
pub mod navicat;
pub mod workbench;
mod xml;

/// Scan local tools (or `PANTALA_DB_IMPORT_DIR` fixture root for automated tests).
pub fn scan() -> ImportScanResult {
    let mut result = ImportScanResult {
        candidates: Vec::new(),
        skipped: Vec::new(),
    };
    if let Ok(root) = std::env::var("PANTALA_DB_IMPORT_DIR") {
        let root = std::path::PathBuf::from(root);
        if !root.is_dir() {
            push_skip(
                &mut result,
                "*",
                &root.display().to_string(),
                "PANTALA_DB_IMPORT_DIR 指定的导入目录不存在",
            );
            return result;
        }
        dbeaver::scan_base(&root.join("DBeaverData"), &mut result);
        jetbrains::scan_base(&root.join("JetBrains"), &mut result);
        heidi::scan_base(&root.join("HeidiSQL"), &mut result);
        workbench::scan_base(&root.join("MySQL").join("Workbench"), &mut result);
        navicat::scan_fixture(&root.join("Navicat"), &mut result);
        return result;
    }

    let appdata = std::env::var_os("APPDATA")
        .map(std::path::PathBuf::from)
        .unwrap_or_default();
    if appdata.as_os_str().is_empty() {
        push_skip(
            &mut result,
            "*",
            "(APPDATA)",
            "无法确定用户配置目录",
        );
        return result;
    }
    dbeaver::scan_base(&appdata.join("DBeaverData"), &mut result);
    jetbrains::scan_base(&appdata.join("JetBrains"), &mut result);
    heidi::scan_base(&appdata.join("HeidiSQL"), &mut result);
    workbench::scan_base(&appdata.join("MySQL").join("Workbench"), &mut result);
    navicat::scan_registry(&mut result);
    result
}

pub fn push_skip(result: &mut ImportScanResult, source: &str, path: &str, reason: impl Into<String>) {
    result.skipped.push(ImportSkip {
        source: source.to_string(),
        path: path.to_string(),
        reason: reason.into(),
    });
}

/// Map a driver/provider string from any tool onto one of the supported databases.
pub fn kind_from_name(raw: &str) -> Option<DbKind> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() {
        return None;
    }
    if s.contains("sqlite") {
        return Some(DbKind::Sqlite);
    }
    if s.contains("postgres") || s.contains("pgsql") || s.contains("psql") {
        return Some(DbKind::Postgres);
    }
    if s.contains("mysql") || s.contains("maria") {
        return Some(DbKind::Mysql);
    }
    None
}

pub fn unsupported_type_reason(raw: &str) -> String {
    let text = raw.trim();
    if text.is_empty() {
        "无法识别数据库类型".to_string()
    } else {
        format!("暂不支持的类型：{}", text)
    }
}

pub fn parse_bool(value: Option<&serde_json::Value>) -> Option<bool> {
    match value? {
        serde_json::Value::Bool(b) => Some(*b),
        serde_json::Value::Number(n) => Some(n.as_i64().unwrap_or(0) != 0),
        serde_json::Value::String(s) => {
            let t = s.trim().to_ascii_lowercase();
            if t.is_empty() {
                None
            } else {
                Some(matches!(t.as_str(), "1" | "true" | "yes" | "on" | "ssl" | "required" | "require"))
            }
        }
        _ => None,
    }
}

pub fn str_field<'a>(obj: &'a serde_json::Value, keys: &[&str]) -> Option<&'a str> {
    for key in keys {
        if let Some(v) = obj.get(*key).and_then(|v| v.as_str()) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    None
}

pub fn u16_field(obj: &serde_json::Value, keys: &[&str]) -> Option<u16> {
    for key in keys {
        let Some(v) = obj.get(*key) else { continue };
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
    }
    None
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub struct JdbcInfo {
    pub kind: DbKind,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub file_path: Option<String>,
    pub ssl: bool,
}

/// Parse common JDBC URLs: `jdbc:mysql://host:port/db?useSSL=true`,
/// `jdbc:postgresql://host:5432/db?sslmode=require`, `jdbc:sqlite:C:/path/file.db`.
pub fn parse_jdbc_url(url: &str) -> Option<JdbcInfo> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("jdbc:") {
        return None;
    }
    let rest = &trimmed[5..];
    let colon = rest.find(':')?;
    let scheme = &rest[..colon];
    let kind = kind_from_name(scheme)?;
    let after = &rest[colon + 1..];

    if kind == DbKind::Sqlite {
        let raw = after.split('?').next().unwrap_or(after).trim();
        let mut path = percent_decode(raw);
        if path.starts_with("file:") {
            path = path[5..].to_string();
        }
        // `jdbc:sqlite:/C:/dir/db.sqlite` → `C:/dir/db.sqlite`
        let bytes = path.as_bytes();
        if bytes.len() >= 3 && bytes[0] == b'/' && bytes[2] == b':' {
            path = path[1..].to_string();
        }
        if path.is_empty() || path == ":memory:" {
            return Some(JdbcInfo {
                kind,
                host: None,
                port: None,
                database: None,
                file_path: None,
                ssl: false,
            });
        }
        return Some(JdbcInfo {
            kind,
            host: None,
            port: None,
            database: None,
            file_path: Some(path),
            ssl: false,
        });
    }

    let after = after.trim_start_matches('/');
    let (authority, tail) = match after.find('/') {
        Some(idx) => (&after[..idx], &after[idx + 1..]),
        None => (after, ""),
    };
    let (hostport, query) = match tail.split_once('?') {
        Some((db, q)) => (authority, Some((db, q))),
        None => match authority.split_once('?') {
            Some((a, q)) => (a, Some((authority, q))),
            None => (authority, None),
        },
    };
    let db_raw = match tail.split_once('?') {
        Some((db, _)) => db,
        None => tail,
    };
    let (host, port) = parse_host_port(hostport);
    let database = {
        let d = percent_decode(db_raw).trim_matches('/').to_string();
        if d.is_empty() {
            None
        } else {
            Some(d)
        }
    };
    let mut ssl = false;
    if let Some((_, q)) = query {
        for pair in q.split(['&', ';']) {
            let Some((k, v)) = pair.split_once('=') else { continue };
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_ascii_lowercase();
            if matches!(key.as_str(), "usessl" | "ssl" | "requiressl") {
                if matches!(val.as_str(), "true" | "1" | "yes") {
                    ssl = true;
                }
            } else if matches!(key.as_str(), "sslmode" | "ssl_mode") {
                if matches!(
                    val.as_str(),
                    "require" | "required" | "verify-ca" | "verify_ca" | "verify-full" | "verify_full"
                ) {
                    ssl = true;
                }
            }
        }
    }
    Some(JdbcInfo {
        kind,
        host,
        port,
        database,
        file_path: None,
        ssl,
    })
}

fn parse_host_port(authority: &str) -> (Option<String>, Option<u16>) {
    let auth = authority.trim();
    if auth.is_empty() {
        return (None, None);
    }
    if let Some(rest) = auth.strip_prefix('[') {
        if let Some(end) = rest.find(']') {
            let host = rest[..end].to_string();
            let port = rest[end + 1..]
                .strip_prefix(':')
                .and_then(|p| p.parse::<u16>().ok());
            return (Some(host), port);
        }
    }
    match auth.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => {
            let host = h.trim();
            (
                if host.is_empty() {
                    None
                } else {
                    Some(host.to_string())
                },
                p.parse::<u16>().ok(),
            )
        }
        _ => (Some(auth.to_string()), None),
    }
}

pub fn candidate(
    source: &str,
    name: impl Into<String>,
    kind: DbKind,
    host: Option<String>,
    port: Option<u16>,
    database: Option<String>,
    user: Option<String>,
    file_path: Option<String>,
    ssl: bool,
    ssl_ca_path: Option<String>,
    source_path: Option<String>,
) -> ImportCandidate {
    let host = host.map(|h| h.trim().to_string()).filter(|h| !h.is_empty());
    let database = database.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    let user = user.map(|u| u.trim().to_string()).filter(|u| !u.is_empty());
    let file_path = file_path.map(|f| f.trim().to_string()).filter(|f| !f.is_empty());
    ImportCandidate {
        source: source.to_string(),
        name: name.into(),
        kind,
        host,
        port: port.or_else(|| kind.default_port()),
        database,
        user,
        file_path,
        ssl,
        ssl_ca_path,
        source_path,
    }
}

pub fn read_text(path: &Path) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("读取失败：{}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_common_jdbc_urls() {
        let pg = parse_jdbc_url("jdbc:postgresql://db.local:5433/app?sslmode=require").unwrap();
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(pg.host.as_deref(), Some("db.local"));
        assert_eq!(pg.port, Some(5433));
        assert_eq!(pg.database.as_deref(), Some("app"));
        assert!(pg.ssl);

        let my = parse_jdbc_url("jdbc:mysql://127.0.0.1/shop?useSSL=true&serverTimezone=UTC").unwrap();
        assert_eq!(my.kind, DbKind::Mysql);
        assert_eq!(my.host.as_deref(), Some("127.0.0.1"));
        assert_eq!(my.port, None);
        assert_eq!(my.database.as_deref(), Some("shop"));
        assert!(my.ssl);

        let maria = parse_jdbc_url("jdbc:mariadb://localhost:3306/shop").unwrap();
        assert_eq!(maria.kind, DbKind::Mysql);
        assert_eq!(maria.port, Some(3306));
        assert!(!maria.ssl);

        let lite = parse_jdbc_url("jdbc:sqlite:/C:/data/shop.sqlite").unwrap();
        assert_eq!(lite.kind, DbKind::Sqlite);
        assert_eq!(lite.file_path.as_deref(), Some("C:/data/shop.sqlite"));

        assert!(parse_jdbc_url("jdbc:sqlserver://localhost:1433;databaseName=app").is_none());
    }

    #[test]
    fn kind_mapping_covers_common_names() {
        assert_eq!(kind_from_name("MySQL 8"), Some(DbKind::Mysql));
        assert_eq!(kind_from_name("mariadb"), Some(DbKind::Mysql));
        assert_eq!(kind_from_name("postgres-jdbc"), Some(DbKind::Postgres));
        assert_eq!(kind_from_name("sqlite_jdbc"), Some(DbKind::Sqlite));
        assert_eq!(kind_from_name("oracle"), None);
    }
}
