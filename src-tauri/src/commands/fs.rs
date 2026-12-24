use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

use super::error::AppError;

#[derive(Debug, Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Default, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ListOptions {
    pub show_hidden: bool,
    pub show_ignored: bool,
}

/// Build a WalkBuilder that applies the workspace ignore/hidden rules.
/// `.git` is always skipped (even when hidden files are shown) to keep the tree readable.
pub fn walk_builder(root: &Path, options: ListOptions, max_depth: Option<usize>) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(!options.show_hidden)
        .git_ignore(!options.show_ignored)
        .git_exclude(!options.show_ignored)
        .git_global(!options.show_ignored)
        .ignore(!options.show_ignored)
        .parents(!options.show_ignored)
        .require_git(false)
        .follow_links(false)
        .max_depth(max_depth)
        .filter_entry(|entry| entry.depth() == 0 || entry.file_name() != ".git");
    builder
}

/// List one directory level (non-recursive), applying .gitignore/.ignore and hidden rules.
/// Directories first, then by name (case-insensitive).
#[tauri::command]
pub fn list_dir(path: String, options: Option<ListOptions>) -> Result<Vec<DirEntry>, AppError> {
    let dir = PathBuf::from(&path);
    let options = options.unwrap_or_default();
    if !dir.is_dir() {
        return Err(AppError::new(
            "FS.NOT_A_DIRECTORY",
            format!("不是有效的文件夹：{}", dir.display()),
        ));
    }

    let mut entries = Vec::new();
    for item in walk_builder(&dir, options, Some(1)).build().flatten() {
        if item.depth() == 0 {
            continue;
        }
        let Some(file_type) = item.file_type() else {
            continue;
        };
        entries.push(DirEntry {
            name: item.file_name().to_string_lossy().into_owned(),
            path: item.path().to_string_lossy().into_owned(),
            is_dir: file_type.is_dir(),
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

/// Reject empty names, path separators and traversal segments.
fn validate_name(name: &str) -> Result<(), AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::new("FS.INVALID_NAME", "名称不能为空"));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(AppError::new("FS.INVALID_NAME", "名称无效"));
    }
    if trimmed.contains(['/', '\\', '\0']) {
        return Err(AppError::new("FS.INVALID_NAME", "名称不能包含路径分隔符"));
    }
    let invalid_windows = ['<', '>', ':', '"', '|', '?', '*'];
    if cfg!(windows) && trimmed.contains(invalid_windows) {
        return Err(AppError::new(
            "FS.INVALID_NAME",
            "名称包含 Windows 不允许的字符（< > : \" | ? *）",
        ));
    }
    Ok(())
}

fn parent_dir(parent: &str) -> Result<PathBuf, AppError> {
    let dir = PathBuf::from(parent);
    if !dir.is_dir() {
        return Err(AppError::new(
            "FS.NOT_A_DIRECTORY",
            format!("目标文件夹不存在：{}", parent),
        ));
    }
    Ok(dir)
}

/// Create a new empty file inside `parent`. Fails if it already exists.
#[tauri::command]
pub fn create_file(parent: String, name: String) -> Result<String, AppError> {
    let name = name.trim();
    validate_name(name)?;
    let dir = parent_dir(&parent)?;
    let target = dir.join(name);
    if target.exists() {
        return Err(AppError::new(
            "FS.ALREADY_EXISTS",
            format!("已存在同名文件或文件夹：{}", name),
        ));
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| AppError::io("新建文件", &target, e))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Create a new directory inside `parent`.
#[tauri::command]
pub fn create_dir(parent: String, name: String) -> Result<String, AppError> {
    let name = name.trim();
    validate_name(name)?;
    let dir = parent_dir(&parent)?;
    let target = dir.join(name);
    if target.exists() {
        return Err(AppError::new(
            "FS.ALREADY_EXISTS",
            format!("已存在同名文件或文件夹：{}", name),
        ));
    }
    fs::create_dir(&target).map_err(|e| AppError::io("新建文件夹", &target, e))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Rename a file or directory in place. `new_name` is a bare name, not a path.
#[tauri::command]
pub fn rename_path(path: String, new_name: String) -> Result<String, AppError> {
    let new_name = new_name.trim();
    validate_name(new_name)?;
    let source = PathBuf::from(&path);
    let parent = source
        .parent()
        .ok_or_else(|| AppError::new("FS.INVALID_PATH", format!("无效的路径：{}", path)))?;
    let target = parent.join(new_name);
    if source == target {
        return Ok(source.to_string_lossy().into_owned());
    }
    if !source.exists() {
        return Err(AppError::new(
            "FS.NOT_FOUND",
            format!("文件或文件夹不存在：{}", path),
        ));
    }
    // On Windows names are case-insensitive, so "a.txt" -> "A.txt" must be allowed.
    let same_ignore_case = source
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case(new_name))
        .unwrap_or(false)
        && source.exists();
    if !same_ignore_case && target.exists() {
        return Err(AppError::new(
            "FS.ALREADY_EXISTS",
            format!("已存在同名文件或文件夹：{}", new_name),
        ));
    }
    fs::rename(&source, &target).map_err(|e| AppError::io("重命名", &source, e))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Move a file or directory to the OS recycle bin / trash.
#[tauri::command]
pub fn delete_path(path: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(AppError::new(
            "FS.NOT_FOUND",
            format!("文件或文件夹不存在：{}", path),
        ));
    }
    trash::delete(&target).map_err(|e| AppError {
        code: "FS.TRASH_FAILED".to_string(),
        message: format!("移入回收站失败：{}", target.display()),
        detail: Some(e.to_string()),
    })?;
    Ok(())
}

/// Show the file/folder in the system file manager (Explorer on Windows).
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(AppError::new(
            "FS.NOT_FOUND",
            format!("路径不存在：{}", path),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = std::process::Command::new("explorer.exe");
        if target.is_dir() {
            cmd.arg(&target);
        } else {
            cmd.arg(format!("/select,{}", target.display()));
        }
        cmd.creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| AppError::io("打开资源管理器", &target, e))?;
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if target.is_dir() {
            cmd.arg(&target);
        } else {
            cmd.arg("-R").arg(&target);
        }
        cmd.spawn()
            .map_err(|e| AppError::io("打开访达", &target, e))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = if target.is_dir() {
            target.clone()
        } else {
            target.parent().map(Path::to_path_buf).unwrap_or(target.clone())
        };
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| AppError::io("打开文件管理器", &target, e))?;
    }
    Ok(())
}
