//! SSH transport: host-key verification, authentication and interactive
//! terminal channels bridged to the existing xterm terminal events.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, Handle, Handler};
use russh::keys::agent::client::AgentClient;
use russh::keys::agent::AgentIdentity;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;

use super::known_hosts::{self, KeyCheck};
use super::store;
use super::types::{
    HostKeyPrompt, RemoteHost, SshConnectResult, SshStateEvent, TerminalExitEvent,
};
use super::RemoteState;
use crate::commands::error::AppError;

#[derive(Debug, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct ConnectOptions {
    /// One-time password override (used when the user did not save a password).
    pub secret: Option<String>,
    /// One-time private key passphrase override.
    pub passphrase: Option<String>,
    /// SHA256 fingerprint the user explicitly confirmed (unknown host).
    pub trust_fingerprint: Option<String>,
    /// SHA256 fingerprint the user accepted for this connection only (mismatch).
    pub accept_mismatch_fingerprint: Option<String>,
}

enum KeyObservation {
    Unknown {
        fingerprint: String,
    },
    Mismatch {
        fingerprint: String,
        old_fingerprint: String,
    },
    TrustWriteFailed {
        fingerprint: String,
        detail: String,
    },
}

pub struct SshHandler {
    host: String,
    port: u16,
    trust_fingerprint: Option<String>,
    accept_mismatch_fingerprint: Option<String>,
    observation: Arc<Mutex<Option<KeyObservation>>>,
    accepted: Arc<Mutex<Option<String>>>,
}

impl Handler for SshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = server_public_key.public_key();
        let fp = known_hosts::fingerprint(&key);
        match known_hosts::check(&self.host, self.port, &key) {
            KeyCheck::Known => {
                *self.accepted.lock().unwrap_or_else(|e| e.into_inner()) = Some(fp);
                Ok(true)
            }
            KeyCheck::Unknown => {
                if self.trust_fingerprint.as_deref() == Some(fp.as_str()) {
                    match known_hosts::trust(&self.host, self.port, &key) {
                        Ok(()) => {
                            *self.accepted.lock().unwrap_or_else(|e| e.into_inner()) = Some(fp);
                            Ok(true)
                        }
                        Err(detail) => {
                            *self.observation.lock().unwrap_or_else(|e| e.into_inner()) =
                                Some(KeyObservation::TrustWriteFailed { fingerprint: fp, detail });
                            Ok(false)
                        }
                    }
                } else {
                    *self.observation.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(KeyObservation::Unknown { fingerprint: fp });
                    Ok(false)
                }
            }
            KeyCheck::Mismatch { old_fingerprint } => {
                if self.accept_mismatch_fingerprint.as_deref() == Some(fp.as_str()) {
                    *self.accepted.lock().unwrap_or_else(|e| e.into_inner()) = Some(fp);
                    Ok(true)
                } else {
                    *self.observation.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(KeyObservation::Mismatch {
                            fingerprint: fp,
                            old_fingerprint,
                        });
                    Ok(false)
                }
            }
        }
    }
}

fn ssh_error(code: &str, message: impl Into<String>, detail: impl Into<String>) -> AppError {
    AppError {
        code: code.to_string(),
        message: message.into(),
        detail: Some(detail.into()),
    }
}

fn host_key_error(host: &RemoteHost, observation: KeyObservation) -> AppError {
    let (code, message, fingerprint, old_fingerprint, kind) = match observation {
        KeyObservation::Unknown { fingerprint } => (
            "REMOTE.HOST_KEY_UNKNOWN",
            "首次连接该主机，请确认主机指纹",
            fingerprint,
            None,
            "unknown",
        ),
        KeyObservation::Mismatch {
            fingerprint,
            old_fingerprint,
        } => (
            "REMOTE.HOST_KEY_MISMATCH",
            "主机指纹不匹配，连接可能被中间人攻击",
            fingerprint,
            Some(old_fingerprint),
            "mismatch",
        ),
        KeyObservation::TrustWriteFailed { fingerprint, detail } => {
            return ssh_error(
                "REMOTE.HOST_KEY_WRITE",
                "无法写入 known_hosts，已中止连接",
                format!("{}（指纹 {}）", detail, fingerprint),
            );
        }
    };
    let prompt = HostKeyPrompt {
        host: host.address.clone(),
        port: host.port,
        fingerprint,
        old_fingerprint,
        kind: kind.to_string(),
    };
    AppError {
        code: code.to_string(),
        message: message.to_string(),
        detail: serde_json::to_string(&prompt).ok(),
    }
}

