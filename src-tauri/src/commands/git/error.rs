//! Classified Git errors: Chinese prompt + actionable next steps + raw output reference.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAction {
    pub label: String,
    /// Action identifier handled by the frontend (`retry`, `pull`, `view-output`, ...).
    pub command: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitError {
    pub code: String,
    pub title: String,
    pub message: String,
    pub detail: Option<String>,
    pub actions: Vec<GitAction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outlog_id: Option<u64>,
}

impl GitError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        let message = message.into();
        Self {
            code: code.to_string(),
            title: message.clone(),
            message,
            detail: None,
            actions: Vec::new(),
            outlog_id: None,
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("git.invalid", message)
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        let detail = detail.into();
        let trimmed = detail.trim();
        if !trimmed.is_empty() {
            self.detail = Some(crate::commands::git::truncate_detail(trimmed));
        }
        self
    }

    pub fn with_outlog(mut self, id: Option<u64>) -> Self {
        self.outlog_id = id;
        self
    }

    pub fn with_actions(mut self, actions: Vec<GitAction>) -> Self {
        self.actions = actions;
        self
    }

    pub fn unavailable(detail: impl Into<String>) -> Self {
        Self::new(
            "git.unavailable",
            "无法运行 git，请确认已安装 Git 并加入 PATH",
        )
        .with_detail(detail)
        .with_actions(vec![act("重试", "retry")])
    }

    /// Map raw git stderr/stdout to one of the documented error categories.
    pub fn classify(action: &str, raw: &str) -> Self {
        let lower = raw.to_lowercase();
        let has = |needles: &[&str]| needles.iter().any(|n| lower.contains(n));

        if has(&["not a git repository"]) {
            return Self::new("git.not_a_repo", "当前文件夹不是 Git 仓库")
                .with_detail(raw)
                .with_actions(vec![act("初始化仓库", "init")]);
        }
        if has(&[
            "could not read username",
            "could not read password",
            "authentication failed",
            "terminal prompts disabled",
            "invalid username or password",
            "logon failed",
            "support for password authentication was removed",
        ]) {
            return Self::new("git.auth", "远程仓库需要登录")
                .with_detail(raw)
                .with_actions(vec![
                    act("重试", "retry"),
                    act("打开凭据管理器", "credentials"),
                ]);
        }
        if has(&[
            "non-fast-forward",
            "fetch first",
            "[rejected]",
            "failed to push some refs",
            "updates were rejected",
        ]) {
            return Self::new("git.non_fast_forward", "远端有你本地没有的新提交")
                .with_detail(raw)
                .with_actions(vec![act("先拉取", "pull")]);
        }
        if has(&["divergent branches", "need to specify how to reconcile"]) {
            return Self::new("git.divergent", "本地与远端已分叉")
                .with_detail(raw)
                .with_actions(vec![
                    act("变基并拉取", "pull-rebase"),
                    act("合并并拉取", "pull-merge"),
                ]);
        }
        if has(&[
            "conflict",
            "automatic merge failed",
            "could not apply",
            "fix conflicts",
            "you need to resolve your current index first",
        ]) {
            return Self::new("git.conflict", "有冲突文件需要解决")
                .with_detail(raw)
                .with_actions(vec![act("查看冲突", "view-conflict")]);
        }
        if has(&[
            "would be overwritten by",
            "would be overwritten",
            "local changes to the following files would be lost",
            "please commit your changes or stash them",
        ]) {
            return Self::new("git.dirty", "工作区改动会被覆盖")
                .with_detail(raw)
                .with_actions(vec![
                    act("先提交", "commit"),
                    act("暂存改动", "stage-all"),
                ]);
        }
        if has(&[
            "please tell me who you are",
            "unable to auto-detect email",
            "empty ident name",
            "author name () is not",
        ]) {
            return Self::new("git.identity", "未配置 Git 用户名 / 邮箱")
                .with_detail(raw)
                .with_actions(vec![act("去设置", "settings")]);
        }
        if has(&[
            "could not resolve host",
            "timed out",
            "failed to connect",
            "connection reset",
            "connection refused",
            "unable to access",
            "could not read from remote repository",
            "network is unreachable",
        ]) {
            return Self::new("git.network", "连不上远程")
                .with_detail(raw)
                .with_actions(vec![act("重试", "retry")]);
        }
        if has(&["permission denied", "access denied", "operation not permitted"]) {
            return Self::new("git.permission", "没有权限")
                .with_detail(raw)
                .with_actions(vec![act("查看输出", "view-output")]);
        }
        if has(&[
            "not possible to fast-forward",
            "cannot fast-forward",
            "not possible to fast-forward, aborting",
        ]) {
            return Self::new("git.ff_only", "不能快进合并")
                .with_detail(raw)
                .with_actions(vec![
                    act("改用合并", "pull-merge"),
                    act("改用变基", "pull-rebase"),
                ]);
        }

        let title = format!("Git {}失败", action);
        Self::new("git.failed", title)
            .with_detail(raw)
            .with_actions(vec![act("查看输出", "view-output")])
    }
}

fn act(label: &str, command: &str) -> GitAction {
    GitAction {
        label: label.to_string(),
        command: command.to_string(),
    }
}

impl From<GitError> for crate::commands::error::AppError {
    fn from(err: GitError) -> Self {
        crate::commands::error::AppError {
            code: err.code,
            message: err.message,
            detail: err.detail,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_documented_categories() {
        let cases = [
            ("fatal: not a git repository", "git.not_a_repo"),
            ("fatal: could not read Username for 'https://x'", "git.auth"),
            ("! [rejected] main -> main (non-fast-forward)", "git.non_fast_forward"),
            ("fatal: Need to specify how to reconcile divergent branches", "git.divergent"),
            ("CONFLICT (content): Merge conflict in a.txt", "git.conflict"),
            ("error: Your local changes to the following files would be overwritten by merge", "git.dirty"),
            ("*** Please tell me who you are.", "git.identity"),
            ("fatal: Permission denied", "git.permission"),
            ("fatal: unable to access 'x': Could not resolve host: x", "git.network"),
            ("fatal: Not possible to fast-forward, aborting.", "git.ff_only"),
            ("fatal: something else", "git.failed"),
        ];
        for (raw, code) in cases {
            assert_eq!(GitError::classify("操作", raw).code, code, "raw={raw}");
        }
    }

    #[test]
    fn fallback_has_view_output_action() {
        let err = GitError::classify("提交", "boom");
        assert_eq!(err.actions.len(), 1);
        assert_eq!(err.actions[0].command, "view-output");
        assert!(err.message.contains("提交"));
    }
}
