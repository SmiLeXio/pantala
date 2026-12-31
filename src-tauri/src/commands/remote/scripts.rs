//! Script command templates: `{{name}}` (required) and `{{name:default}}`
//! (optional with default). Variable names may contain Unicode letters, so
//! Chinese parameter names like `{{目录:/var/www}}` work.

use std::collections::{HashMap, HashSet};

use regex::Regex;

use super::types::TemplateParam;
use crate::commands::error::AppError;

fn template_regex() -> Regex {
    Regex::new(r"\{\{([^{}:]+)(?::([^{}]*))?\}\}").expect("valid template regex")
}

pub fn params(command: &str) -> Vec<TemplateParam> {
    let re = template_regex();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for caps in re.captures_iter(command) {
        let name = caps.get(1).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let default = caps.get(2).map(|m| m.as_str().to_string());
        out.push(TemplateParam {
            name,
            required: default.is_none(),
            default_value: default,
        });
    }
    out
}

pub fn expand(command: &str, values: &HashMap<String, String>) -> Result<String, AppError> {
    let re = template_regex();
    let mut missing: Vec<String> = Vec::new();
    let expanded = re.replace_all(command, |caps: &regex::Captures| {
        let name = caps.get(1).map(|m| m.as_str().trim()).unwrap_or("");
        let default = caps.get(2).map(|m| m.as_str());
        let provided = values
            .get(name)
            .or_else(|| values.get(caps.get(1).map(|m| m.as_str()).unwrap_or("")))
            .map(|v| v.as_str())
            .filter(|v| !v.is_empty());
        match provided.or(default) {
            Some(value) => value.to_string(),
            None => {
                if !missing.iter().any(|m| m == name) {
                    missing.push(name.to_string());
                }
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            }
        }
    });
    if !missing.is_empty() {
        return Err(AppError {
            code: "REMOTE.SCRIPT.MISSING_PARAMS".to_string(),
            message: format!("缺少必填参数：{}", missing.join("、")),
            detail: Some(missing.join(", ")),
        });
    }
    Ok(expanded.into_owned())
}

/// Filter scripts applicable to a host: explicit all-hosts flag, host id, or
/// any of the host's groups.
#[allow(dead_code)]
pub fn applies_to_host(
    target_all: bool,
    target_host_ids: &[String],
    target_groups: &[String],
    host_id: &str,
    host_group: Option<&str>,
) -> bool {
    if target_all {
        return true;
    }
    if target_host_ids.iter().any(|id| id == host_id) {
        return true;
    }
    if let Some(group) = host_group {
        if target_groups.iter().any(|g| g == group) {
            return true;
        }
    }
    // An unconfigured target list falls back to "all hosts" so new scripts are
    // immediately usable from the quick bar.
    target_host_ids.is_empty() && target_groups.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn values(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn params_detects_required_optional_and_unicode() {
        let list = params("df -h {{path:/var/log}} && tail -n {{lines}} {{说明:默认 值}} {{说明:again}}");
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].name, "path");
        assert!(!list[0].required);
        assert_eq!(list[0].default_value.as_deref(), Some("/var/log"));
        assert_eq!(list[1].name, "lines");
        assert!(list[1].required);
        assert_eq!(list[1].default_value, None);
        assert_eq!(list[2].name, "说明");
        assert!(!list[2].required);
        assert_eq!(list[2].default_value.as_deref(), Some("默认 值"));
    }

    #[test]
    fn params_ignores_plain_braces_and_empty_names() {
        assert!(params("echo ${HOME} {{}} {} {{ }}").iter().all(|p| !p.name.is_empty()));
        // " " trims to empty and must be skipped
        assert!(params("{{ }}").is_empty());
    }

    #[test]
    fn expand_prefers_values_then_defaults() {
        let cmd = "cd {{目录:/var/www}} && ls {{file}}";
        let out = expand(cmd, &values(&[("目录", "/srv"), ("file", "a.txt")])).unwrap();
        assert_eq!(out, "cd /srv && ls a.txt");
        let out = expand(cmd, &values(&[("file", "b.txt")])).unwrap();
        assert_eq!(out, "cd /var/www && ls b.txt");
    }

    #[test]
    fn expand_errors_when_required_missing() {
        let err = expand("rm {{target}} {{target}}", &HashMap::new()).unwrap_err();
        assert_eq!(err.code, "REMOTE.SCRIPT.MISSING_PARAMS");
        assert_eq!(err.detail.as_deref(), Some("target"));
    }

    #[test]
    fn applies_to_host_respects_targets() {
        let ids = vec!["h1".to_string()];
        let groups = vec!["prod".to_string()];
        assert!(applies_to_host(true, &[], &[], "h2", None));
        assert!(applies_to_host(false, &ids, &groups, "h1", None));
        assert!(applies_to_host(false, &ids, &groups, "h2", Some("prod")));
        assert!(!applies_to_host(false, &ids, &groups, "h2", Some("dev")));
        assert!(applies_to_host(false, &[], &[], "h2", Some("dev")));
    }
}
