import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";

import { notify } from "../lib/notify";
import { copyText, readFile } from "../lib/tauri";
import {
  remoteErrorCode,
  remoteErrorDetail,
  remoteErrorMessage,
  remoteHistoryAppend,
  remoteHistoryClear,
  remoteHistoryLoad,
  remoteHostDelete,
  remoteHostSave,
  remoteHostSetSecret,
  remoteHostsLoad,
  remoteScriptDelete,
  remoteScriptSave,
  remoteScriptsExport,
  remoteScriptsImport,
  remoteScriptsLoad,
  remoteSftpCancelTransfer,
  remoteSftpChmod,
  remoteSftpClose,
  remoteSftpConnect,
  remoteSftpDownload,
  remoteSftpList,
  remoteSftpMkdir,
  remoteSftpReadText,
  remoteSftpRemove,
  remoteSftpRename,
  remoteSftpUpload,
  remoteSftpUploadBytes,
  remoteSftpWriteText,
  remoteShutdown,
  remoteSshConnect,
  remoteSshDisconnect,
  remoteSshResize,
  remoteSshWrite,
  remoteTemplateExpand,
  remoteTemplateParams,
  type ConnectOptions,
  type HostKeyPromptInfo,
  type RemoteHistoryEntry,
  type RemoteHistoryInput,
  type RemoteHost,
  type RemoteHostInput,
  type RemoteScript,
  type RemoteScriptInput,
  type SftpConflictInfo,
  type SftpEntry,
  type SftpProgress,
  type SftpWriteResult,
  type SshConnectResult,
  type SshStateEvent,
} from "../lib/remote";
import { registerTerminalTransport, useTerminals, type TerminalTab } from "./terminal";
import { useWorkspace } from "./workspace";

// ---------------------------------------------------------------------------
// Path helpers (remote paths are POSIX; local paths follow Windows separators)
// ---------------------------------------------------------------------------

export function joinRemotePath(dir: string, name: string): string {
  if (!dir) return name;
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

export function parentRemotePath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed) return "/";
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) return "/";
  return trimmed.slice(0, idx);
}