fn expand_home(path: &str) -> PathBuf {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .unwrap_or_default();
        return home.join(rest);
    }
    PathBuf::from(trimmed)
}

fn map_auth_error(host: &RemoteHost, options: &ConnectOptions, error: russh::Error) -> AppError {
    // Distinguish credential failures from plain transport drops where possible.
    let detail = error.to_string();
    if detail.to_lowercase().contains("auth") || detail.to_lowercase().contains("password") {
        return match host.auth_type.as_str() {
            "password" => ssh_error("REMOTE.AUTH_PASSWORD", "认证失败：用户名或密码错误", detail),
            "privateKey" => ssh_error("REMOTE.AUTH_KEY", "认证失败：服务器拒绝了该私钥", detail),
            _ => ssh_error("REMOTE.AUTH_AGENT", "认证失败：SSH Agent 密钥被拒绝", detail),
        };
    }
    let _ = options;
    ssh_error(
        "REMOTE.AUTH_FAILED",
        "SSH 认证未完成",
        format!("{}@{}:{} — {}", host.username, host.address, host.port, detail),
    )
}

async fn authenticate(
    session: &mut Handle<SshHandler>,
    host: &RemoteHost,
    options: &ConnectOptions,
) -> Result<(), AppError> {
    let user = host.username.clone();
    match host.auth_type.as_str() {
        "password" => {
            let password = match options.secret.as_ref().filter(|s| !s.is_empty()) {
                Some(p) => p.clone(),
                None => store::stored_password(&host.id)?.ok_or_else(|| {
                    AppError::new("REMOTE.PASSWORD_REQUIRED", "该主机尚未保存密码，请输入登录密码")
                })?,
            };
            let result = session
                .authenticate_password(&user, password)
                .await
                .map_err(|e| map_auth_error(host, options, e))?;
            if !result.success() {
                return Err(AppError::new(
                    "REMOTE.AUTH_PASSWORD",
                    "认证失败：用户名或密码错误",
                ));
            }
        }
        "privateKey" => {
            let key_path = host
                .private_key_path
                .as_deref()
                .filter(|p| !p.trim().is_empty())
                .ok_or_else(|| AppError::new("REMOTE.KEY_INVALID", "未配置私钥文件路径"))?;
            let path = expand_home(key_path);
            if !path.is_file() {
                return Err(AppError::new(
                    "REMOTE.KEY_INVALID",
                    format!("私钥文件不存在：{}", path.display()),
                ));
            }
            let raw = fs::read_to_string(&path)
                .map_err(|e| ssh_error("REMOTE.KEY_INVALID", "无法读取私钥文件", e.to_string()))?;
            let looks_encrypted = raw.contains("ENCRYPTED") || raw.contains("bcrypt");
            let passphrase = options
                .passphrase
                .clone()
                .filter(|s| !s.is_empty())
                .or_else(|| store::stored_passphrase(&host.id).ok().flatten());
            let key = match passphrase {
                Some(pass) => russh::keys::load_secret_key(&path, Some(pass.as_str())).map_err(|e| {
                    if looks_encrypted || e.to_string().to_lowercase().contains("decrypt") {
                        ssh_error(
                            "REMOTE.KEY_PASSPHRASE_WRONG",
                            "私钥口令错误，或私钥格式不受支持",
                            e.to_string(),
                        )
                    } else if matches!(e, russh::keys::Error::KeyIsEncrypted) {
                        AppError::new("REMOTE.KEY_PASSPHRASE_REQUIRED", "私钥已加密，请输入私钥口令")
                    } else {
                        ssh_error("REMOTE.KEY_INVALID", "无法解析私钥文件", e.to_string())
                    }
                })?,
                None => match russh::keys::load_secret_key(&path, None) {
                    Ok(key) => key,
                    Err(russh::keys::Error::KeyIsEncrypted) => {
                        return Err(AppError::new(
                            "REMOTE.KEY_PASSPHRASE_REQUIRED",
                            "私钥已加密，请输入私钥口令",
                        ))
                    }
                    Err(e) => {
                        return Err(ssh_error(
                            "REMOTE.KEY_INVALID",
                            "无法解析私钥文件",
                            e.to_string(),
                        ))
                    }
                },
            };
            let hash_alg = session
                .best_supported_rsa_hash()
                .await
                .map_err(|e| map_auth_error(host, options, e))?
                .flatten();
            let result = session
                .authenticate_publickey(
                    &user,
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg),
                )
                .await
                .map_err(|e| map_auth_error(host, options, e))?;
            if !result.success() {
                return Err(AppError::new(
                    "REMOTE.AUTH_KEY",
                    "认证失败：服务器拒绝了该私钥",
                ));
            }
        }
        "agent" => {
            #[cfg(windows)]
            let mut agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent")
                .await
                .map_err(|e| {
                    ssh_error(
                        "REMOTE.AUTH_AGENT",
                        "无法连接 SSH Agent（请确认 OpenSSH Authentication Agent 服务已启动）",
                        e.to_string(),
                    )
                })?;
            #[cfg(not(windows))]
            let mut agent = AgentClient::connect_env().await.map_err(|e| {
                ssh_error(
                    "REMOTE.AUTH_AGENT",
                    "无法连接 SSH Agent（请确认 SSH_AUTH_SOCK 已设置）",
                    e.to_string(),
                )
            })?;
            let identities = agent.request_identities().await.map_err(|e| {
                ssh_error("REMOTE.AUTH_AGENT", "无法读取 SSH Agent 密钥列表", e.to_string())
            })?;
            let mut tried = 0usize;
            let mut authenticated = false;
            for identity in identities {
                if let AgentIdentity::PublicKey { key, .. } = identity {
                    tried += 1;
                    let hash_alg = if key.algorithm().is_rsa() {
                        session
                            .best_supported_rsa_hash()
                            .await
                            .ok()
                            .flatten()
                            .flatten()
                    } else {
                        None
                    };
                    match session
                        .authenticate_publickey_with(&user, key, hash_alg, &mut agent)
                        .await
                    {
                        Ok(result) if result.success() => {
                            authenticated = true;
                            break;
                        }
                        Ok(_) => continue,
                        Err(e) => {
                            return Err(ssh_error(
                                "REMOTE.AUTH_AGENT",
                                "SSH Agent 签名失败",
                                e.to_string(),
                            ))
                        }
                    }
                }
            }
            if !authenticated {
                return Err(if tried == 0 {
                    AppError::new("REMOTE.AUTH_AGENT", "SSH Agent 中没有可用的密钥")
                } else {
                    AppError::new(
                        "REMOTE.AUTH_AGENT",
                        "SSH 认证失败：SSH Agent 中的密钥均被服务器拒绝",
                    )
                });
            }
        }
        other => {
            return Err(AppError::new(
                "REMOTE.INVALID_HOST",
                format!("不支持的认证方式：{}", other),
            ))
        }
    }
    Ok(())
}

