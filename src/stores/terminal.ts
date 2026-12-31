import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";

import { notify } from "../lib/notify";
import {
  formatError,
  terminalClose,
  terminalOpen,
  terminalResize,
  terminalWrite,
} from "../lib/tauri";

export interface TerminalTab {
  id: string;
  title: string;
  cwd: string;
  /** Rust PTY / SSH session id; null while the shell is still starting (or failed). */
  ptyId: number | null;
  exited: boolean;
  cols: number;
  rows: number;
  error: string | null;
  /** "local" (PTY) or "ssh" (remote shell bridged through the remote module). */
  kind?: "local" | "ssh";
  hostId?: string;
  hostName?: string;
  address?: string;
  username?: string;
  sshState?: "connecting" | "connected" | "closed" | "error";
  sshMessage?: string;
  exitCode?: number;
}

/** Transport hooks registered by optional modules (e.g. SSH) for non-local tabs. */
export interface TerminalTransport {
  write: (ptyId: number, data: string) => void;
  resize: (ptyId: number, cols: number, rows: number) => void;
  close: (ptyId: number) => Promise<void>;
  restart?: (tab: TerminalTab) => Promise<void>;
}

const transports = new Map<string, TerminalTransport>();

export function registerTerminalTransport(kind: string, transport: TerminalTransport): void {
  transports.set(kind, transport);
}

function transportForTab(tab: TerminalTab | undefined): TerminalTransport | undefined {
  if (!tab?.kind || tab.kind === "local") return undefined;
  return transports.get(tab.kind);
}

const HEIGHT_KEY = "pantala.terminalHeight";
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 900;
const DEFAULT_HEIGHT = 260;

function loadHeight(): number {
  try {
    const raw = Number(localStorage.getItem(HEIGHT_KEY));
    if (Number.isFinite(raw) && raw >= MIN_HEIGHT && raw <= MAX_HEIGHT) return Math.round(raw);
  } catch {
    // localStorage unavailable
  }
  return DEFAULT_HEIGHT;
}