export function baseNameAny(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function joinLocalPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir.replace(/[\\/]+$/, "")}${sep}${name}`;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RemotePanelTab = "hosts" | "scripts" | "files";

export interface SftpUiState {
  hostId: string;
  hostName: string;
  sessionId: number;
  homeDir: string;
  path: string;
  entries: SftpEntry[];
  loaded: boolean;
  loading: boolean;
  filter: string;
  showHidden: boolean;
  connecting: boolean;
  error: string | null;
}

export interface SshSessionInfo {
  sessionId: number;
  hostId: string;
  hostName: string;
  address: string;
  port: number;
  username: string;
  state: "connecting" | "connected" | "closed" | "error";
  message?: string | null;
  exitCode?: number | null;
}

export type TransferStatus = "queued" | "running" | "conflict" | "done" | "error" | "cancelled" | "skipped";
export type ConflictAction = "overwrite" | "skip" | "rename";

export interface TransferTask {
  id: string;
  sessionId: number;
  hostId: string;
  hostName: string;
  direction: "upload" | "download";
  name: string;
  localPath: string;
  remotePath: string;
  done: number;
  total: number;
  speed: number;
  status: TransferStatus;
  error?: string | null;
  conflict?: SftpConflictInfo | null;
  /** Per-task conflict choice (set after the user answers the conflict dialog). */
  policy?: ConflictAction | null;
  /** Base64 payload for files dropped from the OS (HTML5 drag & drop). */
  dataBase64?: string | null;
}

export interface SecretPrompt {
  kind: "secret";
  hostId: string;
  hostName: string;
  secretType: "password" | "passphrase";
  message?: string;
  defaultSave: boolean;
}

export interface HostKeyDialogPrompt {
  kind: "hostKey";
  hostId: string;
  hostName: string;
  info: HostKeyPromptInfo;
}

export interface ConflictPrompt {
  kind: "conflict";
  taskId: string;
  info: SftpConflictInfo;
  taskName: string;
}

export type RemotePrompt = SecretPrompt | HostKeyDialogPrompt | ConflictPrompt;

export interface SecretAnswer {
  value: string;
  save: boolean;
}

export interface HostKeyAnswer {
  action: "abort" | "trust" | "continue";
}

export interface ConflictAnswer {
  action: ConflictAction;
  applyAll: boolean;
}

export interface ScriptRunRequest {
  scriptId: string;
  sessionId: number | null;
  allowTargetChoice: boolean;
}

export type ScriptRunTarget =
  | { type: "session"; sessionId: number; hostId?: string | null; hostName: string }
  | { type: "host"; hostId: string; hostName: string };

// ---------------------------------------------------------------------------
// Prompt queue: store actions await these promises; RemoteOverlays resolves them.
// ---------------------------------------------------------------------------

interface QueuedPrompt {
  prompt: RemotePrompt;
  resolve: (value: unknown) => void;
}

let promptQueue: QueuedPrompt[] = [];

function surfacePrompt(): void {
  const head = promptQueue[0];
  useRemote.setState({ prompt: head ? head.prompt : null });
}

function enqueuePrompt<T>(prompt: RemotePrompt): Promise<T> {
  return new Promise<T>((resolve) => {
    promptQueue.push({ prompt, resolve: resolve as (value: unknown) => void });
    if (promptQueue.length === 1) surfacePrompt();
  });
}

export function resolveRemotePrompt(value: unknown): void {
  const current = promptQueue.shift();
  if (!current) return;
  if (promptQueue.length > 0) surfacePrompt();
  else useRemote.setState({ prompt: null });
  current.resolve(value);
}

function cancelAllPrompts(): void {
  const pending = promptQueue;
  promptQueue = [];
  useRemote.setState({ prompt: null });
  for (const item of pending) item.resolve(null);
}

function askSecret(
  host: { id: string; name: string },
  secretType: "password" | "passphrase",
  message?: string,
): Promise<SecretAnswer | null> {
  return enqueuePrompt<SecretAnswer | null>({
    kind: "secret",
    hostId: host.id,
    hostName: host.name,
    secretType,
    message,
    defaultSave: secretType === "password",
  });
}

function askHostKey(host: { id: string; name: string }, info: HostKeyPromptInfo): Promise<HostKeyAnswer | null> {
  return enqueuePrompt<HostKeyAnswer | null>({
    kind: "hostKey",
    hostId: host.id,
    hostName: host.name,
    info,
  });
}

function askConflict(taskId: string, info: SftpConflictInfo, taskName: string): Promise<ConflictAnswer | null> {
  return enqueuePrompt<ConflictAnswer | null>({ kind: "conflict", taskId, info, taskName });
}

export class RemoteCancelledError extends Error {
  constructor() {
    super("已取消");
    this.name = "RemoteCancelledError";
  }
}

function isCancelled(err: unknown): boolean {
  return (
    err instanceof RemoteCancelledError ||
    remoteErrorCode(err) === "REMOTE.CANCELLED" ||
    remoteErrorCode(err) === "REMOTE.SFTP.CANCELLED"
  );
}

// One-time credentials (password / private-key passphrase) are never written
// to disk unless the user opts into the Credential Manager. They are kept in
// memory for the lifetime of the enabled remote module so the immediate SFTP
// connection / manual reconnect does not prompt for the same secret twice.
const sessionSecrets = new Map<string, { secret?: string; passphrase?: string }>();

function clearSessionSecrets(hostId: string): void {
  sessionSecrets.delete(hostId);
}

// Interactive connect: handles host-key confirmation and one-time credentials
// (password / private-key passphrase) without ever persisting them implicitly.
async function interactiveConnect<T>(
  host: RemoteHost,
  run: (options: ConnectOptions) => Promise<T>,
): Promise<T> {
  const options: ConnectOptions = {};
  const cached = sessionSecrets.get(host.id);
  if (cached?.secret) options.secret = cached.secret;
  if (cached?.passphrase) options.passphrase = cached.passphrase;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await run({ ...options });
    } catch (err) {
      const code = remoteErrorCode(err);
      if (code === "REMOTE.HOST_KEY_UNKNOWN" || code === "REMOTE.HOST_KEY_MISMATCH") {
        const info = remoteErrorDetail<HostKeyPromptInfo>(err);
        if (!info) throw err;
        const answer = await askHostKey(host, info);
        if (!answer || answer.action === "abort") throw new RemoteCancelledError();
        if (code === "REMOTE.HOST_KEY_UNKNOWN") options.trustFingerprint = info.fingerprint;
        else options.acceptMismatchFingerprint = info.fingerprint;
        continue;
      }
      if (code === "REMOTE.PASSWORD_REQUIRED" || code === "REMOTE.AUTH_PASSWORD") {
        const message =
          code === "REMOTE.AUTH_PASSWORD" ? "用户名或密码错误，请重新输入" : undefined;
        const answer = await askSecret(host, "password", message);
        if (!answer) throw new RemoteCancelledError();
        options.secret = answer.value;
        sessionSecrets.set(host.id, { ...sessionSecrets.get(host.id), secret: answer.value });
        if (answer.save) {
          await remoteHostSetSecret(host.id, "password", answer.value).catch(() => {});
        }
        continue;
      }
      if (code === "REMOTE.KEY_PASSPHRASE_REQUIRED" || code === "REMOTE.KEY_PASSPHRASE_WRONG") {
        const message =
          code === "REMOTE.KEY_PASSPHRASE_WRONG" ? "私钥口令错误或私钥无法解密，请重新输入" : undefined;
        const answer = await askSecret(host, "passphrase", message);
        if (!answer) throw new RemoteCancelledError();
        options.passphrase = answer.value;
        sessionSecrets.set(host.id, { ...sessionSecrets.get(host.id), passphrase: answer.value });
        if (answer.save) {
          await remoteHostSetSecret(host.id, "passphrase", answer.value).catch(() => {});
        }
        continue;
      }
      throw err;
    }
  }
  throw new Error("SSH 连接重试次数过多");
}

// ---------------------------------------------------------------------------
// Transfer queue: sequential worker with conflict prompts & retry.
// ---------------------------------------------------------------------------

let transferSeq = 0;
function nextTransferId(): string {
  transferSeq += 1;
  return `tr-${Date.now().toString(36)}-${transferSeq}`;
}

let pumpingTransfers = false;

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface RemoteState {
  hosts: RemoteHost[];
  hostsLoaded: boolean;
  scripts: RemoteScript[];
  scriptsLoaded: boolean;
  history: RemoteHistoryEntry[];
  panelTab: RemotePanelTab;
  activeFilesHostId: string | null;
  sftp: Record<string, SftpUiState>;
  sshSessions: Record<number, SshSessionInfo>;
  transfers: TransferTask[];
  conflictDefaults: Partial<Record<"upload" | "download", ConflictAction>>;
  prompt: RemotePrompt | null;
  scriptRun: ScriptRunRequest | null;
  connectingHosts: Record<string, boolean>;

  loadAll: () => Promise<void>;
  loadHosts: () => Promise<void>;
  loadScripts: () => Promise<void>;
  loadHistory: () => Promise<void>;
  saveHost: (input: RemoteHostInput) => Promise<RemoteHost>;
  deleteHost: (hostId: string) => Promise<void>;
  connectHost: (hostId: string) => Promise<void>;
  reconnectSshTab: (tab: TerminalTab) => Promise<void>;
  disconnectSession: (sessionId: number) => Promise<void>;
  setPanelTab: (tab: RemotePanelTab) => void;
  setActiveFilesHost: (hostId: string | null) => void;
  setSftpFilter: (hostId: string, filter: string) => void;
  setSftpShowHidden: (hostId: string, show: boolean) => void;

  ensureSftp: (hostId: string) => Promise<void>;
  openSftp: (hostId: string, path?: string) => Promise<void>;
  refreshSftp: (hostId: string) => Promise<void>;
  navigateSftp: (hostId: string, path: string) => Promise<void>;
  sftpUp: (hostId: string) => Promise<void>;
  sftpMkdir: (hostId: string, name: string) => Promise<void>;
  sftpRename: (hostId: string, entry: SftpEntry, newName: string) => Promise<void>;
  sftpDelete: (hostId: string, entry: SftpEntry) => Promise<void>;
  sftpChmod: (hostId: string, entry: SftpEntry, mode: number) => Promise<void>;
  sftpClose: (hostId: string) => Promise<void>;
  openRemoteFile: (hostId: string, entry: SftpEntry) => Promise<void>;
  writeRemoteFile: (
    hostId: string,
    remotePath: string,
    content: string,
    eol: string,
    expectedMtime: number | null,
  ) => Promise<SftpWriteResult>;

  enqueueUploadPaths: (hostId: string, localPaths: string[]) => void;
  enqueueDroppedFiles: (
    hostId: string,
    files: { name: string; size: number; dataBase64: string }[],
  ) => void;
  enqueueDownload: (hostId: string, entries: SftpEntry[], localDir: string) => void;
  cancelTransfer: (taskId: string) => void;
  retryTransfer: (taskId: string) => void;
  clearFinishedTransfers: () => void;

  saveScript: (input: RemoteScriptInput) => Promise<RemoteScript>;
  deleteScript: (id: string) => Promise<void>;
  importScriptsFromFile: (path: string) => Promise<void>;
  exportScriptsToFile: (path: string, ids?: string[] | null) => Promise<void>;
  appendHistory: (entry: RemoteHistoryInput) => Promise<void>;
  clearHistory: () => Promise<void>;

  openScriptRun: (scriptId: string, options?: { sessionId?: number | null; allowTargetChoice?: boolean }) => void;
  closeScriptRun: () => void;
  quickRunScript: (scriptId: string, sessionId: number) => Promise<void>;
  runScript: (input: {
    scriptId: string;
    values: Record<string, string>;
    action: "run" | "copy";
    target?: ScriptRunTarget | null;
  }) => Promise<boolean>;

  reset: () => void;
}

const initialState = {
  hosts: [] as RemoteHost[],
  hostsLoaded: false,
  scripts: [] as RemoteScript[],
  scriptsLoaded: false,
  history: [] as RemoteHistoryEntry[],
  panelTab: "hosts" as RemotePanelTab,
  activeFilesHostId: null as string | null,
  sftp: {} as Record<string, SftpUiState>,
  sshSessions: {} as Record<number, SshSessionInfo>,
  transfers: [] as TransferTask[],
  conflictDefaults: {} as Partial<Record<"upload" | "download", ConflictAction>>,
  prompt: null as RemotePrompt | null,
  scriptRun: null as ScriptRunRequest | null,
  connectingHosts: {} as Record<string, boolean>,
};

// Deduplicates concurrent SFTP connections per host.
const sftpPending = new Map<string, Promise<{ sessionId: number; homeDir: string }>>();

function errorDescription(err: unknown): string {
  return remoteErrorMessage(err);
}

export const useRemote = create<RemoteState>((set, get) => {
  /** Drop the SFTP UI state for a host and release its stale backend session. */
  function discardSftpUi(hostId: string): void {
    let staleSession = 0;
    set((s) => {
      const cur = s.sftp[hostId];
      if (!cur) return {};
      staleSession = cur.sessionId;
      const next = { ...s.sftp };
      delete next[hostId];
      return { sftp: next };
    });
    if (staleSession) void remoteSftpClose(staleSession).catch(() => {});
  }

  async function ensureSftpConnection(host: RemoteHost): Promise<{ sessionId: number; homeDir: string }> {
    const existing = get().sftp[host.id];
    if (existing?.sessionId) return { sessionId: existing.sessionId, homeDir: existing.homeDir };
    const pending = sftpPending.get(host.id);
    if (pending) return pending;
    const promise = interactiveConnect(host, (options) => remoteSftpConnect(host.id, options))
      .then((result) => {
        set((s) => {
          const prev = s.sftp[host.id];
          return {
            sftp: {
              ...s.sftp,
              [host.id]: {
                hostId: host.id,
                hostName: host.name,
                sessionId: result.sessionId,
                homeDir: result.homeDir,
                path: prev?.path ?? result.homeDir,
                entries: prev?.entries ?? [],
                loaded: false,
                loading: true,
                filter: prev?.filter ?? "",
                showHidden: prev?.showHidden ?? false,
                connecting: false,
                error: null,
              },
            },
          };
        });
        return { sessionId: result.sessionId, homeDir: result.homeDir };
      })
      .finally(() => {
        sftpPending.delete(host.id);
      });
    sftpPending.set(host.id, promise);
    return promise;
  }

  async function loadSftpDirectory(hostId: string, path: string, allowReconnect = true): Promise<void> {
    const host = get().hosts.find((h) => h.id === hostId);
    if (!host) throw new Error("主机不存在或已被删除");
    const prev = get().sftp[hostId];
    set((s) => ({
      sftp: {
        ...s.sftp,
        [hostId]: {
          ...(prev ?? {
            hostId,
            hostName: host.name,
            sessionId: 0,
            homeDir: "/",
            path,
            entries: [],
            loaded: false,
            filter: "",
            showHidden: false,
            connecting: true,
            error: null,
          }),
          hostName: host.name,
          connecting: true,
          loading: true,
          error: null,
        },
      },
    }));
    try {
      const conn = await ensureSftpConnection(host);
      const target = path || conn.homeDir;
      const list = await remoteSftpList(conn.sessionId, target);
      set((s) => {
        const cur = s.sftp[hostId];
        if (!cur) return {};
        return {
          sftp: {
            ...s.sftp,
            [hostId]: {
              ...cur,
              sessionId: conn.sessionId,
              homeDir: conn.homeDir,
              path: list.path,
              entries: list.entries,
              loaded: true,
              loading: false,
              connecting: false,
              error: null,
            },
          },
        };
      });
    } catch (err) {
      const code = remoteErrorCode(err);
      const needsReconnect = code === "REMOTE.SFTP_NO_SESSION" || code === "REMOTE.SFTP_DISCONNECTED";
      if (needsReconnect && allowReconnect) {
        discardSftpUi(hostId);
        await loadSftpDirectory(hostId, path, false);
        return;
      }
      if (isCancelled(err)) {
        discardSftpUi(hostId);
        return;
      }
      const description = errorDescription(err);
      set((s) => {
        const cur = s.sftp[hostId];
        if (!cur) return {};
        return {
          sftp: {
            ...s.sftp,
            [hostId]: { ...cur, loading: false, connecting: false, error: description },
          },
        };
      });
      notify.error("读取远程目录失败", {
        description,
        detail: host.address,
        key: `sftp-list-${hostId}`,
      });
    }
  }

  async function establishSsh(host: RemoteHost): Promise<SshConnectResult> {
    const result = await interactiveConnect(host, (options) =>
      remoteSshConnect(host.id, 100, 28, options),
    );
    useTerminals.getState().openSshTab({
      sessionId: result.sessionId,
      hostId: result.hostId,
      hostName: result.hostName,
      address: result.address,
      username: result.username,
    });
    set((s) => ({
      sshSessions: {
        ...s.sshSessions,
        [result.sessionId]: {
          sessionId: result.sessionId,
          hostId: result.hostId,
          hostName: result.hostName,
          address: result.address,
          port: result.port,
          username: result.username,
          state: "connected",
        },
      },
    }));
    return result;
  }

  async function sendToSession(sessionId: number, command: string): Promise<TerminalTab> {
    const tab = useTerminals.getState().tabs.find((t) => t.ptyId === sessionId);
    if (!tab || tab.kind !== "ssh") throw new Error("目标 SSH 会话不存在");
    if (tab.exited || tab.sshState === "closed" || tab.sshState === "error") {
      throw new Error("目标 SSH 会话已断开，请先重新连接");
    }
    await remoteSshWrite(sessionId, `${command}\r`);
    return tab;
  }

  function sessionTab(sessionId: number): TerminalTab | undefined {
    return useTerminals.getState().tabs.find((t) => t.kind === "ssh" && t.ptyId === sessionId);
  }

  function updateTransfer(id: string, patch: Partial<TransferTask>): void {
    set((s) => ({
      transfers: s.transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  }

  async function runTransferTask(taskId: string): Promise<void> {
    for (let guard = 0; guard < 50; guard += 1) {
      const task = get().transfers.find((t) => t.id === taskId);
      if (!task || task.status === "cancelled") return;
      const defaults = get().conflictDefaults;
      const policy = task.policy ?? defaults[task.direction] ?? null;
      updateTransfer(taskId, { status: "running", error: null });
      try {
        const result =
          task.direction === "upload"
            ? task.dataBase64 != null
              ? await remoteSftpUploadBytes(
                  task.sessionId,
                  task.id,
                  parentRemotePath(task.remotePath),
                  task.name,
                  task.dataBase64,
                  policy,
                )
              : await remoteSftpUpload(
                  task.sessionId,
                  task.id,
                  task.localPath,
                  task.remotePath,
                  policy,
                )
            : await remoteSftpDownload(
                task.sessionId,
                task.id,
                task.remotePath,
                task.localPath,
                policy,
              );
        updateTransfer(taskId, {
          status: result.skipped ? "skipped" : "done",
          done: result.size,
          total: result.size,
          speed: 0,
          remotePath: task.direction === "upload" ? result.path : task.remotePath,
          localPath: task.direction === "download" ? result.path : task.localPath,
          conflict: null,
          dataBase64: null,
        });
        if (!result.skipped) {
          notify.success(task.direction === "upload" ? "上传完成" : "下载完成", {
            description: `${result.path}（${formatBytes(result.size)}）`,
            key: `transfer-${task.id}`,
          });
        } else {
          notify.info("已跳过同名文件", { description: task.name, key: `transfer-${task.id}` });
        }
        if (task.direction === "upload") void get().refreshSftp(task.hostId);
        return;
      } catch (err) {
        const code = remoteErrorCode(err);
        if (code === "REMOTE.SFTP_CONFLICT") {
          const info = remoteErrorDetail<SftpConflictInfo>(err);
          if (info) {
            updateTransfer(taskId, { status: "conflict", conflict: info });
            const answer = await askConflict(taskId, info, task.name);
            if (!answer) {
              updateTransfer(taskId, { status: "cancelled", conflict: null });
              return;
            }
            if (answer.applyAll) {
              set((s) => ({
                conflictDefaults: { ...s.conflictDefaults, [task.direction]: answer.action },
              }));
            }
            updateTransfer(taskId, { status: "queued", policy: answer.action, conflict: null });
            continue;
          }
        }
        if (code === "REMOTE.SFTP.CANCELLED") {
          updateTransfer(taskId, { status: "cancelled", conflict: null });
          return;
        }
        if (code === "REMOTE.SFTP_NO_SESSION" || code === "REMOTE.SFTP_DISCONNECTED") {
          updateTransfer(taskId, {
            status: "error",
            error: "SFTP 会话已断开，请重新打开远程目录后重试",
          });
        } else {
          const description = errorDescription(err);
          updateTransfer(taskId, { status: "error", error: description });
          notify.error(task.direction === "upload" ? "上传失败" : "下载失败", {
            description,
            detail: task.name,
            key: `transfer-${task.id}`,
          });
        }
        return;
      }
    }
  }

  async function pumpTransfers(): Promise<void> {
    if (pumpingTransfers) return;
    pumpingTransfers = true;
    try {
      for (;;) {
        const next = get().transfers.find((t) => t.status === "queued");
        if (!next) break;
        await runTransferTask(next.id);
      }
    } finally {
      pumpingTransfers = false;
      if (get().transfers.some((t) => t.status === "queued")) void pumpTransfers();
    }
  }

  return {
    ...initialState,

    async loadAll() {
      await Promise.all([
        get().loadHosts().catch(() => {}),
        get().loadScripts().catch(() => {}),
        get().loadHistory().catch(() => {}),
      ]);
    },

    async loadHosts() {
      try {
        const hosts = await remoteHostsLoad();
        set({ hosts, hostsLoaded: true });
      } catch (err) {
        set({ hostsLoaded: true });
        notify.error("读取主机库失败", { description: errorDescription(err), key: "remote-hosts-load" });
      }
    },

    async loadScripts() {
      try {
        const scripts = await remoteScriptsLoad();
        set({ scripts, scriptsLoaded: true });
      } catch (err) {
        set({ scriptsLoaded: true });
        notify.error("读取脚本库失败", { description: errorDescription(err), key: "remote-scripts-load" });
      }
    },

    async loadHistory() {
      try {
        const history = await remoteHistoryLoad();
        set({ history });
      } catch {
        // history is best-effort
      }
    },

    async saveHost(input) {
      const saved = await remoteHostSave(input);
      clearSessionSecrets(saved.id);
      set((s) => {
        const idx = s.hosts.findIndex((h) => h.id === saved.id);
        const hosts = idx >= 0 ? s.hosts.map((h) => (h.id === saved.id ? saved : h)) : [...s.hosts, saved];
        return { hosts };
      });
      return saved;
    },

    async deleteHost(hostId) {
      const host = get().hosts.find((h) => h.id === hostId);
      // Close SSH terminals for this host and its SFTP session first.
      for (const tab of useTerminals.getState().tabs.filter((t) => t.kind === "ssh" && t.hostId === hostId)) {
        await useTerminals.getState().closeTab(tab.id);
      }
      await get().sftpClose(hostId).catch(() => {});
      await remoteHostDelete(hostId);
      clearSessionSecrets(hostId);
      set((s) => ({
        hosts: s.hosts.filter((h) => h.id !== hostId),
        activeFilesHostId: s.activeFilesHostId === hostId ? null : s.activeFilesHostId,
      }));
      notify.success("主机已删除", { description: host?.name, key: `host-delete-${hostId}` });
    },

    async connectHost(hostId) {
      const host = get().hosts.find((h) => h.id === hostId);
      if (!host) {
        notify.error("主机不存在", { description: "主机可能已被删除" });
        return;
      }
      if (!useWorkspace.getState().settings.modules.terminal) {
        notify.warning("请先开启「终端」模块", {
          description: "SSH 会话在底部终端面板中打开，可在 设置 → 模块 中开启终端模块",
          key: "remote-needs-terminal",
        });
        return;
      }
      if (get().connectingHosts[hostId]) return;
      set((s) => ({ connectingHosts: { ...s.connectingHosts, [hostId]: true } }));
      try {
        const result = await establishSsh(host);
        set({ panelTab: "files", activeFilesHostId: hostId });
        notify.success("SSH 已连接", {
          description: `${result.username}@${result.address}:${result.port}${
            result.fingerprint ? ` · ${result.fingerprint}` : ""
          }`,
          key: `ssh-connect-${hostId}`,
        });
        // Open SFTP after the terminal so shell latency is not blocked by the file browser.
        void get().ensureSftp(hostId);
      } catch (err) {
        if (isCancelled(err)) return;
        notify.error("SSH 连接失败", {
          description: errorDescription(err),
          detail: `${host.username}@${host.address}:${host.port}`,
          key: `ssh-connect-${hostId}`,
        });
      } finally {
        set((s) => {
          const next = { ...s.connectingHosts };
          delete next[hostId];
          return { connectingHosts: next };
        });
      }
    },

    async reconnectSshTab(tab) {
      if (!tab.hostId) return;
      const host = get().hosts.find((h) => h.id === tab.hostId);
      if (!host) {
        notify.error("无法重新连接", { description: "主机资料不存在" });
        return;
      }
      const oldId = tab.ptyId;
      useTerminals.setState((s) => ({
        tabs: s.tabs.map((item) =>
          item.id === tab.id
            ? {
                ...item,
                ptyId: null,
                exited: false,
                error: null,
                sshState: "connecting",
                sshMessage: undefined,
                exitCode: undefined,
              }
            : item,
        ),
      }));
      if (oldId !== null) {
        void remoteSshDisconnect(oldId).catch(() => {});
        set((s) => {
          const next = { ...s.sshSessions };
          delete next[oldId];
          return { sshSessions: next };
        });
      }
      try {
        const result = await interactiveConnect(host, (options) =>
          remoteSshConnect(host.id, tab.cols || 100, tab.rows || 28, options),
        );
        if (!useTerminals.getState().tabs.some((item) => item.id === tab.id)) {
          void remoteSshDisconnect(result.sessionId).catch(() => {});
          return;
        }
        useTerminals.getState().rebindSession(tab.id, result.sessionId);
        useTerminals.getState().updateSshTab(result.sessionId, {
          sshState: "connected",
          sshMessage: undefined,
          exited: false,
          exitCode: undefined,
        });
        set((s) => ({
          sshSessions: {
            ...s.sshSessions,
            [result.sessionId]: {
              sessionId: result.sessionId,
              hostId: result.hostId,
              hostName: result.hostName,
              address: result.address,
              port: result.port,
              username: result.username,
              state: "connected",
            },
          },
        }));
        notify.success("SSH 已重新连接", { description: host.name, key: `ssh-reconnect-${host.id}` });
      } catch (err) {
        const cancelled = isCancelled(err);
        const message = cancelled ? "已取消连接" : errorDescription(err);
        useTerminals.setState((s) => ({
          tabs: s.tabs.map((item) =>
            item.id === tab.id
              ? {
                  ...item,
                  ptyId: null,
                  exited: true,
                  error: cancelled ? null : message,
                  sshState: cancelled ? "closed" : "error",
                  sshMessage: message,
                }
              : item,
          ),
        }));
        if (!cancelled) {
          notify.error("SSH 重新连接失败", {
            description: message,
            detail: host.name,
            key: `ssh-reconnect-${host.id}`,
          });
        }
      }
    },

    async disconnectSession(sessionId) {
      const tab = sessionTabs().find((t) => t.ptyId === sessionId);
      if (tab) {
        await useTerminals.getState().closeTab(tab.id);
      } else {
        await remoteSshDisconnect(sessionId).catch(() => {});
      }
    },

    setPanelTab(tab) {
      set({ panelTab: tab });
      if (tab === "files" && !get().activeFilesHostId) {
        const firstHost = get().hosts[0]?.id ?? null;
        if (firstHost) set({ activeFilesHostId: firstHost });
      }
    },

    setActiveFilesHost(hostId) {
      set({ activeFilesHostId: hostId });
    },

    setSftpFilter(hostId, filter) {
      set((s) => {
        const cur = s.sftp[hostId];
        if (!cur) return {};
        return { sftp: { ...s.sftp, [hostId]: { ...cur, filter } } };
      });
    },

    setSftpShowHidden(hostId, show) {
      set((s) => {
        const cur = s.sftp[hostId];
        if (!cur) return {};
        return { sftp: { ...s.sftp, [hostId]: { ...cur, showHidden: show } } };
      });
    },

    async ensureSftp(hostId) {
      const existing = get().sftp[hostId];
      if (existing?.loaded && existing.sessionId) return;
      if (existing?.connecting) return;
      await loadSftpDirectory(hostId, existing?.path ?? "");
    },

    async openSftp(hostId, path) {
      const target = path ?? get().sftp[hostId]?.path ?? "";
      await loadSftpDirectory(hostId, target);
    },

    async refreshSftp(hostId) {
      const cur = get().sftp[hostId];
      if (!cur || !cur.sessionId) {
        await loadSftpDirectory(hostId, cur?.path ?? "");
        return;
      }
      try {
        const list = await remoteSftpList(cur.sessionId, cur.path);
        set((s) => {
          const latest = s.sftp[hostId];
          if (!latest) return {};
          return {
            sftp: {
              ...s.sftp,
              [hostId]: { ...latest, path: list.path, entries: list.entries, loaded: true, loading: false, error: null },
            },
          };
        });
      } catch (err) {
        const code = remoteErrorCode(err);
        if (code === "REMOTE.SFTP_NO_SESSION" || code === "REMOTE.SFTP_DISCONNECTED") {
          discardSftpUi(hostId);
          await loadSftpDirectory(hostId, cur.path);
          return;
        }
        const description = errorDescription(err);
        set((s) => {
          const latest = s.sftp[hostId];
          if (!latest) return {};
          return { sftp: { ...s.sftp, [hostId]: { ...latest, loading: false, error: description } } };
        });
        notify.error("刷新远程目录失败", { description, key: `sftp-refresh-${hostId}` });
      }
    },

    async navigateSftp(hostId, path) {
      const cur = get().sftp[hostId];
      if (!cur || !cur.sessionId) {
        await loadSftpDirectory(hostId, path);
        return;
      }
      set((s) => ({
        sftp: { ...s.sftp, [hostId]: { ...cur, loading: true } },
      }));
      try {
        const list = await remoteSftpList(cur.sessionId, path);
        set((s) => {
          const latest = s.sftp[hostId];
          if (!latest) return {};
          return {
            sftp: {
              ...s.sftp,
              [hostId]: {
                ...latest,
                path: list.path,
                entries: list.entries,
                loaded: true,
                loading: false,
                error: null,
                filter: "",
              },
            },
          };
        });
      } catch (err) {
        const code = remoteErrorCode(err);
        if (code === "REMOTE.SFTP_NO_SESSION" || code === "REMOTE.SFTP_DISCONNECTED") {
          discardSftpUi(hostId);
          await loadSftpDirectory(hostId, path);
          return;
        }
        const description = errorDescription(err);
        set((s) => ({
          sftp: { ...s.sftp, [hostId]: { ...cur, loading: false, error: description } },
        }));
        notify.error("打开远程目录失败", { description, detail: path, key: `sftp-nav-${hostId}` });
      }
    },

    async sftpUp(hostId) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      const parent = parentRemotePath(cur.path);
      if (parent === cur.path) return;
      await get().navigateSftp(hostId, parent);
    },

    async sftpMkdir(hostId, name) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      const trimmed = name.trim();
      if (!trimmed) throw new Error("文件夹名称不能为空");
      if (trimmed.includes("/") || trimmed.includes("\\")) throw new Error("文件夹名称不能包含路径分隔符");
      await remoteSftpMkdir(cur.sessionId, joinRemotePath(cur.path, trimmed));
      await get().refreshSftp(hostId);
    },

    async sftpRename(hostId, entry, newName) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      const trimmed = newName.trim();
      if (!trimmed) throw new Error("名称不能为空");
      if (trimmed.includes("/") || trimmed.includes("\\")) throw new Error("名称不能包含路径分隔符");
      if (trimmed === entry.name) return;
      const newPath = joinRemotePath(parentRemotePath(entry.path), trimmed);
      await remoteSftpRename(cur.sessionId, entry.path, newPath);
      await get().refreshSftp(hostId);
      // Keep remote editor tabs pointing at the renamed path.
      useWorkspace.getState().updateRemoteTabPath(hostId, entry.path, newPath);
    },

    async sftpDelete(hostId, entry) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      await remoteSftpRemove(cur.sessionId, entry.path, entry.isDir);
      await get().refreshSftp(hostId);
    },

    async sftpChmod(hostId, entry, mode) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      await remoteSftpChmod(cur.sessionId, entry.path, mode & 0o7777);
      await get().refreshSftp(hostId);
    },

    async sftpClose(hostId) {
      const cur = get().sftp[hostId];
      if (!cur) return;
      const pendingTasks = get().transfers.filter(
        (t) => t.hostId === hostId && (t.status === "queued" || t.status === "running" || t.status === "conflict"),
      );
      for (const task of pendingTasks) get().cancelTransfer(task.id);
      await remoteSftpClose(cur.sessionId).catch(() => {});
      set((s) => {
        const next = { ...s.sftp };
        delete next[hostId];
        return {
          sftp: next,
          activeFilesHostId: s.activeFilesHostId === hostId ? null : s.activeFilesHostId,
        };
      });
    },

    async openRemoteFile(hostId, entry) {
      const host = get().hosts.find((h) => h.id === hostId);
      if (!host) throw new Error("主机不存在");
      let cur = get().sftp[hostId];
      if (!cur?.sessionId) {
        await get().ensureSftp(hostId);
        cur = get().sftp[hostId];
      }
      if (!cur?.sessionId) throw new Error("SFTP 会话尚未连接");
      try {
        const data = await remoteSftpReadText(cur.sessionId, entry.path);
        useWorkspace.getState().openRemoteFile({
          hostId,
          hostName: host.name,
          remotePath: entry.path,
          content: data.content,
          eol: data.eol,
          mtime: data.mtime,
          size: data.size,
        });
      } catch (err) {
        notify.error("打开远程文件失败", {
          description: errorDescription(err),
          detail: entry.path,
          key: `remote-open-${entry.path}`,
        });
      }
    },

    async writeRemoteFile(hostId, remotePath, content, eol, expectedMtime) {
      const host = get().hosts.find((h) => h.id === hostId);
      if (!host) throw new Error("主机不存在或已被删除");
      const cur = get().sftp[hostId];
      const conn = await ensureSftpConnection(host);
      const writeWith = async (sessionId: number) => {
        const result = await remoteSftpWriteText(sessionId, remotePath, content, eol, expectedMtime);
        // A reconnect performed during save creates a fresh SFTP state that is
        // not listed yet; refresh it so the Files tab does not stay on "等待连接".
        const ui = get().sftp[hostId];
        if (ui && !ui.loaded) void get().refreshSftp(hostId);
        return result;
      };
      try {
        return await writeWith(conn.sessionId || cur?.sessionId || 0);
      } catch (err) {
        const code = remoteErrorCode(err);
        if (code === "REMOTE.SFTP_NO_SESSION" || code === "REMOTE.SFTP_DISCONNECTED") {
          discardSftpUi(hostId);
          const fresh = await ensureSftpConnection(host);
          return await writeWith(fresh.sessionId);
        }
        throw err;
      }
    },

    enqueueUploadPaths(hostId, localPaths) {
      const ui = get().sftp[hostId];
      if (!ui) {
        notify.error("无法上传", { description: "请先打开该主机的远程目录" });
        return;
      }
      if (localPaths.length === 0) return;
      const host = get().hosts.find((h) => h.id === hostId);
      const tasks: TransferTask[] = localPaths.map((localPath) => ({
        id: nextTransferId(),
        sessionId: ui.sessionId,
        hostId,
        hostName: host?.name ?? ui.hostName,
        direction: "upload",
        name: baseNameAny(localPath),
        localPath,
        remotePath: joinRemotePath(ui.path, baseNameAny(localPath)),
        done: 0,
        total: 0,
        speed: 0,
        status: "queued",
        error: null,
        conflict: null,
        policy: null,
        dataBase64: null,
      }));
      set((s) => ({ transfers: [...s.transfers, ...tasks] }));
      void pumpTransfers();
    },

    enqueueDroppedFiles(hostId, files) {
      const ui = get().sftp[hostId];
      if (!ui) {
        notify.error("无法上传", { description: "请先打开该主机的远程目录" });
        return;
      }
      if (files.length === 0) return;
      const host = get().hosts.find((h) => h.id === hostId);
      const tasks: TransferTask[] = files.map((file) => ({
        id: nextTransferId(),
        sessionId: ui.sessionId,
        hostId,
        hostName: host?.name ?? ui.hostName,
        direction: "upload",
        name: file.name,
        localPath: "",
        remotePath: joinRemotePath(ui.path, file.name),
        done: 0,
        total: file.size,
        speed: 0,
        status: "queued",
        error: null,
        conflict: null,
        policy: null,
        dataBase64: file.dataBase64,
      }));
      set((s) => ({ transfers: [...s.transfers, ...tasks] }));
      void pumpTransfers();
    },

    enqueueDownload(hostId, entries, localDir) {
      const ui = get().sftp[hostId];
      if (!ui) return;
      const host = get().hosts.find((h) => h.id === hostId);
      const files = entries.filter((e) => !e.isDir);
      if (files.length < entries.length) {
        notify.warning("已跳过文件夹", { description: "暂不支持下载文件夹，仅下载选中的文件" });
      }
      if (files.length === 0) return;
      const tasks: TransferTask[] = files.map((entry) => ({
        id: nextTransferId(),
        sessionId: ui.sessionId,
        hostId,
        hostName: host?.name ?? ui.hostName,
        direction: "download",
        name: entry.name,
        localPath: joinLocalPath(localDir, entry.name),
        remotePath: entry.path,
        done: 0,
        total: entry.size,
        speed: 0,
        status: "queued",
        error: null,
        conflict: null,
        policy: null,
      }));
      set((s) => ({ transfers: [...s.transfers, ...tasks] }));
      void pumpTransfers();
    },

    cancelTransfer(taskId) {
      const task = get().transfers.find((t) => t.id === taskId);
      if (!task) return;
      if (task.status === "queued") {
        updateTransfer(taskId, { status: "cancelled" });
        return;
      }
      if (task.status === "conflict") {
        const prompt = get().prompt;
        if (prompt && prompt.kind === "conflict" && prompt.taskId === taskId) {
          resolveRemotePrompt(null);
        } else {
          updateTransfer(taskId, { status: "cancelled" });
        }
        return;
      }
      if (task.status === "running") {
        void remoteSftpCancelTransfer(taskId).catch(() => {});
      }
    },

    retryTransfer(taskId) {
      const task = get().transfers.find((t) => t.id === taskId);
      if (!task || task.status !== "error") return;
      updateTransfer(taskId, {
        status: "queued",
        error: null,
        done: 0,
        total: 0,
        speed: 0,
        policy: null,
      });
      void pumpTransfers();
    },

    clearFinishedTransfers() {
      set((s) => ({
        transfers: s.transfers.filter(
          (t) => t.status === "queued" || t.status === "running" || t.status === "conflict",
        ),
      }));
    },

    async saveScript(input) {
      const saved = await remoteScriptSave(input);
      set((s) => {
        const idx = s.scripts.findIndex((item) => item.id === saved.id);
        const scripts = idx >= 0 ? s.scripts.map((item) => (item.id === saved.id ? saved : item)) : [...s.scripts, saved];
        return { scripts };
      });
      return saved;
    },

    async deleteScript(id) {
      await remoteScriptDelete(id);
      set((s) => ({ scripts: s.scripts.filter((item) => item.id !== id) }));
    },

    async importScriptsFromFile(path) {
      const file = await readFile(path);
      const scripts = await remoteScriptsImport(file.content);
      set({ scripts });
      notify.success("脚本已导入", { description: `当前脚本库共 ${scripts.length} 个脚本`, key: "scripts-import" });
    },

    async exportScriptsToFile(path, ids) {
      const count = await remoteScriptsExport(path, ids ?? null);
      notify.success("脚本已导出", { description: `已导出 ${count} 个脚本（不含凭据）`, key: "scripts-export" });
    },

    async appendHistory(entry) {
      try {
        const history = await remoteHistoryAppend(entry);
        set({ history });
      } catch {
        // history is best-effort
      }
    },

    async clearHistory() {
      await remoteHistoryClear();
      set({ history: [] });
    },

    openScriptRun(scriptId, options) {
      set({
        scriptRun: {
          scriptId,
          sessionId: options?.sessionId ?? null,
          allowTargetChoice: options?.allowTargetChoice ?? false,
        },
      });
    },

    closeScriptRun() {
      set({ scriptRun: null });
    },

    async quickRunScript(scriptId, sessionId) {
      const script = get().scripts.find((item) => item.id === scriptId);
      if (!script) return;
      let params: Awaited<ReturnType<typeof remoteTemplateParams>> = [];
      try {
        params = await remoteTemplateParams(script.command);
      } catch {
        params = [];
      }
      if (params.length > 0) {
        get().openScriptRun(scriptId, { sessionId, allowTargetChoice: false });
        return;
      }
      const tab = sessionTab(sessionId);
      const host = tab?.hostId ? get().hosts.find((h) => h.id === tab.hostId) : undefined;
      await get().runScript({
        scriptId,
        values: {},
        action: "run",
        target: {
          type: "session",
          sessionId,
          hostId: host?.id ?? tab?.hostId ?? null,
          hostName: tab?.hostName ?? tab?.title ?? "SSH 会话",
        },
      });
    },

    async runScript({ scriptId, values, action, target }) {
      const script = get().scripts.find((item) => item.id === scriptId);
      if (!script) {
        notify.error("脚本不存在", { description: "脚本可能已被删除" });
        return false;
      }
      let expanded: string;
      try {
        expanded = await remoteTemplateExpand(script.command, values);
      } catch (err) {
        notify.error("脚本参数不完整", {
          description: errorDescription(err),
          key: `script-expand-${script.id}`,
        });
        return false;
      }
      const targetHostName =
        target?.type === "session"
          ? target.hostName
          : target?.type === "host"
            ? target.hostName
            : "—";
      if (action === "copy") {
        try {
          await copyText(expanded);
          await get().appendHistory({
            scriptId: script.id,
            scriptName: script.name,
            hostId: target?.type === "session" ? target.hostId ?? null : target?.type === "host" ? target.hostId : null,
            hostName: targetHostName,
            command: expanded,
            result: "copied",
          });
          notify.success("命令已复制", { description: script.name, key: `script-copy-${script.id}` });
          return true;
        } catch (err) {
          notify.error("复制命令失败", { description: errorDescription(err) });
          return false;
        }
      }
      if (!target) {
        notify.error("请选择运行目标", { description: "选择已连接的 SSH 终端或指定主机", key: "script-target" });
        return false;
      }
      try {
        let sendSessionId: number;
        let hostId: string | null | undefined;
        let hostName: string;
        if (target.type === "session") {
          sendSessionId = target.sessionId;
          hostId = target.hostId;
          hostName = target.hostName;
        } else {
          if (!useWorkspace.getState().settings.modules.terminal) {
            notify.warning("请先开启「终端」模块", {
              description: "脚本在新开的 SSH 终端中执行，可在 设置 → 模块 中开启终端模块",
              key: "remote-needs-terminal",
            });
            return false;
          }
          const host = get().hosts.find((h) => h.id === target.hostId);
          if (!host) throw new Error("目标主机不存在或已被删除");
          hostId = host.id;
          hostName = host.name;
          const result = await establishSsh(host);
          sendSessionId = result.sessionId;
          // Give the remote shell a moment to print its prompt before typing.
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
        const tab = await sendToSession(sendSessionId, expanded);
        if (tab.hostName) hostName = tab.hostName;
        await get().appendHistory({
          scriptId: script.id,
          scriptName: script.name,
          hostId: hostId ?? tab.hostId ?? null,
          hostName,
          command: expanded,
          result: "sent",
        });
        notify.success("脚本已发送", { description: `${script.name} → ${hostName}`, key: `script-run-${script.id}` });
        return true;
      } catch (err) {
        if (isCancelled(err)) return false;
        const description = errorDescription(err);
        await get().appendHistory({
          scriptId: script.id,
          scriptName: script.name,
          hostId: target.type === "session" ? target.hostId ?? null : target.hostId,
          hostName: targetHostName,
          command: expanded,
          result: "failed",
          detail: description,
        });
        notify.error("脚本执行失败", {
          description,
          key: `script-run-${script.id}`,
        });
        return false;
      }
    },

    reset() {
      cancelAllPrompts();
      sftpPending.clear();
      sessionSecrets.clear();
      set({ ...initialState });
    },
  };
});

function sessionTabs(): TerminalTab[] {
  return useTerminals.getState().tabs.filter((t) => t.kind === "ssh");
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`;
}