/// Connect and authenticate to a host, enforcing host-key verification.
/// Returns the session handle and the server key's SHA256 fingerprint.
pub async fn establish(
    host: &RemoteHost,
    options: &ConnectOptions,
) -> Result<(Handle<SshHandler>, String), AppError> {
    let observation = Arc::new(Mutex::new(None));
    let accepted = Arc::new(Mutex::new(None));
    let handler = SshHandler {
        host: host.address.clone(),
        port: host.port,
        trust_fingerprint: options.trust_fingerprint.clone().filter(|s| !s.is_empty()),
        accept_mismatch_fingerprint: options
            .accept_mismatch_fingerprint
            .clone()
            .filter(|s| !s.is_empty()),
        observation: observation.clone(),
        accepted: accepted.clone(),
    };
    let mut config = client::Config::default();
    config.keepalive_interval = Some(Duration::from_secs(30));
    config.keepalive_max = 3;
    config.nodelay = true;
    let config = Arc::new(config);
    let address = format!("{}:{}", host.address.trim(), host.port);
    let connect_fut = client::connect(config, address.as_str(), handler);
    let mut session = match tokio::time::timeout(Duration::from_secs(15), connect_fut).await {
        Err(_) => {
            return Err(AppError::new(
                "REMOTE.CONNECT_TIMEOUT",
                format!("连接 {} 超时（15 秒）", address),
            ))
        }
        Ok(Err(err)) => {
            let observed = observation
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take();
            if let Some(obs) = observed {
                return Err(host_key_error(host, obs));
            }
            let text = err.to_string();
            if text.to_lowercase().contains("timeout") {
                return Err(ssh_error("REMOTE.CONNECT_TIMEOUT", "连接超时", text));
            }
            if text.to_lowercase().contains("refused")
                || text.to_lowercase().contains("10061")
            {
                return Err(ssh_error(
                    "REMOTE.CONNECT_REFUSED",
                    format!("连接被拒绝：{}", address),
                    text,
                ));
            }
            return Err(ssh_error(
                "REMOTE.CONNECT_FAILED",
                format!("无法连接到 {}：{}", address, text),
                text,
            ));
        }
        Ok(Ok(session)) => session,
    };

    let fingerprint = accepted
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .unwrap_or_default();
    authenticate(&mut session, host, options).await?;
    Ok((session, fingerprint))
}

