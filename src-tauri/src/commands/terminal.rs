//! Open the system terminal in a workspace directory.

use std::path::Path;
use std::process::Command;

use super::error::AppError;

/// Open an external terminal window at `path` (or the parent directory if `path`
/// points at a file). Returns immediately after launching the terminal process.
#[tauri::command]
pub fn open_terminal(path: String) -> Result<(), AppError> {
    let raw = Path::new(&path);
    let dir = if raw.is_file() {
        raw.parent().map(Path::to_path_buf)
    } else if raw.is_dir() {
        Some(raw.to_path_buf())
    } else {
        None
    };
    let Some(dir) = dir else {
        return Err(AppError::new(
            "TERMINAL.NO_DIR",
            format!("目录不存在，无法打开终端：{}", path),
        ));
    };
    let dir_str = dir.to_string_lossy().into_owned();

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Prefer Windows Terminal when available; fall back to cmd.exe.
        if Command::new("wt.exe")
            .args(["-d", &dir_str])
            .current_dir(&dir)
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", "cmd.exe", "/K"])
            .current_dir(&dir)
            .creation_flags(CREATE_NO_WINDOW);
        return cmd.spawn().map(|_| ()).map_err(|e| AppError {
            code: "TERMINAL.FAILED".to_string(),
            message: "无法打开外部终端".to_string(),
            detail: Some(e.to_string()),
        });
    }

    #[cfg(not(windows))]
    {
        for (program, args) in [
            ("x-terminal-emulator", vec![dir_str.as_str()]),
            ("gnome-terminal", vec!["--working-directory", dir_str.as_str()]),
            ("konsole", vec!["--workdir", dir_str.as_str()]),
            ("xterm", vec![dir_str.as_str()]),
        ] {
            if Command::new(program)
                .args(&args)
                .current_dir(&dir)
                .spawn()
                .is_ok()
            {
                return Ok(());
            }
        }
        Err(AppError {
            code: "TERMINAL.FAILED".to_string(),
            message: "无法打开外部终端".to_string(),
            detail: None,
        })
    }
}
