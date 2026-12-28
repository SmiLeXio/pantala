use keyring::Entry;

use super::model::DbResult;
use crate::commands::error::AppError;

const SERVICE: &str = "com.pantala.editor.db";

fn entry(connection_id: &str) -> DbResult<Entry> {
    Entry::new(SERVICE, connection_id)
        .map_err(|e| AppError::new("DB.SECRET", format!("无法访问系统凭据管理器：{}", e)))
}

pub fn set_password(connection_id: &str, password: &str) -> DbResult<()> {
    entry(connection_id)?
        .set_password(password)
        .map_err(|e| AppError::new("DB.SECRET", format!("保存密码失败：{}", e)))
}

pub fn delete_password(connection_id: &str) -> DbResult<()> {
    match entry(connection_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::new(
            "DB.SECRET",
            format!("删除已保存密码失败：{}", e),
        )),
    }
}

/// Returns `Ok(None)` when no password is stored, and an error only for actual keyring failures.
pub fn get_password(connection_id: &str) -> DbResult<Option<String>> {
    match entry(connection_id)?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::new(
            "DB.SECRET",
            format!("读取系统凭据管理器失败：{}", e),
        )),
    }
}

/// True when a credential exists; keyring failures are treated as "unknown / absent" for listing.
pub fn has_password(connection_id: &str) -> bool {
    matches!(get_password(connection_id), Ok(Some(_)))
}