// ---------------------------------------------------------------------------
// Interactive shell channel
// ---------------------------------------------------------------------------

pub enum SshCommand {
    Write(Vec<u8>),
    Resize(u32, u32),
    Close,
}

fn decode_utf8_stream(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(text) => {
                out.push_str(text);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid = err.valid_up_to();
                if valid > 0 {
                    out.push_str(std::str::from_utf8(&pending[..valid]).unwrap_or(""));
                }
                match err.error_len() {
                    Some(len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid + len);
                    }
                    None => {
                        pending.drain(..valid);
                        break;
                    }
                }
            }
        }
    }
    out
}

fn emit_state(
    app: &AppHandle,
    session_id: u32,
    state: &str,
    message: Option<String>,
    exit_code: Option<u32>,
) {
    let _ = app.emit(
        "remote://ssh-state",
        SshStateEvent {
            session_id,
            state: state.to_string(),
            message,
            exit_code,
        },
    );
}

pub async fn open_terminal(
    app: AppHandle,
    state: &RemoteState,
    host: RemoteHost,
    options: ConnectOptions,
    cols: u16,
    rows: u16,
) -> Result<SshConnectResult, AppError> {
    let session_id = state.alloc_id();
    emit_state(&app, session_id, "connecting", None, None);
    let cols = cols.clamp(1, 1000);
    let rows = rows.clamp(1, 500);

    let established = establish(&host, &options).await;
    let (session, fingerprint) = match established {
        Ok(value) => value,
        Err(err) => {
            emit_state(&app, session_id, "error", Some(err.message.clone()), None);
            return Err(err);
        }
    };
    let mut channel = match session.channel_open_session().await {
        Ok(channel) => channel,
        Err(err) => {
            let err = ssh_error("REMOTE.SSH_CHANNEL", "无法打开 SSH 会话通道", err.to_string());
            emit_state(&app, session_id, "error", Some(err.message.clone()), None);
            return Err(err);
        }
    };
    if let Err(err) = channel
        .request_pty(false, "xterm-256color", cols as u32, rows as u32, 0, 0, &[])
        .await
    {
        let err = ssh_error("REMOTE.SSH_PTY", "远端拒绝分配伪终端", err.to_string());
        emit_state(&app, session_id, "error", Some(err.message.clone()), None);
        return Err(err);
    }
    if let Err(err) = channel.request_shell(true).await {
        let err = ssh_error("REMOTE.SSH_SHELL", "远端无法启动交互式 Shell", err.to_string());
        emit_state(&app, session_id, "error", Some(err.message.clone()), None);
        return Err(err);
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<SshCommand>();
    state.ssh.lock().await.insert(session_id, tx);
    emit_state(&app, session_id, "connected", None, None);

    let app_task = app.clone();
    let ssh_map = state.ssh.clone();
    tokio::spawn(async move {
        let mut pending: Vec<u8> = Vec::new();
        let mut exit_code: Option<u32> = None;
        let mut message: Option<String> = None;
        loop {
            tokio::select! {
                incoming = channel.wait() => {
                    match incoming {
                        Some(ChannelMsg::Data { data }) => {
                            let text = decode_utf8_stream(&mut pending, &data);
                            if !text.is_empty() {
                                let _ = app_task.emit("terminal://output", serde_json::json!({ "id": session_id, "data": text }));
                            }
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            let text = decode_utf8_stream(&mut pending, &data);
                            if !text.is_empty() {
                                let _ = app_task.emit("terminal://output", serde_json::json!({ "id": session_id, "data": text }));
                            }
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => {
                            exit_code = Some(exit_status);
                        }
                        Some(ChannelMsg::ExitSignal { signal_name, error_message, .. }) => {
                            message = if error_message.is_empty() {
                                Some(format!("远端终止了会话（{:?}）", signal_name))
                            } else {
                                Some(format!("远端终止了会话（{:?}）：{}", signal_name, error_message))
                            };
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
                command = rx.recv() => {
                    match command {
                        Some(SshCommand::Write(bytes)) => {
                            if let Err(err) = channel.data_bytes(bytes).await {
                                message = Some(format!("发送失败：{}", err));
                                break;
                            }
                        }
                        Some(SshCommand::Resize(cols, rows)) => {
                            let _ = channel.window_change(cols, rows, 0, 0).await;
                        }
                        Some(SshCommand::Close) => {
                            let _ = channel.eof().await;
                            let _ = channel.close().await;
                            message = Some("连接已断开".to_string());
                            break;
                        }
                        None => break,
                    }
                }
            }
        }
        let summary = match (exit_code, message.clone()) {
            (Some(code), Some(msg)) => Some(format!("{}（退出码 {}）", msg, code)),
            (Some(code), None) => Some(format!("远端会话已结束（退出码 {}）", code)),
            (None, Some(msg)) => Some(msg),
            (None, None) => Some("连接已断开".to_string()),
        };
        emit_state(&app_task, session_id, "closed", summary.clone(), exit_code);
        let _ = app_task.emit(
            "terminal://exit",
            TerminalExitEvent {
                id: session_id,
                code: exit_code,
                message: summary,
            },
        );
        let _ = session.disconnect(Disconnect::ByApplication, "", "en").await;
        drop(channel);
        ssh_map.lock().await.remove(&session_id);
    });

    Ok(SshConnectResult {
        session_id,
        host_id: host.id.clone(),
        host_name: host.name.clone(),
        address: host.address.clone(),
        port: host.port,
        username: host.username.clone(),
        fingerprint,
    })
}

pub async fn write(state: &RemoteState, session_id: u32, data: String) -> Result<(), AppError> {
    let sender = state
        .ssh
        .lock()
        .await
        .get(&session_id)
        .cloned()
        .ok_or_else(|| AppError::new("REMOTE.SESSION_NOT_FOUND", "SSH 会话不存在或已断开"))?;
    sender
        .send(SshCommand::Write(data.into_bytes()))
        .map_err(|_| AppError::new("REMOTE.SESSION_CLOSED", "SSH 会话已关闭"))
}

pub async fn resize(
    state: &RemoteState,
    session_id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), AppError> {
    let sender = state.ssh.lock().await.get(&session_id).cloned();
    if let Some(sender) = sender {
        let _ = sender.send(SshCommand::Resize(
            cols.clamp(1, 1000) as u32,
            rows.clamp(1, 500) as u32,
        ));
    }
    Ok(())
}

pub async fn disconnect(state: &RemoteState, session_id: u32) -> Result<(), AppError> {
    let sender = state.ssh.lock().await.remove(&session_id);
    if let Some(sender) = sender {
        let _ = sender.send(SshCommand::Close);
    }
    Ok(())
}

/// Test/utility helper: derive the SHA256 fingerprint of a local public key
/// string (not exposed as a command; kept private to the module).
#[allow(dead_code)]
pub fn key_algorithm_hint(_key: &Path) -> Option<HashAlg> {
    Some(HashAlg::Sha256)
}