export { formatBytes };

/** Scripts applicable to a host (target-all, explicit host id, host group, or unconfigured). */
export function scriptsForHost(
  scripts: RemoteScript[],
  hostId: string,
  hostGroup: string | null | undefined,
): RemoteScript[] {
  return scripts.filter((script) => {
    if (script.targetAll) return true;
    if (script.targetHostIds.includes(hostId)) return true;
    if (hostGroup && script.targetGroups.includes(hostGroup)) return true;
    return script.targetHostIds.length === 0 && script.targetGroups.length === 0;
  });
}

/** Scripts grouped by target group names for the script editor. */
export function allHostGroups(hosts: RemoteHost[]): string[] {
  return Array.from(
    new Set(hosts.map((h) => (h.group ?? "").trim()).filter((g) => g.length > 0)),
  ).sort((a, b) => a.localeCompare(b));
}

// Transport hooks used by TerminalDock for SSH tabs (kept decoupled in core).
registerTerminalTransport("ssh", {
  write: (ptyId, data) => {
    void remoteSshWrite(ptyId, data).catch(() => {});
  },
  resize: (ptyId, cols, rows) => {
    void remoteSshResize(ptyId, cols, rows).catch(() => {});
  },
  close: async (ptyId) => {
    await remoteSshDisconnect(ptyId).catch(() => {});
    useRemote.setState((s) => {
      const next = { ...s.sshSessions };
      delete next[ptyId];
      return { sshSessions: next };
    });
  },
  restart: async (tab) => {
    await useRemote.getState().reconnectSshTab(tab);
  },
});

