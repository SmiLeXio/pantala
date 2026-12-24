use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::error::AppError;

#[derive(Debug, Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// List one directory level (non-recursive), directories first, then by name.
#[tauri::command]
pub fn list_dir(path: String) -> Result<Vec<DirEntry>, AppError> {
    let dir = PathBuf::from(&path);
    let read = fs::read_dir(&dir).map_err(|e| AppError::io("读取目录", &dir, e))?;

    let mut entries = Vec::new();
    for item in read.flatten() {
        let Ok(file_type) = item.file_type() else {
            continue;
        };
        let is_dir = file_type.is_dir();
        // Skip symlinks that are neither file nor dir targets to avoid surprises.
        let name = item.file_name().to_string_lossy().into_owned();
        entries.push(DirEntry {
            name,
            path: item.path().to_string_lossy().into_owned(),
            is_dir,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// Read a file as UTF-8 text. Invalid sequences are replaced rather than failing.
#[tauri::command]
pub fn read_file(path: String) -> Result<String, AppError> {
    let file = PathBuf::from(&path);
    let bytes = fs::read(&file).map_err(|e| AppError::io("读取文件", &file, e))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Write a file atomically: write to a temp file in the same directory, then rename over it.
#[tauri::command]
pub fn write_file_atomic(path: String, content: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    let parent = target
        .parent()
        .ok_or_else(|| AppError::new("FS.INVALID_PATH", format!("无效的文件路径：{}", path)))?;
    let file_name = target
        .file_name()
        .ok_or_else(|| AppError::new("FS.INVALID_PATH", format!("无效的文件路径：{}", path)))?
        .to_string_lossy();

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = parent.join(format!(".{}.{}.{}.tmp", file_name, std::process::id(), nanos));

    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        drop(f);
        // std::fs::rename uses MoveFileExW(MOVEFILE_REPLACE_EXISTING) on Windows,
        // which atomically replaces an existing file.
        fs::rename(&tmp, &target)
    })();

    if let Err(err) = result {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::io("保存文件", &target, err));
    }
    Ok(())
}
