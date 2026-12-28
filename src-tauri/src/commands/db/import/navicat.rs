use std::collections::HashMap;
use std::path::Path;

use super::super::model::{DbKind, ImportScanResult};
use super::{candidate, kind_from_name, push_skip, read_text, unsupported_type_reason};

const SOURCE: &str = "navicat";

fn truthy(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "1" | "true" | "yes" | "on"
    )
}

fn is_generic_product(product: &str) -> bool {
    let lower = product.to_ascii_lowercase();
    lower.contains("premium") || lower == "navicat" || lower.contains("essentials")
}

/// Shared mapping for one Navicat server record (registry values or fixture JSON).
fn parse_values(
    product: &str,
    name: &str,
    values: &HashMap<String, String>,
    source_path: String,
    result: &mut ImportScanResult,
) {
    let get = |keys: &[&str]| -> Option<String> {
        keys.iter()
            .find_map(|k| values.get(*k))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let type_hint = get(&["type", "dbtype", "databasetype", "engine"])
        .or_else(|| get(&["connectiontype"]))
        .unwrap_or_default();
    let port: Option<u16> = get(&["port"]).and_then(|p| p.parse::<u16>().ok()).filter(|p| *p > 0);

    let mut kind = kind_from_name(&type_hint);
    if kind.is_none() && !type_hint.is_empty() {
        push_skip(
            result,
            SOURCE,
            &source_path,
            unsupported_type_reason(&type_hint),
        );
        return;
    }
    if kind.is_none() {
        kind = kind_from_name(product);
    }
    if kind.is_none() {
        if is_generic_product(product) {
            kind = match port {
                Some(5432) => Some(DbKind::Postgres),
                Some(3306) | None => Some(DbKind::Mysql),
                Some(1521) => None,
                Some(1433) => None,
                _ => Some(DbKind::Mysql),
            };
            if kind.is_none() {
                let label = if port == Some(1521) { "Oracle" } else { "SQL Server" };
                push_skip(
                    result,
                    SOURCE,
                    &source_path,
                    unsupported_type_reason(label),
                );
                return;
            }
        } else {
            push_skip(
                result,
                SOURCE,
                &source_path,
                unsupported_type_reason(product),
            );
            return;
        }
    }
    let kind = kind.unwrap();
    let ssl = get(&["ssl", "usessl", "ssl_enabled", "requiressl"])
        .map(|v| truthy(&v))
        .unwrap_or(false);
    let user = get(&["username", "user"]);
    let database = get(&["database", "initialdatabase", "databasename", "schema"]);

    if kind == DbKind::Sqlite {
        let file_path = get(&["database", "file", "filename", "path"]);
        let Some(file_path) = file_path else {
            push_skip(result, SOURCE, &source_path, "缺少 SQLite 文件路径");
            return;
        };
        result.candidates.push(candidate(
            SOURCE,
            name.to_string(),
            kind,
            None,
            None,
            None,
            None,
            Some(file_path),
            false,
            None,
            Some(source_path),
        ));
        return;
    }

    let Some(host) = get(&["host", "hostname"]) else {
        push_skip(result, SOURCE, &source_path, "缺少主机地址");
        return;
    };
    result.candidates.push(candidate(
        SOURCE,
        name.to_string(),
        kind,
        Some(host),
        port,
        database,
        user,
        None,
        ssl,
        get(&["sslca", "ssl_ca", "cacert"]),
        Some(source_path),
    ));
}

/// Fixture mode: `Navicat/servers.json` with a `connections` array whose objects carry
/// the same field names as the registry values (plus optional `product`).
pub fn scan_fixture(base: &Path, result: &mut ImportScanResult) {
    if !base.is_dir() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 Navicat 配置目录");
        return;
    }
    let file = base.join("servers.json");
    if !file.is_file() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 Navicat 连接配置");
        return;
    }
    let path_str = file.display().to_string();
    let text = match read_text(&file) {
        Ok(t) => t,
        Err(err) => {
            push_skip(result, SOURCE, &path_str, err);
            return;
        }
    };
    let json: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(err) => {
            push_skip(result, SOURCE, &path_str, format!("JSON 解析失败：{}", err));
            return;
        }
    };
    let Some(items) = json
        .get("connections")
        .and_then(|c| c.as_array())
        .or_else(|| json.as_array())
    else {
        push_skip(result, SOURCE, &path_str, "缺少 connections 字段");
        return;
    };
    for (idx, item) in items.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            push_skip(result, SOURCE, &format!("{}#{}", path_str, idx), "连接条目格式无效");
            continue;
        };
        let mut values = HashMap::new();
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                values.insert(k.to_ascii_lowercase(), s.to_string());
            } else if let Some(n) = v.as_u64() {
                values.insert(k.to_ascii_lowercase(), n.to_string());
            } else if let Some(b) = v.as_bool() {
                values.insert(k.to_ascii_lowercase(), if b { "1".into() } else { "0".into() });
            }
        }
        let name = values
            .get("name")
            .cloned()
            .unwrap_or_else(|| format!("Navicat 连接 {}", idx + 1));
        let product = values
            .get("product")
            .cloned()
            .unwrap_or_else(|| "Navicat Premium".to_string());
        let item_path = format!("{}#{}", path_str, name);
        parse_values(&product, &name, &values, item_path, result);
    }
}

