/** Tauri command wrappers and shared types for the SSH / SFTP / scripts module (M21). */

import { invoke } from "@tauri-apps/api/core";

export type RemoteAuthType = "password" | "privateKey" | "agent";

export interface RemoteHost {
  id: string;
  name: string;
  address: string;
  port: number;
  username: string;
  authType: RemoteAuthType;
  privateKeyPath: string | null;
  group: string | null;
  color: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
  hasPassword: boolean;
  hasPassphrase: boolean;
}

export interface RemoteHostInput {
  id?: string | null;
  name: string;
  address: string;
  port: number;
  username: string;
  authType: RemoteAuthType;
  privateKeyPath?: string | null;
  group?: string | null;
  color?: string | null;
  note?: string | null;
  password?: string | null;
  passphrase?: string | null;
  savePassphrase?: boolean;
  clearSecrets?: boolean;
}

export interface RemoteScript {
  id: string;
  name: string;
  description: string;
  command: string;
  targetAll: boolean;
  targetHostIds: string[];
  targetGroups: string[];
  createdAt: number;
  updatedAt: number;
}

export interface RemoteScriptInput {
  id?: string | null;
  name: string;
  description: string;
  command: string;
  targetAll: boolean;
  targetHostIds: string[];
  targetGroups: string[];
}

export interface RemoteHistoryEntry {
  id: string;
  time: number;
  scriptId: string | null;
  scriptName: string;
  hostId: string | null;
  hostName: string;
  command: string;
  result: "sent" | "copied" | "failed" | string;
  detail: string | null;
}

export interface RemoteHistoryInput {
  scriptId?: string | null;
  scriptName: string;
  hostId?: string | null;
  hostName: string;
  command: string;
  result: string;
  detail?: string | null;
}

export interface ConnectOptions {
  secret?: string | null;
  passphrase?: string | null;
  trustFingerprint?: string | null;
  acceptMismatchFingerprint?: string | null;
}

export interface SshConnectResult {
  sessionId: number;
  hostId: string;
  hostName: string;
  address: string;
  port: number;
  username: string;
  fingerprint: string;
}

export interface SftpConnectResult {
  sessionId: number;
  hostId: string;
  homeDir: string;
  fingerprint: string;
}

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  permissions: number;
  permissionsText: string;
  modified: number | null;
  hidden: boolean;
}

export interface SftpList {
  path: string;
  entries: SftpEntry[];
}

export interface SftpReadText {
  content: string;
  eol: string;
  mtime: number | null;
  size: number;
}

export interface SftpWriteResult {
  path: string;
  mtime: number | null;
  size: number;
  externalChanged: boolean;
}

export interface TransferResult {
  path: string;
  size: number;
  skipped: boolean;
}

export interface TemplateParam {
  name: string;
  default: string | null;
  required: boolean;
}

export interface SftpProgress {
  taskId: string;
  path: string;
  done: number;
  total: number;
  speed: number;
}

export interface SftpConflictInfo {
  path: string;
  name: string;
  direction: "upload" | "download" | string;
  isDir: boolean;
}

export interface HostKeyPromptInfo {
  host: string;
  port: number;
  fingerprint: string;
  oldFingerprint?: string | null;
  kind: "unknown" | "mismatch" | string;
}

export interface SshStateEvent {
  sessionId: number;
  state: "connecting" | "connected" | "closed" | "error" | string;
  message?: string | null;
  exitCode?: number | null;
}

export interface RemoteAppError {
  code?: string;
  message?: string;
  detail?: string | null;
}

export function remoteErrorCode(err: unknown): string | null {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as RemoteAppError).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

export function remoteErrorDetail<T = unknown>(err: unknown): T | null {
  if (err && typeof err === "object" && "detail" in err) {
    const detail = (err as RemoteAppError).detail;
    if (typeof detail === "string" && detail.trim()) {
      try {
        return JSON.parse(detail) as T;
      } catch {
        return null;
      }
    }
    if (detail && typeof detail === "object") return detail as T;
  }
  return null;
}

export function remoteErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as RemoteAppError;
    return e.detail && !e.detail.startsWith("{")
      ? `${e.message}（${e.detail}）`
      : String(e.message ?? "未知错误");
  }
  return String(err);
}

// Host vault -----------------------------------------------------------------

export const remoteHostsLoad = () => invoke<RemoteHost[]>("remote_hosts_load");

export const remoteHostSave = (input: RemoteHostInput) =>
  invoke<RemoteHost>("remote_host_save", { input });

export const remoteHostDelete = (hostId: string) =>
  invoke<void>("remote_host_delete", { hostId });

export const remoteHostSetSecret = (hostId: string, kind: "password" | "passphrase", value: string) =>
  invoke<void>("remote_host_set_secret", { hostId, kind, value });

export const remoteHostClearSecret = (hostId: string, kind: "password" | "passphrase") =>
  invoke<void>("remote_host_clear_secret", { hostId, kind });