function saveHeight(height: number): void {
  try {
    localStorage.setItem(HEIGHT_KEY, String(height));
  } catch {
    // ignore
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function normCwd(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

let tabSeq = 0;
function newTabId(): string {
  tabSeq += 1;
  return `term-${Date.now().toString(36)}-${tabSeq}`;
}

// ---------------------------------------------------------------------------
// PTY output bridge: a single pair of Tauri listeners fans bytes out to the
// xterm instance attached to each session. Output that arrives before xterm has
// mounted (e.g. the first shell prompt) is buffered until attach.
// ---------------------------------------------------------------------------

export interface TerminalExitInfo {
  code?: number;
  message?: string;
}

interface TerminalSink {
  write: (data: string) => void;
  exit: (info?: TerminalExitInfo) => void;
}

interface SessionBuffer {
  data: string;
  exited: boolean;
  exitInfo?: TerminalExitInfo;
}

const MAX_SESSION_BUFFER = 256 * 1024;
const sinks = new Map<number, TerminalSink>();
const buffers = new Map<number, SessionBuffer>();
let eventsInitialized = false;

function appendBuffer(id: number, data: string): void {
  const entry = buffers.get(id) ?? { data: "", exited: false };
  entry.data += data;
  if (entry.data.length > MAX_SESSION_BUFFER) {
    entry.data = entry.data.slice(entry.data.length - MAX_SESSION_BUFFER);
  }
  buffers.set(id, entry);
}

export async function initTerminalEvents(): Promise<void> {
  if (eventsInitialized) return;
  eventsInitialized = true;
  try {
    const unOut = await listen<{ id: number; data: string }>("terminal://output", (event) => {
      const { id, data } = event.payload;
      appendBuffer(id, data);
      sinks.get(id)?.write(data);
    });
    const unExit = await listen<{ id: number; code?: number; message?: string }>(
      "terminal://exit",
      (event) => {
        const { id, code, message } = event.payload;
        const exitInfo: TerminalExitInfo = { code, message };
        const entry = buffers.get(id) ?? { data: "", exited: false };
        entry.exited = true;
        entry.exitInfo = exitInfo;
        buffers.set(id, entry);
        useTerminals.setState((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.ptyId === id
              ? {
                  ...tab,
                  exited: true,
                  exitCode: code ?? tab.exitCode,
                  sshMessage: message ?? tab.sshMessage,
                  sshState:
                    tab.kind === "ssh" && tab.sshState !== "error" ? "closed" : tab.sshState,
                }
              : tab,
          ),
        }));
        sinks.get(id)?.exit(exitInfo);
      },
    );
    // Listeners live for the lifetime of the window; no teardown needed.
    void unOut;
    void unExit;
  } catch {
    eventsInitialized = false;
  }
}

/** Attach an xterm instance to a PTY session and replay buffered output. */
export function attachTerminalSink(id: number, sink: TerminalSink): () => void {
  sinks.set(id, sink);
  const buffered = buffers.get(id);
  if (buffered) {
    if (buffered.data) sink.write(buffered.data);
    if (buffered.exited) sink.exit(buffered.exitInfo);
  }
  return () => {
    if (sinks.get(id) === sink) sinks.delete(id);
  };
}

function forgetSession(id: number): void {
  sinks.delete(id);
  buffers.delete(id);
}

interface TerminalState {
  visible: boolean;
  tabs: TerminalTab[];
  activeId: string | null;
  height: number;

  /** Show the panel and focus the tab for `cwd`, creating one if needed. */
  openAt: (cwd: string) => Promise<void>;
  /** Open/reuse the terminal for `cwd` and type a command into it. */
  runAt: (cwd: string, command: string) => Promise<void>;
  /** Ctrl+` / rail button: hide when this project's terminal is focused, otherwise open it. */
  openForProject: (cwd: string) => Promise<void>;
  /** Always create a fresh tab in `cwd`. */
  newTab: (cwd: string) => Promise<void>;
  restartTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  /** Close every terminal tab and release its PTY session (module disabled). */
  closeAll: () => void;
  setActive: (tabId: string) => void;
  setVisible: (visible: boolean) => void;
  setHeight: (height: number) => void;
  setSize: (ptyId: number, cols: number, rows: number) => void;
  writeInput: (ptyId: number, data: string) => void;
  /** Add a tab for an externally managed session (SSH terminal) and focus it. */
  openSshTab: (input: {
    sessionId: number;
    hostId: string;
    hostName: string;
    address: string;
    username: string;
  }) => string;
  /** Update SSH metadata on the tab currently bound to `sessionId`. */
  updateSshTab: (
    sessionId: number,
    patch: Partial<
      Pick<
        TerminalTab,
        "sshState" | "sshMessage" | "exitCode" | "exited" | "title" | "hostId" | "hostName"
      >
    >,
  ) => void;
  /** Replace the session id of an SSH tab after reconnecting. */
  rebindSession: (tabId: string, sessionId: number | null) => void;
}

export const useTerminals = create<TerminalState>((set, get) => {
  const spawn = async (tabId: string, cwd: string, cols: number, rows: number) => {
    try {
      const ptyId = await terminalOpen(cwd, cols, rows);
      // The tab may have been closed while the shell was starting.
      if (!get().tabs.some((tab) => tab.id === tabId)) {
        void terminalClose(ptyId).catch(() => {});
        return;
      }
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, ptyId, error: null } : tab,
        ),
      }));
    } catch (err) {
      const description = formatError(err);
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, error: description } : tab,
        ),
      }));
      notify.error("终端启动失败", {
        description,
        key: `terminal-${tabId}`,
      });
    }
  };

  const createTab = async (cwd: string): Promise<void> => {
    const id = newTabId();
    const tab: TerminalTab = {
      id,
      title: baseName(cwd) || "终端",
      cwd,
      ptyId: null,
      exited: false,
      cols: 100,
      rows: 28,
      error: null,
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: id,
      visible: true,
    }));
    await spawn(id, cwd, tab.cols, tab.rows);
  };

  return {
    visible: false,
    tabs: [],
    activeId: null,
    height: loadHeight(),

    async openAt(cwd) {
      const target = normCwd(cwd);
      const existing = get().tabs.find((tab) => normCwd(tab.cwd) === target);
      if (existing) {
        set({ activeId: existing.id, visible: true });
        return;
      }
      await createTab(cwd);
    },

    async runAt(cwd, command) {
      const target = normCwd(cwd);
      let tab = get().tabs.find((item) => normCwd(item.cwd) === target);
      if (tab && tab.exited) {
        await get().restartTab(tab.id);
        tab = get().tabs.find((item) => item.id === tab?.id);
      } else if (!tab) {
        await createTab(cwd);
        tab = get().tabs.find((item) => normCwd(item.cwd) === target);
      } else {
        set({ activeId: tab.id, visible: true });
      }
      if (!tab) throw new Error("无法创建终端标签");
      for (let i = 0; i < 120; i += 1) {
        const current = get().tabs.find((item) => item.id === tab?.id);
        if (!current) throw new Error("终端标签已关闭");
        if (current.error) throw new Error(current.error);
        if (current.ptyId !== null) {
          // Give the shell a moment to finish drawing its first prompt; input typed
          // earlier is still buffered by the PTY but this keeps output tidy.
          await new Promise((resolve) => setTimeout(resolve, 180));
          await terminalWrite(current.ptyId, `${command}\r`);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("终端启动超时");
    },

    async openForProject(cwd) {
      const state = get();
      const target = normCwd(cwd);
      const existing = state.tabs.find((tab) => normCwd(tab.cwd) === target);
      if (state.visible && existing && state.activeId === existing.id) {
        set({ visible: false });
        return;
      }
      await get().openAt(cwd);
    },

    async newTab(cwd) {
      await createTab(cwd);
    },

    async restartTab(tabId) {
      const tab = get().tabs.find((item) => item.id === tabId);
      if (!tab) return;
      const transport = transportForTab(tab);
      if (transport?.restart) {
        await transport.restart(tab);
        return;
      }
      if (tab.ptyId !== null) {
        const old = tab.ptyId;
        forgetSession(old);
        void terminalClose(old).catch(() => {});
      }
      set((state) => ({
        tabs: state.tabs.map((item) =>
          item.id === tabId ? { ...item, ptyId: null, exited: false, error: null } : item,
        ),
      }));
      await spawn(tabId, tab.cwd, tab.cols, tab.rows);
    },

    async closeTab(tabId) {
      const state = get();
      const index = state.tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) return;
      const closing = state.tabs[index];
      const tabs = state.tabs.filter((tab) => tab.id !== tabId);
      let activeId = state.activeId;
      if (activeId === tabId) {
        activeId = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
      }
      set({
        tabs,
        activeId,
        visible: tabs.length === 0 ? false : state.visible,
      });
      if (closing.ptyId !== null) {
        forgetSession(closing.ptyId);
        const transport = transportForTab(closing);
        if (transport) void transport.close(closing.ptyId).catch(() => {});
        else void terminalClose(closing.ptyId).catch(() => {});
      }
    },

    closeAll() {
      for (const tab of get().tabs) {
        if (tab.ptyId !== null) {
          forgetSession(tab.ptyId);
          const transport = transportForTab(tab);
          if (transport) void transport.close(tab.ptyId).catch(() => {});
          else void terminalClose(tab.ptyId).catch(() => {});
        }
      }
      set({ tabs: [], activeId: null, visible: false });
    },

    setActive(tabId) {
      if (get().tabs.some((tab) => tab.id === tabId)) set({ activeId: tabId });
    },

    setVisible(visible) {
      // The dock is shared with the Git output tab, so it may be hidden even
      // when no terminal tabs are open.
      set({ visible });
    },

    setHeight(height) {
      const next = Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, height)));
      set({ height: next });
      saveHeight(next);
    },

    setSize(ptyId, cols, rows) {
      const c = Math.max(1, Math.round(cols));
      const r = Math.max(1, Math.round(rows));
      const tab = get().tabs.find((item) => item.ptyId === ptyId);
      if (!tab) return;
      if (tab.cols === c && tab.rows === r) return;
      set((state) => ({
        tabs: state.tabs.map((item) =>
          item.id === tab.id ? { ...item, cols: c, rows: r } : item,
        ),
      }));
      const transport = transportForTab(tab);
      if (transport) transport.resize(ptyId, c, r);
      else void terminalResize(ptyId, c, r).catch(() => {});
    },

    writeInput(ptyId, data) {
      const tab = get().tabs.find((item) => item.ptyId === ptyId);
      const transport = transportForTab(tab);
      if (transport) {
        transport.write(ptyId, data);
        return;
      }
      void terminalWrite(ptyId, data).catch(() => {});
    },

    openSshTab(input) {
      const id = newTabId();
      const tab: TerminalTab = {
        id,
        title: input.hostName,
        cwd: `${input.username}@${input.address}`,
        ptyId: input.sessionId,
        exited: false,
        cols: 100,
        rows: 28,
        error: null,
        kind: "ssh",
        hostId: input.hostId,
        hostName: input.hostName,
        address: input.address,
        username: input.username,
        sshState: "connected",
      };
      set((state) => ({
        tabs: [...state.tabs, tab],
        activeId: id,
        visible: true,
      }));
      return id;
    },

    updateSshTab(sessionId, patch) {
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.ptyId === sessionId ? { ...tab, ...patch } : tab,
        ),
      }));
    },

    rebindSession(tabId, sessionId) {
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, ptyId: sessionId } : tab,
        ),
      }));
    },
  };
});
