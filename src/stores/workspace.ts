import { create } from "zustand";

import { cursors, type CursorPos } from "../lib/cursors";
import { loadSession, saveSession } from "../lib/session";
import {
  formatError,
  listDir,
  pickFolder,
  readFile,
  writeFileAtomic,
  type DirEntry,
} from "../lib/tauri";

export interface Tab {
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  dirty: boolean;
}

export interface StatusMessage {
  kind: "info" | "error";
  text: string;
}

interface WorkspaceState {
  root: string | null;
  children: Record<string, DirEntry[]>;
  expanded: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  tabs: Tab[];
  activeTabId: string | null;
  cursor: { line: number; col: number };
  status: StatusMessage | null;

  openFolderDialog: () => Promise<void>;
  openFolder: (root: string) => Promise<void>;
  restoreSession: () => Promise<void>;
  loadDir: (dir: string) => Promise<void>;
  toggleDir: (dir: string) => void;
  openFile: (path: string) => Promise<void>;
  setActiveTab: (id: string) => void;
  updateContent: (id: string, content: string) => void;
  closeTab: (id: string) => void;
  saveActive: () => Promise<void>;
  setCursorPos: (line: number, col: number) => void;
  setStatus: (status: StatusMessage | null) => void;
  persist: () => void;
  persistSoon: () => void;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function cloneCursor(c: CursorPos): CursorPos {
  return { anchor: c.anchor, head: c.head };
}

let statusTimer: number | undefined;
let persistTimer: number | undefined;

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  root: null,
  children: {},
  expanded: {},
  loadingDirs: {},
  tabs: [],
  activeTabId: null,
  cursor: { line: 1, col: 1 },
  status: null,

  setStatus(status) {
    set({ status });
    if (statusTimer) window.clearTimeout(statusTimer);
    if (status?.kind === "info") {
      statusTimer = window.setTimeout(() => {
        if (get().status === status) set({ status: null });
      }, 2500);
    }
  },

  persist() {
    const { root, tabs, activeTabId } = get();
    saveSession({
      root,
      tabs: tabs.map((t) => ({ path: t.path, cursor: cursors.get(t.id) ?? null })),
      activeTabId,
    });
  },

  persistSoon() {
    if (persistTimer) window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => get().persist(), 300);
  },

  loadDir: async (dir) => {
    const state = get();
    if (state.children[dir] || state.loadingDirs[dir]) return;
    set((s) => ({ loadingDirs: { ...s.loadingDirs, [dir]: true } }));
    try {
      const entries = await listDir(dir);
      set((s) => ({
        children: { ...s.children, [dir]: entries },
        loadingDirs: { ...s.loadingDirs, [dir]: false },
      }));
    } catch (err) {
      set((s) => ({
        loadingDirs: { ...s.loadingDirs, [dir]: false },
        status: { kind: "error", text: formatError(err) },
      }));
    }
  },

  toggleDir(dir) {
    const open = !get().expanded[dir];
    set((s) => ({ expanded: { ...s.expanded, [dir]: open } }));
    if (open) void get().loadDir(dir);
  },

  openFolderDialog: async () => {
    try {
      const dir = await pickFolder();
      if (dir) await get().openFolder(dir);
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
    }
  },

  openFolder: async (root) => {
    if (get().root === root) return;
    cursors.clear();
    set({
      root,
      children: {},
      expanded: {},
      loadingDirs: {},
      tabs: [],
      activeTabId: null,
    });
    await get().loadDir(root);
    if (!get().children[root]) {
      // Folder is gone or unreadable; don't pretend it's open.
      set({ root: null });
      return;
    }
    get().persist();
  },

  restoreSession: async () => {
    const session = loadSession();
    if (!session?.root) return;
    const root = session.root;
    cursors.clear();
    set({
      root,
      children: {},
      expanded: {},
      loadingDirs: {},
      tabs: [],
      activeTabId: null,
    });
    await get().loadDir(root);
    if (!get().children[root]) {
      set({ root: null });
      return;
    }

    const tabs: Tab[] = [];
    for (const saved of session.tabs) {
      try {
        const content = await readFile(saved.path);
        if (saved.cursor) cursors.set(saved.path, cloneCursor(saved.cursor));
        tabs.push({
          id: saved.path,
          path: saved.path,
          name: baseName(saved.path),
          content,
          savedContent: content,
          dirty: false,
        });
      } catch {
        // File was deleted or moved since last session; skip it.
      }
    }
    const activeTabId =
      session.activeTabId && tabs.some((t) => t.id === session.activeTabId)
        ? session.activeTabId
        : (tabs[0]?.id ?? null);
    set({ tabs, activeTabId });
  },

  openFile: async (path) => {
    const existing = get().tabs.find((t) => t.id === path);
    if (existing) {
      get().setActiveTab(existing.id);
      return;
    }
    try {
      const content = await readFile(path);
      set((s) => {
        if (s.tabs.some((t) => t.id === path)) return { activeTabId: path };
        const tab: Tab = {
          id: path,
          path,
          name: baseName(path),
          content,
          savedContent: content,
          dirty: false,
        };
        return { tabs: [...s.tabs, tab], activeTabId: path };
      });
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
    }
  },

  setActiveTab(id) {
    if (get().activeTabId === id) return;
    set({ activeTabId: id });
    get().persist();
  },

  updateContent(id, content) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === id ? { ...t, content, dirty: content !== t.savedContent } : t,
      ),
    }));
    get().persistSoon();
  },

  closeTab(id) {
    const { tabs, activeTabId } = get();
    const index = tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    const next = tabs.filter((t) => t.id !== id);
    const nextActive =
      activeTabId === id ? (next[Math.min(index, next.length - 1)]?.id ?? null) : activeTabId;
    set({ tabs: next, activeTabId: nextActive });
    get().persist();
  },

  saveActive: async () => {
    const { tabs, activeTabId } = get();
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab || !tab.dirty) return;
    const snapshot = tab.content;
    try {
      await writeFileAtomic(tab.path, snapshot);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tab.id
            ? { ...t, savedContent: snapshot, dirty: t.content !== snapshot }
            : t,
        ),
      }));
      get().setStatus({ kind: "info", text: `已保存 ${tab.name}` });
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
    }
  },

  setCursorPos(line, col) {
    const cur = get().cursor;
    if (cur.line === line && cur.col === col) return;
    set({ cursor: { line, col } });
  },
}));