// Event bridge: SSH session state and SFTP transfer progress.
let eventsInitialized = false;

export async function initRemoteEvents(): Promise<void> {
  if (eventsInitialized) return;
  eventsInitialized = true;
  try {
    await listen<SshStateEvent>("remote://ssh-state", (event) => {
      const payload = event.payload;
      useRemote.setState((s) => {
        const existing = s.sshSessions[payload.sessionId];
        const tabs = useTerminals.getState().tabs;
        const tab = tabs.find((t) => t.ptyId === payload.sessionId);
        let nextSessions = s.sshSessions;
        if (existing) {
          nextSessions = {
            ...s.sshSessions,
            [payload.sessionId]: {
              ...existing,
              state: payload.state as SshSessionInfo["state"],
              message: payload.message ?? null,
              exitCode: payload.exitCode ?? null,
            },
          };
        } else if (tab?.kind === "ssh" && tab.hostId) {
          nextSessions = {
            ...s.sshSessions,
            [payload.sessionId]: {
              sessionId: payload.sessionId,
              hostId: tab.hostId,
              hostName: tab.hostName ?? tab.title,
              address: tab.address ?? "",
              port: 22,
              username: tab.username ?? "",
              state: payload.state as SshSessionInfo["state"],
              message: payload.message ?? null,
              exitCode: payload.exitCode ?? null,
            },
          };
        }
        if (tab && tab.kind === "ssh") {
          useTerminals.getState().updateSshTab(payload.sessionId, {
            sshState: payload.state as TerminalTab["sshState"],
            sshMessage: payload.message ?? tab.sshMessage,
            exitCode: payload.exitCode ?? tab.exitCode,
            exited: payload.state === "closed" || payload.state === "error" ? true : tab.exited,
          });
        }
        return { sshSessions: nextSessions };
      });
    });
    await listen<SftpProgress>("remote://sftp-progress", (event) => {
      const payload = event.payload;
      useRemote.setState((s) => {
        if (!s.transfers.some((t) => t.id === payload.taskId)) return {};
        return {
          transfers: s.transfers.map((t) =>
            t.id === payload.taskId
              ? { ...t, done: payload.done, total: payload.total || t.total, speed: payload.speed }
              : t,
          ),
        };
      });
    });
  } catch {
    eventsInitialized = false;
  }
}

/** Stop all remote sessions and release state (called when the module is disabled). */
export async function shutdownRemote(): Promise<void> {
  cancelAllPrompts();
  sftpPending.clear();
  sessionSecrets.clear();
  const tabs = useTerminals.getState().tabs.filter((t) => t.kind === "ssh");
  for (const tab of tabs) {
    await useTerminals.getState().closeTab(tab.id).catch(() => {});
  }
  useWorkspace.getState().closeRemoteTabs();
  await remoteShutdown().catch(() => {});
  useRemote.setState({ ...initialState });
}

/** Initialize remote module (events + lazy data load) when it is enabled. */
export async function initRemoteModule(): Promise<void> {
  await initRemoteEvents();
  await useRemote.getState().loadAll();
}
