use std::fmt;
use std::path::Path;

use serde::Serialize;

/// Unified error shape returned to the frontend: `{ code, message, detail }`.
#[derive(Debug, Serialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            detail: None,
        }
    }

    pub fn io(action: &str, path: &Path, err: std::io::Error) -> Self {
        Self {
            code: format!("io.{}", err.kind()).to_uppercase(),
            message: format!("{}失败：{}", action, path.display()),
            detail: Some(err.to_string()),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}
