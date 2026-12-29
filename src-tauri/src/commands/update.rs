//! In-app update download and NSIS installer hand-off.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

use super::error::AppError;

const DOWNLOAD_PREFIX: &str = "https://github.com/SmiLeXio/pantala/releases/download/";
const MAX_INSTALLER_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Clone, Serialize)]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<f64>,
}

fn validate_download_url(raw: &str) -> Result<(), AppError> {
    if !raw.starts_with(DOWNLOAD_PREFIX) {
        return Err(AppError::new(
            "UPDATE.INVALID_URL",
            "更新下载地址不是 Pantala 的 GitHub Release 资源",
        ));
    }
    let url = reqwest::Url::parse(raw)
        .map_err(|_| AppError::new("UPDATE.INVALID_URL", "更新下载地址格式无效"))?;
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || !url.path().starts_with("/SmiLeXio/pantala/releases/download/")
    {
        return Err(AppError::new(
            "UPDATE.INVALID_URL",
            "更新下载地址不是 Pantala 的 GitHub Release 资源",
        ));
    }
    Ok(())
}

fn validate_installer_name(name: &str) -> Result<(), AppError> {
    let ok = name.len() <= 128
        && name.starts_with("Pantala_")
        && name.ends_with("_x64-setup.exe")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !ok {
        return Err(AppError::new(
            "UPDATE.INVALID_FILE",
            "更新安装包文件名无效",
        ));
    }
    Ok(())
}

fn validate_sha256(raw: &str) -> Result<String, AppError> {
    let value = raw.trim().to_ascii_lowercase();
    if value.len() != 64 || !value.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::new(
            "UPDATE.INVALID_DIGEST",
            "发布资源缺少有效的 SHA-256 校验值",
        ));
    }
    Ok(value)
}

fn update_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::new("UPDATE.CACHE_DIR", format!("无法定位缓存目录：{e}")))?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| AppError::io("创建更新缓存目录", &dir, e))?;
    Ok(dir)
}

fn net_error(message: &str, err: impl std::fmt::Display) -> AppError {
    let mut out = AppError::new("UPDATE.DOWNLOAD_FAILED", message);
    out.detail = Some(err.to_string());
    out
}

/// Download a Windows NSIS installer from the Pantala GitHub Release and verify its SHA-256.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    url: String,
    file_name: String,
    expected_sha256: String,
    expected_size: Option<u64>,
) -> Result<String, AppError> {
    validate_download_url(&url)?;
    validate_installer_name(&file_name)?;
    let expected_sha256 = validate_sha256(&expected_sha256)?;
    if let Some(size) = expected_size {
        if size == 0 || size > MAX_INSTALLER_BYTES {
            return Err(AppError::new(
                "UPDATE.INVALID_SIZE",
                "更新安装包大小异常，已中止下载",
            ));
        }
    }

    let dir = update_dir(&app)?;
    let dest = dir.join(&file_name);
    let part = dir.join(format!("{file_name}.part"));

    let client = reqwest::Client::builder()
        .user_agent(format!("Pantala/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| net_error("无法初始化下载客户端", e))?;

    let emit_progress = |downloaded: u64, total: Option<u64>| {
        let percent = total
            .filter(|t| *t > 0)
            .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0));
        let _ = app.emit(
            "update-download-progress",
            DownloadProgress {
                downloaded,
                total,
                percent,
            },
        );
    };

    let result: Result<(u64, Option<u64>), AppError> = async {
        let response = client
            .get(&url)
            .header("Accept", "application/octet-stream")
            .send()
            .await
            .map_err(|e| net_error("连接 GitHub 下载安装包失败", e))?;
        if !response.status().is_success() {
            return Err(AppError::new(
                "UPDATE.DOWNLOAD_FAILED",
                format!("下载安装包失败（HTTP {}）", response.status().as_u16()),
            ));
        }
        let host = response.url().host_str().unwrap_or("").to_string();
        if host != "github.com" && !host.ends_with(".githubusercontent.com") {
            return Err(AppError::new(
                "UPDATE.DOWNLOAD_FAILED",
                "下载被重定向到不受信任的地址",
            ));
        }
        let content_length = response.content_length();
        let total = content_length.or(expected_size);
        if let Some(t) = total {
            if t > MAX_INSTALLER_BYTES {
                return Err(AppError::new(
                    "UPDATE.INVALID_SIZE",
                    "更新安装包大小异常，已中止下载",
                ));
            }
        }

        if part.exists() {
            let _ = tokio::fs::remove_file(&part).await;
        }
        let mut file = tokio::fs::File::create(&part)
            .await
            .map_err(|e| AppError::io("创建临时安装包", &part, e))?;
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        emit_progress(0, total);

        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| net_error("下载安装包时连接中断", e))?;
            downloaded = downloaded
                .checked_add(chunk.len() as u64)
                .ok_or_else(|| AppError::new("UPDATE.INVALID_SIZE", "安装包大小溢出"))?;
            if downloaded > MAX_INSTALLER_BYTES {
                return Err(AppError::new(
                    "UPDATE.INVALID_SIZE",
                    "更新安装包超过大小上限，已中止下载",
                ));
            }
            hasher.update(&chunk);
            file.write_all(&chunk)
                .await
                .map_err(|e| AppError::io("写入临时安装包", &part, e))?;
            if last_emit.elapsed() >= Duration::from_millis(80) {
                last_emit = Instant::now();
                emit_progress(downloaded, total);
            }
        }
        file.flush()
            .await
            .map_err(|e| AppError::io("写入临时安装包", &part, e))?;
        drop(file);

        if let Some(expected) = expected_size {
            if downloaded != expected {
                return Err(AppError::new(
                    "UPDATE.SIZE_MISMATCH",
                    format!("安装包大小不匹配（期望 {expected} 字节，实际 {downloaded} 字节）"),
                ));
            }
        }
        let actual: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if actual != expected_sha256 {
            return Err(AppError::new(
                "UPDATE.DIGEST_MISMATCH",
                "安装包 SHA-256 校验失败，已删除下载文件",
            ));
        }

        if dest.exists() {
            let _ = tokio::fs::remove_file(&dest).await;
        }
        tokio::fs::rename(&part, &dest)
            .await
            .map_err(|e| AppError::io("保存更新安装包", &dest, e))?;
        emit_progress(downloaded, Some(downloaded));
        Ok((downloaded, total))
    }
    .await;

    match result {
        Ok(_) => Ok(dest.to_string_lossy().to_string()),
        Err(err) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(err)
        }
    }
}

