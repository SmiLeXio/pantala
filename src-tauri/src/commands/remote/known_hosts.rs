//! Host-key verification against `~/.ssh/known_hosts`.
//!
//! Unknown hosts are rejected by russh and surfaced to the frontend with a
//! SHA256 fingerprint; only an explicit confirmation (matching fingerprint)
//! appends the key to `known_hosts`. A recorded-but-different key is a hard
//! mismatch: it can only be bypassed for the current connection after an
//! explicit warning, and never silently rewrites `known_hosts`.

use std::path::PathBuf;

use russh::keys::known_hosts::{known_host_keys_path, learn_known_hosts_path};
use russh::keys::{HashAlg, PublicKey};

pub enum KeyCheck {
    Known,
    Unknown,
    Mismatch { old_fingerprint: String },
}

pub fn known_hosts_path() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".ssh").join("known_hosts")
}

pub fn fingerprint(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

pub fn check(host: &str, port: u16, key: &PublicKey) -> KeyCheck {
    let path = known_hosts_path();
    let recorded = match known_host_keys_path(host, port, &path) {
        Ok(keys) => keys,
        Err(_) => Vec::new(),
    };
    if recorded.is_empty() {
        return KeyCheck::Unknown;
    }
    if recorded.iter().any(|(_, k)| k == key) {
        return KeyCheck::Known;
    }
    KeyCheck::Mismatch {
        old_fingerprint: recorded
            .first()
            .map(|(_, k)| fingerprint(k))
            .unwrap_or_default(),
    }
}

pub fn trust(host: &str, port: u16, key: &PublicKey) -> Result<(), String> {
    let path = known_hosts_path();
    learn_known_hosts_path(host, port, key, &path).map_err(|e| e.to_string())
}
