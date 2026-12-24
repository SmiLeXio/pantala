import { create } from "zustand";

import { pickRootColor } from "../lib/colors";
import { cursors, type CursorPos } from "../lib/cursors";
import { loadSession, saveSession } from "../lib/session";
import { loadSettings, saveSettings } from "../lib/settings";
import {
  createDir,
  createFile,
  deletePath,
  formatError,
  listDir,
  pickFolders,
  readFile,
  renamePath,
  setWatchRoots,
  unwatchDir,
  watchDir,
  writeFileAtomic,
  type DirEntry,
  type ListOptions,
} from "../lib/tauri";

export interface RootFolder {
  path: string;
  name: string;
  color: string;
}

export interface Tab {
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  dirty: boolean;
  /** Disk changed externally while the tab has unsaved edits. */
  diskChanged: boolean;
  /** File no longer exists on disk. */
  missing: boolean;
}

export interface StatusMessage {
  kind: "info" | "error";
  text: string;
}

export interface FsChange {
  path: string;
  kind: string;
}

interface WorkspaceState {
  roots: RootFolder[];
  children: Record<string, DirEntry[]>;
  expanded: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  tabs: Tab[];
  activeTabId: string | null;
  cursor: { line: number; col: number };
  status: StatusMessage | null;
  settings: ListOptions;
  /** Bumped whenever an editor buffer is reloaded from disk (external changes). */
  reloadToken: number;
  quickOpenOpen: boolean;

  setQuickOpenOpen: (open: boolean) => void;
  addRootDialog: () => Promise<void>;
  addRoots: (paths: string[]) => Promise<void>;
  removeRoot: (path: string) => Promise<void>;
  restoreSession: () => Promise<void>;
  loadDir: (dir: string) => Promise<void>;
  refreshDir: (dir: string, silent?: boolean) => Promise<void>;
  toggleDir: (dir: string) => void;
  openFile: (path: string) => Promise<void>;
  setActiveTab: (id: string) => void;
  updateContent: (id: string, content: string) => void;
  closeTab: (id: string) => void;
  saveActive: () => Promise<void>;
  setCursorPos: (line: number, col: number) => void;
  setStatus: (status: StatusMessage | null) => void;
  updateSettings: (patch: Partial<ListOptions>) => Promise<void>;
  handleFsChanges: (changes: FsChange[]) => Promise<void>;
  createFileIn: (parent: string, name: string) => Promise<void>;
  createDirIn: (parent: string, name: string) => Promise<void>;
  renameEntry: (path: string, newName: string) => Promise<void>;
  deleteEntry: (path: string) => Promise<void>;
  syncWatchers: () => Promise<void>;
  pruneOrphanDirs: () => void;
  syncTabFromDisk: (tabId: string, diskPath: string) => Promise<void>;
  persist: () => void;
  persistSoon: () => void;
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function dirname(path: string): string {
  const idx = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return idx <= 0 ? path.slice(0, idx + 1) : path.slice(0, idx);
}

function normPath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

/** True when `child` equals `parent` or lives underneath it. */
function isSameOrInside(child: string, parent: string): boolean {
  const c = normPath(child);
  const p = normPath(parent);
  return c === p || c.startsWith(p.endsWith("/") ? p : p + "/");
}

function slicePathPrefix(path: string, oldPrefix: string): string {
  return path.slice(oldPrefix.length);
}

function shallowCopyDelete<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

function cloneCursor(c: CursorPos): CursorPos {
  return { anchor: c.anchor, head: c.head };
}

let tabSeq = 0;
function newTabId(): string {
  tabSeq += 1;
  return `tab-${Date.now().toString(36)}-${tabSeq}`;
}

let statusTimer: number | undefined;
let persistTimer: number | undefined;

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  roots: [],
  children: {},
  expanded: {},
  loadingDirs: {},
  tabs: [],
  activeTabId: null,
  cursor: { line: 1, col: 1 },
  status: null,
  settings: loadSettings(),
  reloadToken: 0,
  quickOpenOpen: false,