fn validate_installer_path(app: &AppHandle, raw: &str) -> Result<PathBuf, AppError> {
    let dir = update_dir(app)?;
    let dir = dir
        .canonicalize()
        .map_err(|e| AppError::io("检查更新缓存目录", &dir, e))?;
    let path = PathBuf::from(raw)
        .canonicalize()
        .map_err(|e| AppError::io("查找已下载的更新安装包", Path::new(raw), e))?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(AppError::new(
            "UPDATE.INVALID_FILE",
            "更新安装包不在应用缓存目录中",
        ));
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::new("UPDATE.INVALID_FILE", "更新安装包文件名无效"))?;
    validate_installer_name(name)?;
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        return Err(AppError::new("UPDATE.INVALID_FILE", "更新安装包格式无效"));
    }
    Ok(path)
}

/// Launch the downloaded NSIS installer silently, request relaunch, then exit Pantala.
#[tauri::command]
pub fn install_update(app: AppHandle, path: String) -> Result<(), AppError> {
    let installer = validate_installer_path(&app, &path)?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = Command::new(&installer);
        cmd.args(["/S", "/UPDATE", "/R"]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map_err(|e| {
            let mut err = AppError::new("UPDATE.INSTALL_FAILED", "无法启动更新安装程序");
            err.detail = Some(e.to_string());
            err
        })?;
    }
    #[cfg(not(windows))]
    {
        let _ = installer;
        return Err(AppError::new(
            "UPDATE.UNSUPPORTED",
            "当前平台不支持自动安装 Windows 安装包",
        ));
    }

    // Give the frontend a moment to receive the success response, then let the
    // NSIS installer replace the binaries and relaunch Pantala (`/R`).
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(500));
        app.exit(0);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_url_must_be_pantala_release_asset() {
        assert!(validate_download_url(
            "https://github.com/SmiLeXio/pantala/releases/download/v0.1.2/Pantala_0.1.2_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_download_url("https://evil.example/Pantala_0.1.2_x64-setup.exe").is_err());
        assert!(validate_download_url(
            "https://github.com/other/repo/releases/download/v0.1.2/Pantala_0.1.2_x64-setup.exe"
        )
        .is_err());
        assert!(validate_download_url(
            "http://github.com/SmiLeXio/pantala/releases/download/v0.1.2/Pantala_0.1.2_x64-setup.exe"
        )
        .is_err());
    }

    #[test]
    fn installer_name_is_restricted() {
        assert!(validate_installer_name("Pantala_0.1.3_x64-setup.exe").is_ok());
        assert!(validate_installer_name("Pantala_0.1.3_x64_en-US.msi").is_err());
        assert!(validate_installer_name("../Pantala_0.1.3_x64-setup.exe").is_err());
        assert!(validate_installer_name("evil.exe").is_err());
        assert!(validate_installer_name("Pantala_0.1.3_x64-setup.exe.part").is_err());
    }

    #[test]
    fn sha256_digest_is_validated_and_lowercased() {
        let digest = "A".repeat(64);
        assert_eq!(validate_sha256(&format!("sha256:{digest}")).unwrap_err().code, "UPDATE.INVALID_DIGEST");
        let value = "5A2CA1476BCE073B637A90B39C607DEC2DB44440F084F464867E2F7B0C702CE0";
        assert_eq!(
            validate_sha256(value).unwrap(),
            "5a2ca1476bce073b637a90b39c607dec2db44440f084f464867e2f7b0c702ce0"
        );
        assert!(validate_sha256("sha256:abc").is_err());
        assert!(validate_sha256(&"g".repeat(64)).is_err());
    }
}