// SSH terminal sessions -------------------------------------------------------

export const remoteSshConnect = (
  hostId: string,
  cols: number,
  rows: number,
  options?: ConnectOptions,
) => invoke<SshConnectResult>("remote_ssh_connect", { hostId, cols, rows, options: options ?? null });

export const remoteSshWrite = (sessionId: number, data: string) =>
  invoke<void>("remote_ssh_write", { sessionId, data });

export const remoteSshResize = (sessionId: number, cols: number, rows: number) =>
  invoke<void>("remote_ssh_resize", { sessionId, cols, rows });

export const remoteSshDisconnect = (sessionId: number) =>
  invoke<void>("remote_ssh_disconnect", { sessionId });

// SFTP -----------------------------------------------------------------------

export const remoteSftpConnect = (hostId: string, options?: ConnectOptions) =>
  invoke<SftpConnectResult>("remote_sftp_connect", { hostId, options: options ?? null });

export const remoteSftpList = (sessionId: number, path: string) =>
  invoke<SftpList>("remote_sftp_list", { sessionId, path });

export const remoteSftpRealpath = (sessionId: number, path: string) =>
  invoke<string>("remote_sftp_realpath", { sessionId, path });

export const remoteSftpMkdir = (sessionId: number, path: string) =>
  invoke<void>("remote_sftp_mkdir", { sessionId, path });

export const remoteSftpRename = (sessionId: number, oldPath: string, newPath: string) =>
  invoke<void>("remote_sftp_rename", { sessionId, oldPath, newPath });

export const remoteSftpRemove = (sessionId: number, path: string, isDir: boolean) =>
  invoke<void>("remote_sftp_remove", { sessionId, path, isDir });

export const remoteSftpChmod = (sessionId: number, path: string, mode: number) =>
  invoke<void>("remote_sftp_chmod", { sessionId, path, mode });

export const remoteSftpReadText = (sessionId: number, path: string) =>
  invoke<SftpReadText>("remote_sftp_read_text", { sessionId, path });

export const remoteSftpWriteText = (
  sessionId: number,
  path: string,
  content: string,
  eol: string,
  expectedMtime: number | null,
) =>
  invoke<SftpWriteResult>("remote_sftp_write_text", {
    sessionId,
    path,
    content,
    eol,
    expectedMtime,
  });

export const remoteSftpClose = (sessionId: number) =>
  invoke<void>("remote_sftp_close", { sessionId });

export const remoteSftpUpload = (
  sessionId: number,
  taskId: string,
  localPath: string,
  remotePath: string,
  conflict?: string | null,
) =>
  invoke<TransferResult>("remote_sftp_upload", {
    sessionId,
    taskId,
    localPath,
    remotePath,
    conflict: conflict ?? null,
  });

export const remoteSftpUploadBytes = (
  sessionId: number,
  taskId: string,
  remoteDir: string,
  fileName: string,
  dataBase64: string,
  conflict?: string | null,
) =>
  invoke<TransferResult>("remote_sftp_upload_bytes", {
    sessionId,
    taskId,
    remoteDir,
    fileName,
    conflict: conflict ?? null,
    dataBase64,
  });

export const remoteSftpDownload = (
  sessionId: number,
  taskId: string,
  remotePath: string,
  localPath: string,
  conflict?: string | null,
) =>
  invoke<TransferResult>("remote_sftp_download", {
    sessionId,
    taskId,
    remotePath,
    localPath,
    conflict: conflict ?? null,
  });

export const remoteSftpCancelTransfer = (taskId: string) =>
  invoke<boolean>("remote_sftp_cancel_transfer", { taskId });

// Scripts & history ----------------------------------------------------------

export const remoteScriptsLoad = () => invoke<RemoteScript[]>("remote_scripts_load");

export const remoteScriptSave = (input: RemoteScriptInput) =>
  invoke<RemoteScript>("remote_script_save", { input });

export const remoteScriptDelete = (id: string) => invoke<void>("remote_script_delete", { id });

export const remoteScriptsImport = (source: string) =>
  invoke<RemoteScript[]>("remote_scripts_import", { source });

export const remoteScriptsExport = (path: string, ids?: string[] | null) =>
  invoke<number>("remote_scripts_export", { path, ids: ids ?? null });

export const remoteHistoryLoad = () => invoke<RemoteHistoryEntry[]>("remote_history_load");

export const remoteHistoryAppend = (entry: RemoteHistoryInput) =>
  invoke<RemoteHistoryEntry[]>("remote_history_append", { entry });

export const remoteHistoryClear = () => invoke<void>("remote_history_clear");

export const remoteTemplateParams = (command: string) =>
  invoke<TemplateParam[]>("remote_template_params", { command });

export const remoteTemplateExpand = (command: string, values: Record<string, string>) =>
  invoke<string>("remote_template_expand", { command, values });

export const remoteShutdown = () => invoke<void>("remote_shutdown");