  setQuickOpenOpen(open) {
    set({ quickOpenOpen: open });
  },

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
    const { roots, expanded, tabs, activeTabId } = get();
    saveSession({
      roots,
      tabs: tabs.map((t) => ({ path: t.path, cursor: cursors.get(t.id) ?? null })),
      activePath: tabs.find((t) => t.id === activeTabId)?.path ?? null,
      expanded: Object.keys(expanded).filter((k) => expanded[k]),
    });
  },

  persistSoon() {
    if (persistTimer) window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => get().persist(), 300);
  },

  // -------------------------------------------------------------------------
  // Directory loading / tree state
  // -------------------------------------------------------------------------

  loadDir: async (dir) => {
    const state = get();
    if (state.children[dir] !== undefined || state.loadingDirs[dir]) return;
    set((s) => ({ loadingDirs: { ...s.loadingDirs, [dir]: true } }));
    try {
      const entries = await listDir(dir, get().settings);
      set((s) => ({
        children: { ...s.children, [dir]: entries },
        loadingDirs: { ...s.loadingDirs, [dir]: false },
      }));
      const isRoot = get().roots.some((r) => normPath(r.path) === normPath(dir));
      if (get().expanded[dir] && !isRoot) {
        void watchDir(dir).catch(() => {});
      }
    } catch (err) {
      set((s) => ({
        loadingDirs: { ...s.loadingDirs, [dir]: false },
        expanded: shallowCopyDelete(s.expanded, dir),
        status: { kind: "error", text: formatError(err) },
      }));
      void unwatchDir(dir).catch(() => {});
    }
  },

  refreshDir: async (dir, silent = true) => {
    try {
      const entries = await listDir(dir, get().settings);
      set((s) => ({
        children: { ...s.children, [dir]: entries },
        loadingDirs: { ...s.loadingDirs, [dir]: false },
      }));
      const isRoot = get().roots.some((r) => normPath(r.path) === normPath(dir));
      if (get().expanded[dir] && !isRoot) {
        void watchDir(dir).catch(() => {});
      }
    } catch (err) {
      // The directory may have been deleted or moved.
      set((s) => {
        const children = shallowCopyDelete(s.children, dir);
        const expanded = shallowCopyDelete(s.expanded, dir);
        const loadingDirs = shallowCopyDelete(s.loadingDirs, dir);
        return {
          children,
          expanded,
          loadingDirs,
          ...(silent ? {} : { status: { kind: "error" as const, text: formatError(err) } }),
        };
      });
      void unwatchDir(dir).catch(() => {});
    }
  },

  toggleDir(dir) {
    const open = !get().expanded[dir];
    if (open) {
      set((s) => ({ expanded: { ...s.expanded, [dir]: true } }));
      // Re-expanding a previously loaded dir refreshes it so we catch changes made while collapsed.
      if (get().children[dir] !== undefined) void get().refreshDir(dir, true);
      else void get().loadDir(dir);
    } else {
      set((s) => {
        const expanded = { ...s.expanded };
        delete expanded[dir];
        return { expanded };
      });
      const isRoot = get().roots.some((r) => normPath(r.path) === normPath(dir));
      if (!isRoot) void unwatchDir(dir).catch(() => {});
    }
    get().persistSoon();
  },

  syncWatchers: async () => {
    const { roots, children, expanded } = get();
    const rootPaths = roots.map((r) => r.path);
    try {
      await setWatchRoots(rootPaths);
    } catch {
      return;
    }
    const rootKeys = new Set(rootPaths.map(normPath));
    // Non-recursive watches only for expanded subdirectories, never inside ignored trees.
    const dirs = Object.keys(children).filter(
      (d) => expanded[d] && !rootKeys.has(normPath(d)),
    );
    await Promise.all(dirs.map((d) => watchDir(d).catch(() => {})));
  },

  // -------------------------------------------------------------------------
  // Roots
  // -------------------------------------------------------------------------

  addRootDialog: async () => {
    try {
      const paths = await pickFolders();
      if (paths.length > 0) await get().addRoots(paths);
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
    }
  },

  addRoots: async (paths) => {
    const current = get().roots;
    const existing = new Set(current.map((r) => normPath(r.path)));
    const usedColors = current.map((r) => r.color);
    const added: RootFolder[] = [];
    for (const path of paths) {
      if (existing.has(normPath(path))) continue;
      existing.add(normPath(path));
      const color = pickRootColor(usedColors);
      usedColors.push(color);
      added.push({ path, name: baseName(path) || path, color });
    }
    if (added.length === 0) return;

    set((s) => {
      const expanded = { ...s.expanded };
      for (const r of added) expanded[r.path] = true;
      return { roots: [...s.roots, ...added], expanded };
    });
    for (const r of added) {
      await get().loadDir(r.path);
    }
    await get().syncWatchers();
    // Drop roots that could not be read at all.
    const readable = added.filter((r) => get().children[r.path] !== undefined);
    if (readable.length !== added.length) {
      set((s) => ({ roots: s.roots.filter((r) => !added.includes(r) || readable.includes(r)) }));
      await get().syncWatchers();
    }
    get().persist();
  },

  removeRoot: async (path) => {
    set((s) => {
      const children = { ...s.children };
      const expanded = { ...s.expanded };
      const loadingDirs = { ...s.loadingDirs };
      for (const key of Object.keys(children)) {
        if (isSameOrInside(key, path)) delete children[key];
      }
      for (const key of Object.keys(expanded)) {
        if (isSameOrInside(key, path)) delete expanded[key];
      }
      for (const key of Object.keys(loadingDirs)) {
        if (isSameOrInside(key, path)) delete loadingDirs[key];
      }
      return {
        roots: s.roots.filter((r) => normPath(r.path) !== normPath(path)),
        children,
        expanded,
        loadingDirs,
      };
    });
    await get().syncWatchers();
    get().persist();
  },

  // -------------------------------------------------------------------------
  // Session restore
  // -------------------------------------------------------------------------

  restoreSession: async () => {
    const session = loadSession();
    if (!session || session.roots.length === 0) return;
    const roots = session.roots;

    cursors.clear();
    const expanded: Record<string, boolean> = {};
    for (const key of session.expanded) {
      if (roots.some((r) => isSameOrInside(key, r.path))) expanded[key] = true;
    }
    set({
      roots,
      children: {},
      expanded,
      loadingDirs: {},
      tabs: [],
      activeTabId: null,
    });

    // Only load directories that are roots or were expanded last session (true lazy loading).
    const dirsToLoad = Object.keys(expanded).filter((key) =>
      roots.some((r) => isSameOrInside(key, r.path)),
    );
    await Promise.all(dirsToLoad.map((dir) => get().loadDir(dir)));

    // Prune roots that vanished, and expanded entries whose parent chain is broken.
    set((s) => {
      const children = { ...s.children };
      const nextExpanded = { ...s.expanded };
      for (const key of Object.keys(nextExpanded)) {
        if (children[key] === undefined) delete nextExpanded[key];
      }
      const roots = s.roots.filter(
        (r) => !nextExpanded[r.path] || children[r.path] !== undefined,
      );
      return { children, expanded: nextExpanded, roots };
    });
    if (get().roots.length === 0) return;

    const tabs: Tab[] = [];
    for (const saved of session.tabs) {
      try {
        const content = await readFile(saved.path);
        const id = newTabId();
        if (saved.cursor) cursors.set(id, cloneCursor(saved.cursor));
        tabs.push({
          id,
          path: saved.path,
          name: baseName(saved.path),
          content,
          savedContent: content,
          dirty: false,
          diskChanged: false,
          missing: false,
        });
      } catch {
        // File was deleted or moved since last session; skip it.
      }
    }
    const activeTab =
      (session.activePath && tabs.find((t) => normPath(t.path) === normPath(session.activePath!))) ||
      tabs[0] ||
      null;
    set({ tabs, activeTabId: activeTab?.id ?? null });
    await get().syncWatchers();
    get().persist();
  },

  // -------------------------------------------------------------------------
  // Tabs & editing
  // -------------------------------------------------------------------------

  openFile: async (path) => {
    const existing = get().tabs.find((t) => normPath(t.path) === normPath(path));
    if (existing) {
      get().setActiveTab(existing.id);
      return;
    }
    try {
      const content = await readFile(path);
      set((s) => {
        const dup = s.tabs.find((t) => normPath(t.path) === normPath(path));
        if (dup) return { activeTabId: dup.id };
        const tab: Tab = {
          id: newTabId(),
          path,
          name: baseName(path),
          content,
          savedContent: content,
          dirty: false,
          diskChanged: false,
          missing: false,
        };
        return { tabs: [...s.tabs, tab], activeTabId: tab.id };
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
            ? {
                ...t,
                savedContent: snapshot,
                dirty: t.content !== snapshot,
                diskChanged: false,
                missing: false,
              }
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

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  updateSettings: async (patch) => {
    const settings = { ...get().settings, ...patch };
    saveSettings(settings);
    set({ settings });
    // Reload every loaded directory with the new filters, then forget orphaned caches.
    const dirs = new Set<string>([
      ...get().roots.map((r) => r.path),
      ...Object.keys(get().children),
    ]);
    await Promise.all([...dirs].map((d) => get().refreshDir(d, true)));
    get().pruneOrphanDirs();
    await get().syncWatchers();
    get().persist();
  },

  pruneOrphanDirs() {
    const { roots, children, expanded } = get();
    const keep = new Set<string>();
    const visit = (dir: string) => {
      keep.add(dir);
      if (!expanded[dir]) return;
      const entries = children[dir];
      if (!entries) return;
      for (const entry of entries) {
        if (entry.is_dir && expanded[entry.path] && children[entry.path] !== undefined) {
          visit(entry.path);
        } else if (entry.is_dir && expanded[entry.path]) {
          keep.add(entry.path);
        }
      }
    };
    for (const r of roots) visit(r.path);
    const nextChildren: Record<string, DirEntry[]> = {};
    const nextLoading: Record<string, boolean> = {};
    const nextExpanded: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(children)) {
      if (keep.has(key)) nextChildren[key] = value;
    }
    for (const [key, value] of Object.entries(get().loadingDirs)) {
      if (keep.has(key)) nextLoading[key] = value;
    }
    for (const [key, value] of Object.entries(expanded)) {
      if (keep.has(key)) nextExpanded[key] = value;
    }
    set({ children: nextChildren, loadingDirs: nextLoading, expanded: nextExpanded });
  },

  // -------------------------------------------------------------------------
  // External filesystem changes (from the Rust watcher)
  // -------------------------------------------------------------------------

  handleFsChanges: async (changes) => {
    if (changes.length === 0) return;
    const dirsToRefresh = new Set<string>();
    const tabPaths = new Map<string, string>(); // normalized path -> actual changed path
    for (const change of changes) {
      const p = change.path;
      const state = get();
      // If the changed path is a loaded directory, refresh it too.
      for (const key of Object.keys(state.children)) {
        if (normPath(key) === normPath(p)) dirsToRefresh.add(key);
      }
      const parent = dirname(p);
      for (const key of Object.keys(state.children)) {
        if (normPath(key) === normPath(parent)) dirsToRefresh.add(key);
      }
      if (state.tabs.some((t) => normPath(t.path) === normPath(p))) {
        tabPaths.set(normPath(p), p);
      }
    }

    for (const p of tabPaths.values()) {
      const tab = get().tabs.find((t) => normPath(t.path) === normPath(p));
      if (tab) void get().syncTabFromDisk(tab.id, p);
    }
    await Promise.all([...dirsToRefresh].map((dir) => get().refreshDir(dir, true)));
  },

  syncTabFromDisk: async (tabId, diskPath) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    try {
      const content = await readFile(diskPath);
      const current = get().tabs.find((t) => t.id === tabId);
      if (!current || normPath(current.path) !== normPath(diskPath)) return;
      if (content === current.savedContent) {
        if (current.diskChanged || current.missing) {
          set((s) => ({
            tabs: s.tabs.map((t) =>
              t.id === tabId ? { ...t, diskChanged: false, missing: false } : t,
            ),
          }));
        }
        return;
      }
      if (current.dirty) {
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id === tabId ? { ...t, diskChanged: true, missing: false } : t,
          ),
        }));
        return;
      }
      // Clean tab: reload contents in place.
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                content,
                savedContent: content,
                dirty: false,
                diskChanged: false,
                missing: false,
              }
            : t,
        ),
        reloadToken: s.reloadToken + 1,
      }));
      get().setStatus({ kind: "info", text: `已从磁盘重新加载 ${current.name}` });
    } catch {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId ? { ...t, missing: true, diskChanged: false } : t,
        ),
      }));
    }
  },

  // -------------------------------------------------------------------------
  // File operations (tree context menu / dialogs)
  // -------------------------------------------------------------------------

  createFileIn: async (parent, name) => {
    try {
      const newPath = await createFile(parent, name);
      set((s) => ({ expanded: { ...s.expanded, [parent]: true } }));
      await get().refreshDir(parent, true);
      await get().syncWatchers();
      await get().openFile(newPath);
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
      throw err;
    }
  },

  createDirIn: async (parent, name) => {
    try {
      const newPath = await createDir(parent, name);
      set((s) => ({
        expanded: { ...s.expanded, [parent]: true, [newPath]: true },
      }));
      await get().refreshDir(parent, true);
      await get().loadDir(newPath);
      await get().syncWatchers();
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
      throw err;
    }
  },

  renameEntry: async (path, newName) => {
    try {
      const newPath = await renamePath(path, newName);
      if (normPath(newPath) === normPath(path)) {
        // Case-only rename on Windows: still refresh so the tree shows the new casing.
      }
      set((s) => {
        const remap = (record: Record<string, DirEntry[]>) => {
          const next: Record<string, DirEntry[]> = {};
          for (const [key, value] of Object.entries(record)) {
            if (isSameOrInside(key, path)) {
              const mappedKey = newPath + slicePathPrefix(key, path);
              next[mappedKey] = value.map((entry) => ({
                ...entry,
                path: newPath + slicePathPrefix(entry.path, path),
              }));
            } else {
              next[key] = value;
            }
          }
          return next;
        };
        const remapFlags = (record: Record<string, boolean>) => {
          const next: Record<string, boolean> = {};
          for (const [key, value] of Object.entries(record)) {
            if (isSameOrInside(key, path)) {
              next[newPath + slicePathPrefix(key, path)] = value;
            } else {
              next[key] = value;
            }
          }
          return next;
        };
        const tabs = s.tabs.map((t) => {
          if (!isSameOrInside(t.path, path)) return t;
          const mapped = newPath + slicePathPrefix(t.path, path);
          return { ...t, path: mapped, name: baseName(mapped) };
        });
        return {
          children: remap(s.children),
          loadingDirs: remapFlags(s.loadingDirs),
          expanded: remapFlags(s.expanded),
          tabs,
        };
      });
      await get().syncWatchers();
      const parent = dirname(newPath);
      await get().refreshDir(parent, true);
      get().setStatus({ kind: "info", text: `已重命名为 ${newName}` });
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
      throw err;
    }
  },

  deleteEntry: async (path) => {
    try {
      await deletePath(path);
      set((s) => {
        const children = { ...s.children };
        const expanded = { ...s.expanded };
        const loadingDirs = { ...s.loadingDirs };
        for (const key of Object.keys(children)) {
          if (isSameOrInside(key, path)) delete children[key];
        }
        for (const key of Object.keys(expanded)) {
          if (isSameOrInside(key, path)) delete expanded[key];
        }
        for (const key of Object.keys(loadingDirs)) {
          if (isSameOrInside(key, path)) delete loadingDirs[key];
        }
        const tabs = s.tabs.map((t) =>
          isSameOrInside(t.path, path) ? { ...t, missing: true, diskChanged: false } : t,
        );
        return { children, expanded, loadingDirs, tabs };
      });
      await get().syncWatchers();
      const parent = dirname(path);
      await get().refreshDir(parent, true);
      get().setStatus({ kind: "info", text: `已移到回收站：${baseName(path)}` });
      get().persist();
    } catch (err) {
      get().setStatus({ kind: "error", text: formatError(err) });
      throw err;
    }
  },
}));
