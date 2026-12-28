use std::path::{Path, PathBuf};

use super::super::model::{DbKind, ImportScanResult};
use super::xml;
use super::{
    candidate, kind_from_name, parse_jdbc_url, push_skip, read_text, unsupported_type_reason,
};

const SOURCE: &str = "jetbrains";

fn is_jetbrains_product(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("datagrip")
        || lower.starts_with("intellijidea")
        || lower.starts_with("intellij")
        || lower.starts_with("idea")
}

fn scan_file(path: &Path, result: &mut ImportScanResult) {
    let text = match read_text(path) {
        Ok(t) => t,
        Err(err) => {
            push_skip(result, SOURCE, &path.display().to_string(), err);
            return;
        }
    };
    let doc = match xml::parse(&text) {
        Ok(d) => d,
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &path.display().to_string(),
                format!("XML 解析失败：{}", err),
            );
            return;
        }
    };
    let mut nodes = Vec::new();
    doc.find_all("data-source", &mut nodes);
    if nodes.is_empty() {
        push_skip(
            result,
            SOURCE,
            &path.display().to_string(),
            "没有 data-source 节点",
        );
        return;
    }
    for node in nodes {
        let name = node
            .attr("name")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("JetBrains 连接")
            .to_string();
        let node_path = format!("{}#{}", path.display(), name);
        let url = node
            .child_text("jdbc-url")
            .or_else(|| node.child_text("url"))
            .unwrap_or_default();
        let driver_raw = node
            .child_text("driver-ref")
            .or_else(|| node.child_text("jdbc-driver"))
            .unwrap_or_default();
        let jdbc = parse_jdbc_url(&url);
        let scheme = url
            .trim()
            .strip_prefix("jdbc:")
            .and_then(|r| r.split(':').next())
            .unwrap_or("")
            .to_string();

        let kind = kind_from_name(&driver_raw)
            .or_else(|| kind_from_name(&scheme))
            .or_else(|| jdbc.as_ref().map(|j| j.kind));
        let Some(kind) = kind else {
            let label = if !driver_raw.is_empty() {
                driver_raw.clone()
            } else if !scheme.is_empty() {
                scheme
            } else {
                url.clone()
            };
            push_skip(result, SOURCE, &node_path, unsupported_type_reason(&label));
            continue;
        };

        let user = node
            .child_text("user-name")
            .or_else(|| node.child_text("user"));
        let source_path = Some(path.display().to_string());

        if kind == DbKind::Sqlite {
            let Some(file_path) = jdbc.as_ref().and_then(|j| j.file_path.clone()) else {
                push_skip(result, SOURCE, &node_path, "无法从 JDBC URL 解析 SQLite 文件路径");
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

        let Some(info) = jdbc else {
            push_skip(result, SOURCE, &node_path, "无法解析 JDBC URL");
            continue;
        };
        if info.host.as_deref().map(str::is_empty).unwrap_or(true) {
            push_skip(result, SOURCE, &node_path, "JDBC URL 缺少主机地址");
            continue;
        }
        result.candidates.push(candidate(
            SOURCE,
            name,
            kind,
            info.host,
            info.port,
            info.database,
            user,
            None,
            info.ssl,
            None,
            source_path,
        ));
    }
}

fn candidate_files(product: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let options = product.join("options").join("dataSources.xml");
    if options.is_file() {
        files.push(options);
    }
    files
}

/// `base` is `%APPDATA%\JetBrains` (or the fixture equivalent).
pub fn scan_base(base: &Path, result: &mut ImportScanResult) {
    if !base.is_dir() {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 JetBrains 配置目录");
        return;
    }
    let entries = match std::fs::read_dir(base) {
        Ok(iter) => iter.filter_map(|e| e.ok()).collect::<Vec<_>>(),
        Err(err) => {
            push_skip(
                result,
                SOURCE,
                &base.display().to_string(),
                format!("无法读取 JetBrains 配置目录：{}", err),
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
        if !is_jetbrains_product(&name) {
            continue;
        }
        for file in candidate_files(&path) {
            scanned += 1;
            scan_file(&file, result);
        }
    }
    if scanned == 0 {
        push_skip(result, SOURCE, &base.display().to_string(), "未找到 dataSources.xml");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_jetbrains_datasources() {
        let dir = std::env::temp_dir().join(format!("pantala-jb-test-{}", uuid::Uuid::new_v4()));
        let options = dir.join("JetBrains").join("DataGrip2025.1").join("options");
        std::fs::create_dir_all(&options).unwrap();
        let file = options.join("dataSources.xml");
        std::fs::write(
            &file,
            r#"<component name="DataSourceManagerImpl" format="xml" multifile-model="true">
  <data-source source="LOCAL" name="Prod PG" uuid="1">
    <driver-ref>postgresql</driver-ref>
    <jdbc-url>jdbc:postgresql://pg.example.com:5432/orders?sslmode=require</jdbc-url>
    <user-name>app</user-name>
  </data-source>
  <data-source source="LOCAL" name="Local MySQL" uuid="2">
    <driver-ref>mysql.8</driver-ref>
    <jdbc-url>jdbc:mysql://127.0.0.1:3306/dev?useSSL=false</jdbc-url>
    <user-name>root</user-name>
  </data-source>
  <data-source source="LOCAL" name="File DB" uuid="3">
    <driver-ref>sqlite</driver-ref>
    <jdbc-url>jdbc:sqlite:C:/data/app.sqlite</jdbc-url>
  </data-source>
  <data-source source="LOCAL" name="MSSQL" uuid="4">
    <driver-ref>sqlserver</driver-ref>
    <jdbc-url>jdbc:sqlserver://localhost:1433;databaseName=master</jdbc-url>
    <user-name>sa</user-name>
  </data-source>
</component>"#,
        )
        .unwrap();
        let mut result = ImportScanResult {
            candidates: vec![],
            skipped: vec![],
        };
        scan_base(&dir.join("JetBrains"), &mut result);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result.candidates.len(), 3);
        let pg = result.candidates.iter().find(|c| c.name == "Prod PG").unwrap();
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(pg.host.as_deref(), Some("pg.example.com"));
        assert_eq!(pg.port, Some(5432));
        assert_eq!(pg.database.as_deref(), Some("orders"));
        assert_eq!(pg.user.as_deref(), Some("app"));
        assert!(pg.ssl);
        let my = result.candidates.iter().find(|c| c.name == "Local MySQL").unwrap();
        assert_eq!(my.kind, DbKind::Mysql);
        assert_eq!(my.port, Some(3306));
        let lite = result.candidates.iter().find(|c| c.name == "File DB").unwrap();
        assert_eq!(lite.kind, DbKind::Sqlite);
        assert_eq!(lite.file_path.as_deref(), Some("C:/data/app.sqlite"));
        assert!(result.skipped.iter().any(|s| s.reason.contains("sqlserver")));
    }
}
