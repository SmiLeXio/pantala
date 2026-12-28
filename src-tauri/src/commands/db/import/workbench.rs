use std::collections::HashMap;
use std::path::Path;

use super::super::model::{DbKind, ImportScanResult};
use super::xml::{self, XmlNode};
use super::{candidate, parse_bool, push_skip, read_text};

const SOURCE: &str = "workbench";

fn parse_file(path: &Path, result: &mut ImportScanResult) {
    let path_str = path.display().to_string();
    let text = match read_text(path) {
        Ok(t) => t,
        Err(err) => {
            push_skip(result, SOURCE, &path_str, err);
            return;
        }
    };
    let doc = match xml::parse(&text) {
        Ok(d) => d,
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &path_str,
                format!("XML 解析失败：{}", err),
            );
            return;
        }
    };
    let mut all = Vec::new();
    doc.descendants(&mut all);
    let connections: Vec<&XmlNode> = all
        .iter()
        .copied()
        .filter(|n| {
            n.name.eq_ignore_ascii_case("value")
                && n.attr("struct-name")
                    .map(|s| s.eq_ignore_ascii_case("workbench.db.mgmt.Connection"))
                    .unwrap_or(false)
        })
        .collect();
    if connections.is_empty() {
        push_skip(result, SOURCE, &path_str, "没有 Workbench 连接条目");
        return;
    }
    for conn in connections {
        let mut values: HashMap<String, String> = HashMap::new();
        let mut nodes = Vec::new();
        conn.descendants(&mut nodes);
        for node in nodes {
            if !node.name.eq_ignore_ascii_case("value") {
                continue;
            }
            let Some(key) = node.attr("key") else { continue };
            let text = node.text_trim();
            if text.is_empty() {
                continue;
            }
            // Outer keys (name, description) win over deeper duplicates.
            values
                .entry(key.to_ascii_lowercase())
                .or_insert_with(|| text.to_string());
        }
        let name = values
            .get("name")
            .cloned()
            .unwrap_or_else(|| "MySQL Workbench 连接".to_string());
        let item_path = format!("{}#{}", path_str, name);
        let Some(host) = values
            .get("hostname")
            .cloned()
            .or_else(|| values.get("host").cloned())
            .filter(|h| !h.trim().is_empty())
        else {
            push_skip(result, SOURCE, &item_path, "缺少主机地址");
            continue;
        };
        let port = values
            .get("port")
            .and_then(|p| p.trim().parse::<u16>().ok())
            .filter(|p| *p > 0);
        let database = values
            .get("schema")
            .or_else(|| values.get("database"))
            .cloned();
        let user = values
            .get("username")
            .or_else(|| values.get("user"))
            .cloned();
        let ssl = parse_bool(
            values
                .get("usessl")
                .or_else(|| values.get("ssl"))
                .map(|v| serde_json::Value::String(v.clone()))
                .as_ref(),
        )
        .unwrap_or(false);
        result.candidates.push(candidate(
            SOURCE,
            name,
            DbKind::Mysql,
            Some(host),
            port,
            database,
            user,
            None,
            ssl,
            None,
            Some(path_str.clone()),
        ));
    }
}

/// `base` is `%APPDATA%\MySQL\Workbench` (or the fixture equivalent).
pub fn scan_base(base: &Path, result: &mut ImportScanResult) {
    if !base.is_dir() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 MySQL Workbench 配置目录");
        return;
    }
    let file = base.join("connections.xml");
    if !file.is_file() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 connections.xml");
        return;
    }
    parse_file(&file, result);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_workbench_connections_xml() {
        let dir = std::env::temp_dir().join(format!("pantala-wb-test-{}", uuid::Uuid::new_v4()));
        let wb = dir.join("MySQL").join("Workbench");
        std::fs::create_dir_all(&wb).unwrap();
        std::fs::write(
            wb.join("connections.xml"),
            r#"<?xml version="1.0"?>
<data>
  <value type="object" struct-name="workbench.db.mgmt.Connection" id="{1}">
    <value type="string" key="name">Local Shop</value>
    <value type="object" key="connection_parameters" struct-name="db.mgmt.Connection">
      <value type="string" key="hostName">127.0.0.1</value>
      <value type="string" key="port">3308</value>
      <value type="string" key="userName">root</value>
      <value type="string" key="schema">shop</value>
      <value type="string" key="useSSL">1</value>
    </value>
  </value>
  <value type="object" struct-name="workbench.db.mgmt.Connection" id="{2}">
    <value type="string" key="name">Empty Host</value>
    <value type="object" key="connection_parameters" struct-name="db.mgmt.Connection">
      <value type="string" key="hostName"></value>
    </value>
  </value>
</data>"#,
        )
        .unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_base(&wb, &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result.candidates.len(), 1);
        let c = &result.candidates[0];
        assert_eq!(c.name, "Local Shop");
        assert_eq!(c.kind, DbKind::Mysql);
        assert_eq!(c.host.as_deref(), Some("127.0.0.1"));
        assert_eq!(c.port, Some(3308));
        assert_eq!(c.database.as_deref(), Some("shop"));
        assert_eq!(c.user.as_deref(), Some("root"));
        assert!(c.ssl);
        assert_eq!(result.skipped.len(), 1);
        assert!(result.skipped[0].reason.contains("主机"));
    }
}
