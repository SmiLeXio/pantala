use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::{Match, WalkBuilder};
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

/// Global gitignore matcher, built at most once (reading git config is not free).
fn global_gitignore() -> &'static Gitignore {
    static GLOBAL: OnceLock<Gitignore> = OnceLock::new();
    GLOBAL.get_or_init(|| Gitignore::global().0)
}

/// Build ignore matchers for `dir` and its ancestors, deepest first.
/// Mirrors the rules `WalkBuilder` applies for a shallow listing (.ignore,
/// .gitignore, repo-local exclude and the global gitignore).
fn ignore_matchers(dir: &Path) -> Vec<Gitignore> {
    let mut out = Vec::new();
    let mut cur = Some(dir);
    while let Some(d) = cur {
        let has_ignore = d.join(".ignore").is_file();
        let has_gitignore = d.join(".gitignore").is_file();
        let exclude = d.join(".git").join("info").join("exclude");
        let has_exclude = exclude.is_file();
        if has_ignore || has_gitignore || has_exclude {
            let mut builder = GitignoreBuilder::new(d);
            // Same directory: .ignore takes precedence over .gitignore, and the
            // repo-local exclude file is the weakest of the three.
            if has_gitignore {
                let _ = builder.add(&d.join(".gitignore"));
            }
            if has_exclude {
                let _ = builder.add(&exclude);
            }
            if has_ignore {
                let _ = builder.add(&d.join(".ignore"));
            }
            if let Ok(gi) = builder.build() {
                if !gi.is_empty() {
                    out.push(gi);
                }
            }
        }
        cur = d.parent();
    }
    out
}

fn is_ignored(path: &Path, is_dir: bool, matchers: &[Gitignore]) -> bool {
    for gi in matchers {
        match gi.matched(path, is_dir) {
            Match::Ignore(_) => return true,
            Match::Whitelist(_) => return false,
            Match::None => {}
        }
    }
    matches!(global_gitignore().matched(path, is_dir), Match::Ignore(_))
}

#[cfg(windows)]
fn has_hidden_attribute(entry: &fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    entry
        .metadata()
        .map(|md| md.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0)
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn has_hidden_attribute(_entry: &fs::DirEntry) -> bool {
    false
}

/// List one directory level (non-recursive), applying .gitignore/.ignore and hidden rules.
/// Directories first, then by name (case-insensitive).
///
/// This reads the directory with `fs::read_dir` and applies ignore rules
/// directly. `ignore::WalkBuilder` adds noticeable per-entry overhead on
/// Windows, which made large single directories (e.g. 1000 modules) take
/// hundreds of milliseconds before the first sidebar paint.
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

    let matchers = if options.show_ignored {
        Vec::new()
    } else {
        ignore_matchers(&dir)
    };

    let read = fs::read_dir(&dir).map_err(|e| AppError::io("读取文件夹", &dir, e))?;
    let mut entries = Vec::new();
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        // `.git` is always skipped (even when hidden files are shown).
        if name == ".git" {
            continue;
        }
        let is_dir = item
            .file_type()
            .map(|t| t.is_dir())
            .unwrap_or_else(|_| item.path().is_dir());
        if !options.show_hidden && (name.starts_with('.') || has_hidden_attribute(&item)) {
            continue;
        }
        let entry_path = item.path();
        if !options.show_ignored && is_ignored(&entry_path, is_dir, &matchers) {
            continue;
        }
        entries.push(DirEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            is_dir,
        });
    }

    entries.sort_by_cached_key(|e| (!e.is_dir, e.name.to_lowercase()));
    Ok(entries)
}

/// Text file contents plus the metadata needed to save it back unchanged.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    /// UTF-8 text with `\r\n` normalised to `\n`.
    pub content: String,
    /// One of: `utf-8`, `utf-8-bom`, `gbk`, `utf-16le`, `utf-16be`.
    pub encoding: String,
    /// Dominant line ending: `\n` or `\r\n`.
    pub eol: String,
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> String {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        })
        .collect();
    String::from_utf16_lossy(&units)
}

/// Decode bytes using BOM sniffing, strict UTF-8 and finally a GBK fallback.
fn decode_bytes(bytes: &[u8]) -> (String, &'static str) {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return (decode_utf16(&bytes[2..], true), "utf-16le");
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return (decode_utf16(&bytes[2..], false), "utf-16be");
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (
            String::from_utf8_lossy(&bytes[3..]).into_owned(),
            "utf-8-bom",
        );
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return (text.to_string(), "utf-8");
    }
    // Legacy Chinese text (GBK / GB18030 superset); fall back to lossy UTF-8 if that fails.
    if let Some(text) = encoding_rs::GBK.decode_without_bom_handling_and_without_replacement(bytes) {
        return (text.into_owned(), "gbk");
    }
    (String::from_utf8_lossy(bytes).into_owned(), "utf-8")
}

