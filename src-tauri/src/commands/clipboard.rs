use super::error::AppError;

/// Write text to the OS clipboard. Done in Rust so it never depends on browser focus/permissions.
#[tauri::command]
pub fn copy_to_clipboard(text: String) -> Result<(), AppError> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| AppError {
        code: "CLIPBOARD.OPEN".to_string(),
        message: "无法访问系统剪贴板".to_string(),
        detail: Some(e.to_string()),
    })?;
    clipboard.set_text(text).map_err(|e| AppError {
        code: "CLIPBOARD.WRITE".to_string(),
        message: "写入剪贴板失败".to_string(),
        detail: Some(e.to_string()),
    })?;
    Ok(())
}