#[cfg(windows)]
pub fn scan_registry(result: &mut ImportScanResult) {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(soft) = hkcu.open_subkey(r"Software\PremiumSoft") else {
        push_skip(
            result,
            SOURCE,
            r"HKCU\Software\PremiumSoft",
            "未找到 Navicat 注册表配置",
        );
        return;
    };
    let mut found_servers = false;
    let mut products: Vec<String> = soft.enum_keys().filter_map(|k| k.ok()).collect();
    products.sort();
    for product in products {
        if !product.to_ascii_lowercase().starts_with("navicat") {
            continue;
        }
        let Ok(product_key) = soft.open_subkey(&product) else {
            continue;
        };
        let Ok(servers_key) = product_key.open_subkey("Servers") else {
            continue;
        };
        let mut names: Vec<String> = servers_key.enum_keys().filter_map(|k| k.ok()).collect();
        names.sort();
        for name in names {
            let Ok(server_key) = servers_key.open_subkey(&name) else {
                continue;
            };
            found_servers = true;
            let mut values: HashMap<String, String> = HashMap::new();
            for value_name in server_key.enum_values().filter_map(|v| v.ok().map(|(n, _)| n)) {
                if let Ok(s) = server_key.get_value::<String, _>(&value_name) {
                    values.insert(value_name.to_ascii_lowercase(), s);
                } else if let Ok(n) = server_key.get_value::<u32, _>(&value_name) {
                    values.insert(value_name.to_ascii_lowercase(), n.to_string());
                }
            }
            let source_path = format!(
                r"HKCU\Software\PremiumSoft\{}\Servers\{}",
                product, name
            );
            parse_values(&product, &name, &values, source_path, result);
        }
    }
    if !found_servers {
        push_skip(
            result,
            SOURCE,
            r"HKCU\Software\PremiumSoft\Navicat*\Servers",
            "未找到 Navicat 连接",
        );
    }
}

#[cfg(not(windows))]
pub fn scan_registry(result: &mut ImportScanResult) {
    push_skip(result, SOURCE, "HKCU\\Software\\PremiumSoft", "仅支持 Windows 注册表");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_ascii_lowercase(), v.to_string()))
            .collect()
    }

    #[test]
    fn parses_navicat_registry_values() {
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        parse_values(
            "Navicat Premium",
            "Prod",
            &map(&[
                ("Host", "10.0.0.5"),
                ("Port", "3306"),
                ("UserName", "root"),
                ("Database", "shop"),
                ("SSL", "1"),
            ]),
            "reg#Prod".into(),
            &mut result,
        );
        parse_values(
            "Navicat for PostgreSQL",
            "PG",
            &map(&[("Host", "pg.local"), ("Port", "5432"), ("UserName", "pg"), ("Database", "app")]),
            "reg#PG".into(),
            &mut result,
        );
        parse_values(
            "Navicat for Oracle",
            "ERP",
            &map(&[("Host", "ora.local"), ("Port", "1521")]),
            "reg#ERP".into(),
            &mut result,
        );
        assert_eq!(result.candidates.len(), 2);
        let prod = &result.candidates[0];
        assert_eq!(prod.kind, DbKind::Mysql);
        assert_eq!(prod.host.as_deref(), Some("10.0.0.5"));
        assert_eq!(prod.database.as_deref(), Some("shop"));
        assert_eq!(prod.user.as_deref(), Some("root"));
        assert!(prod.ssl);
        let pg = &result.candidates[1];
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(pg.port, Some(5432));
        assert!(result.skipped.iter().any(|s| s.reason.contains("Oracle")));
    }

    #[test]
    fn parses_navicat_fixture_file() {
        let dir = std::env::temp_dir().join(format!("pantala-navicat-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("servers.json"),
            r#"{"connections":[
              {"name":"Fixture My","product":"Navicat Premium","host":"my.local","port":3308,"username":"dev","database":"shop","type":"MySQL","ssl":false},
              {"name":"Fixture SQLite","product":"Navicat for SQLite","database":"C:/data/x.sqlite"}
            ]}"#,
        )
        .unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_fixture(&dir, &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result.candidates.len(), 2);
        assert_eq!(result.candidates[0].port, Some(3308));
        assert_eq!(result.candidates[1].kind, DbKind::Sqlite);
        assert_eq!(result.candidates[1].file_path.as_deref(), Some("C:/data/x.sqlite"));
    }
}