fn encode_text(content: &str, encoding: &str, eol: &str) -> Result<Vec<u8>, AppError> {
    let text = if eol == "\r\n" {
        content.replace('\n', "\r\n")
    } else {
        content.to_string()
    };
    let mut out = Vec::with_capacity(text.len());
    match encoding {
        "utf-8-bom" => {
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
        }
        "utf-16le" => {
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
        }
        "utf-16be" => {
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
        }
        "gbk" => {
            let (encoded, _, had_errors) = encoding_rs::GBK.encode(&text);
            if had_errors {
                return Err(AppError::new(
                    "FS.ENCODING",
                    "当前文件编码为 GBK，内容包含 GBK 无法表示的字符；请先改用 UTF-8 保存",
                ));
            }
            out.extend_from_slice(&encoded);
        }
        _ => out.extend_from_slice(text.as_bytes()),
    }
    Ok(out)
}

/// Read a text file: BOM sniffing, UTF-8 first, GBK fallback. Line endings are
/// normalised to `\n` in `content`; the original EOL and encoding are reported separately.
#[tauri::command]
pub fn read_file(path: String) -> Result<FileContent, AppError> {
    let file = PathBuf::from(&path);
    let bytes = fs::read(&file).map_err(|e| AppError::io("读取文件", &file, e))?;

    let is_utf16 = bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]);
    if !is_utf16 && bytes.contains(&0) {
        return Err(AppError::new(
            "FS.BINARY",
            format!("暂不支持打开二进制文件：{}", file.display()),
        ));
    }

    let (raw, encoding) = decode_bytes(&bytes);
    let eol = if raw.contains("\r\n") { "\r\n" } else { "\n" };
    let content = raw.replace("\r\n", "\n");
    Ok(FileContent {
        content,
        encoding: encoding.to_string(),
        eol: eol.to_string(),
    })
}

/// Write a file atomically: write to a temp file in the same directory, then rename over it.
/// `content` is expected to use `\n` line endings; `eol` and `encoding` restore the original format.
#[tauri::command]
pub fn write_file_atomic(
    path: String,
    content: String,
    encoding: Option<String>,
    eol: Option<String>,
) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    let parent = target
        .parent()
        .ok_or_else(|| AppError::new("FS.INVALID_PATH", format!("无效的文件路径：{}", path)))?;
    let file_name = target
        .file_name()
        .ok_or_else(|| AppError::new("FS.INVALID_PATH", format!("无效的文件路径：{}", path)))?
        .to_string_lossy();
    let encoding = encoding.unwrap_or_else(|| "utf-8".to_string());
    let eol = eol.unwrap_or_else(|| "\n".to_string());
    let bytes = encode_text(&content, &encoding, &eol)?;

    if let Err(err) = fs::create_dir_all(parent) {
        return Err(AppError::io("创建目录", parent, err));
    }

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = parent.join(format!(".{}.{}.{}.tmp", file_name, std::process::id(), nanos));

    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&bytes)?;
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

/// Version of the running app (used by the update checker).
#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Absolute path of the user settings file (`settings.json` in the app config dir).
#[tauri::command]
pub fn settings_path(app: tauri::AppHandle) -> Result<String, AppError> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::new("CONFIG.PATH", format!("无法确定配置目录：{}", e)))?;
    Ok(dir.join("settings.json").to_string_lossy().into_owned())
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

/// Open an http(s) URL in the user's default browser (terminal Ctrl+click links).
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), AppError> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(AppError::new(
            "SHELL.INVALID_URL",
            format!("不是有效的 http / https 链接：{}", url),
        ));
    }
    let open_err = |e: std::io::Error| AppError {
        code: "SHELL.OPEN_URL".to_string(),
        message: format!("打开链接失败：{}", trimmed),
        detail: Some(e.to_string()),
    };

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .arg("url.dll,FileProtocolHandler")
            .arg(trimmed)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(open_err)?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(open_err)?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(open_err)?;
    }
    Ok(())
}

/// Read raw bytes (used by Markdown previews for local images). Capped to keep
/// an accidental huge file from blocking the IPC channel.
#[tauri::command]
pub fn read_binary_file(path: String) -> Result<Vec<u8>, AppError> {
    const MAX_BYTES: u64 = 32 * 1024 * 1024;
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(|e| AppError::io("读取文件", &p, e))?;
    if meta.len() > MAX_BYTES {
        return Err(AppError::new(
            "FS.TOO_LARGE",
            format!("文件过大（上限 32 MB）：{}", p.display()),
        ));
    }
    fs::read(&p).map_err(|e| AppError::io("读取文件", &p, e))
}

/// Write raw bytes, creating parent directories as needed (pasted Markdown images).
#[tauri::command]
pub fn write_binary_file(path: String, data: Vec<u8>) -> Result<(), AppError> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::io("创建目录", parent, e))?;
    }
    let mut file = fs::File::create(&p).map_err(|e| AppError::io("写入文件", &p, e))?;
    file.write_all(&data)
        .map_err(|e| AppError::io("写入文件", &p, e))?;
    Ok(())
}
