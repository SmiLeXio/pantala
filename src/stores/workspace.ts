import { create } from "zustand";

import { activeRootOf, normProjectPath, rootForPath } from "../lib/project";
import { pickRootColor } from "../lib/colors";
import { repoForPath, useGit } from "./git";
import { cursors, type CursorPos } from "../lib/cursors";
import {
  editorStates,
  scrollTops,
  trimTrailingWhitespaceInState,
  trimTrailingWhitespaceText,
  type PaneId,
} from "../lib/editorStates";
import { loadSession, saveSession } from "../lib/session";
import { useTerminals } from "./terminal";
import { isPerfRequested, perfMark, perfStat } from "../lib/perf";
import { notify } from "../lib/notify";
import {
  DEFAULT_SETTINGS,
  loadLegacySettings,
  parseSettings,
  serializeSettings,
  SETTINGS_VERSION,
  type EditorSettings,
  type SettingsCategory,
} from "../lib/settings";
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
  settingsPath,
  unwatchDir,
  watchDir,
  writeFileAtomic,
  type DirEntry,
} from "../lib/tauri";

export type { PaneId };

/** Markdown rendering mode per tab: source editor, readable view, or side-by-side split. */
export type MarkdownViewMode = "source" | "read" | "split";

export interface RootFolder {
  path: string;
  name: string;
  color: string;
}

export interface RemoteFileTabInfo {
  hostId: string;
  hostName: string;
  remotePath: string;
  /** Remote modification time (unix seconds) at the last read/write. */
  mtime: number | null;
}

export interface Tab {
  id: string;
  path: string;
  name: string;
  /** Present when this tab edits a file on a remote host through SFTP. */
  remote?: RemoteFileTabInfo;
  /** Buffer text, always `\n` line endings. */
  content: string;
  savedContent: string;
  dirty: boolean;
  /** Large-document edits defer full-text sync; the editor state is authoritative until synced. */
  deferredContent?: boolean;
  /** Disk changed externally while the tab has unsaved edits. */
  diskChanged: boolean;
  /** File no longer exists on disk. */
  missing: boolean;
  /** Encoding to use when saving back (`utf-8`, `utf-8-bom`, `gbk`, `utf-16le`, `utf-16be`). */
  encoding: string;
  /** Line ending to use when saving back (`\n` or `\r\n`). */
  eol: string;
  pane: PaneId;
  /** Pinned tabs stay at the left of their pane and are skipped by bulk close actions. */
  pinned: boolean;
  /** Preview tabs are reused by single-click opens and promoted on edit/save/double-click. */
  preview: boolean;
}

export interface StatusMessage {
  kind: "info" | "error";
  text: string;
}

/** Bottom status-bar content published by the active database tab. */
export interface DbStatus {
  left: string;
  right: string;
}

export interface FsChange {
  path: string;
  kind: string;
}

export interface FindRequest {
  pane: PaneId;
  replace: boolean;
  seq: number;
}

interface PaneLayout {
  tabs: Tab[];
  paneActive: Record<PaneId, string | null>;
  splitOpen: boolean;
  activePane: PaneId;
  activeTabId: string | null;
}

interface WorkspaceState {
  roots: RootFolder[];
  /** Path of the active project tab shown in the explorer and Git sidebar. */
  activeRootPath: string | null;
  children: Record<string, DirEntry[]>;
  expanded: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  tabs: Tab[];
  paneActive: Record<PaneId, string | null>;
  activePane: PaneId;
  splitOpen: boolean;
  activeTabId: string | null;
  sidebarVisible: boolean;
  cursor: { line: number; col: number };
  status: StatusMessage | null;
  settings: EditorSettings;
  /** True once settings.json has been read (or failed to load) on startup. */
  settingsLoaded: boolean;
  settingsPath: string | null;
  /** Category / item the settings dialog should open to (consumed by SettingsPanel). */
  settingsTarget: { category?: SettingsCategory; item?: string; seq: number } | null;
  /** Bumped whenever an editor buffer is reloaded from disk (external changes). */
  reloadToken: number;
  quickOpenOpen: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  gotoOpen: boolean;
  pendingCloseTabId: string | null;
  /** Remaining dirty tabs awaiting confirmation after a bulk close action. */
  pendingCloseQueue: string[];
  revealRequest: { path: string; seq: number } | null;
  findRequest: FindRequest | null;
  /** Per-tab Markdown view mode (missing / "source" = normal editor). */
  markdownModes: Record<string, MarkdownViewMode>;
  perfOpen: boolean;
  /** True while the database workspace (SQL / data tabs) replaces the file editor area. */
  dbWorkspaceOpen: boolean;
  dbStatus: DbStatus | null;

  init: () => Promise<void>;
  /** Restore the workspace session and background services after onboarding. */
  startSession: () => Promise<void>;
  /** Discover Git repositories for the current projects (no-op when Git module is off). */
  discoverGit: () => Promise<void>;
  loadSettingsFromDisk: () => Promise<void>;
  writeSettingsFile: () => Promise<void>;
  applySettingsFromFile: (text: string) => Promise<boolean>;
  setQuickOpenOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  /** Open settings, optionally switching to a category and highlighting a setting row. */
  openSettings: (target?: { category?: SettingsCategory; item?: string }) => void;
  setGotoOpen: (open: boolean) => void;
  setMarkdownMode: (tabId: string, mode: MarkdownViewMode) => void;
  setPerfOpen: (open: boolean) => void;
  setDbWorkspaceOpen: (open: boolean) => void;
  setDbStatus: (status: DbStatus | null) => void;
  saveAll: () => Promise<void>;
  openTerminalHere: () => Promise<void>;
  toggleSidebar: () => void;
  openFind: (pane: PaneId, replace: boolean) => void;
  addRootDialog: () => Promise<void>;
  addRoots: (paths: string[]) => Promise<void>;
  removeRoot: (path: string) => Promise<void>;
  setActiveProject: (path: string) => void;
  /** Move a project tab before/after another one; order is persisted in the session. */
  reorderRoot: (path: string, targetPath: string, after: boolean) => void;
  restoreSession: () => Promise<void>;
  loadDir: (dir: string) => Promise<void>;
  refreshDir: (dir: string, silent?: boolean) => Promise<void>;
  toggleDir: (dir: string) => void;
  openFile: (path: string, paneId?: PaneId, options?: { preview?: boolean }) => Promise<void>;
  /** Open a remote text file loaded over SFTP in an editor tab marked 「远程」. */
  openRemoteFile: (input: {
    hostId: string;
    hostName: string;
    remotePath: string;
    content: string;
    eol: string;
    mtime: number | null;
    size: number;
  }) => void;
  /** Close every remote editor tab without prompting (module disabled). */
  closeRemoteTabs: () => void;
  /** Keep remote editor tabs in sync after a remote rename. */
  updateRemoteTabPath: (hostId: string, oldPath: string, newPath: string) => void;
  /** Turn a preview tab into a regular tab (double-click, pin, etc.). */
  promotePreviewTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  setActivePane: (pane: PaneId) => void;
  toggleSplit: () => void;
  reorderTab: (tabId: string, targetPane: PaneId, targetTabId: string | null, after: boolean) => void;
  moveTabToPane: (tabId: string, targetPane: PaneId) => void;
  updateContent: (id: string, content: string) => void;
  /** Flag a tab dirty without copying the whole buffer (used for large documents). */
  markDirty: (id: string) => void;
  closeTab: (id: string) => void;
  requestCloseTab: (id: string) => void;
  requestCloseTabs: (ids: string[]) => void;
  confirmCloseTab: () => void;
  cancelCloseTab: () => void;
  togglePinTab: (id: string) => void;
  /** Switch to the explorer sidebar and scroll/reveal a file in the tree. */
  revealInExplorerView: (path: string) => Promise<void>;
  saveActive: () => Promise<void>;
  saveTab: (
    id: string,
    silent?: boolean,
    deferErrorToast?: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  setCursorPos: (line: number, col: number) => void;
  setStatus: (status: StatusMessage | null) => void;
  updateSettings: (patch: Partial<EditorSettings>) => Promise<void>;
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
// Path & pane helpers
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

let workspaceBooted = false;
let tabSeq = 0;
function newTabId(): string {
  tabSeq += 1;
  return `tab-${Date.now().toString(36)}-${tabSeq}`;
}

/** Ensure the pane layout is self-consistent (valid active ids, side pane collapsed when hidden). */
function normalizePanes(input: {
  tabs: Tab[];
  paneActive: Record<PaneId, string | null>;
  splitOpen: boolean;
  activePane: PaneId;
}): PaneLayout {
  let tabs = [...input.tabs];
  let paneActive = { ...input.paneActive };
  let splitOpen = input.splitOpen;
  let activePane = input.activePane;

  if (!splitOpen) {
    tabs = tabs.map((t) => (t.pane === "main" ? t : { ...t, pane: "main" as const }));
    const mainActive =
      paneActive.main && tabs.some((t) => t.id === paneActive.main)
        ? paneActive.main
        : paneActive.side && tabs.some((t) => t.id === paneActive.side)
          ? paneActive.side
          : (tabs[0]?.id ?? null);
    paneActive = { main: mainActive, side: null };
    activePane = "main";
  } else {
    const resolve = (pane: PaneId): string | null => {
      const own = tabs.filter((t) => t.pane === pane);
      if (paneActive[pane] && own.some((t) => t.id === paneActive[pane])) return paneActive[pane];
      return own[0]?.id ?? null;
    };
    paneActive = { main: resolve("main"), side: resolve("side") };
  }
  // Pinned tabs always lead their pane; Array.prototype.sort is stable so the
  // relative order of pinned tabs (and of unpinned tabs) is preserved.
  tabs = [...tabs].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const activeTabId = paneActive[activePane] ?? null;
  return { tabs, paneActive, splitOpen, activePane, activeTabId };
}

function cursorForTab(tabId: string | null): { line: number; col: number } {
  if (!tabId) return { line: 1, col: 1 };
  const state = editorStates.get(tabId);
  if (!state) return { line: 1, col: 1 };
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return { line: line.number, col: head - line.from + 1 };
}

function hasTrailingWhitespace(content: string): boolean {
  return content.split("\n").some((line) => /[ \t]+$/.test(line));
}

let statusTimer: number | undefined;
let persistTimer: number | undefined;
let settingsWriteTimer: number | undefined;
let gitRefreshTimer: number | undefined;
const autoSaveTimers = new Map<string, number>();

function scheduleGitRefresh(delay = 250): void {
  if (gitRefreshTimer) window.clearTimeout(gitRefreshTimer);
  gitRefreshTimer = window.setTimeout(() => {
    gitRefreshTimer = undefined;
    if (!useWorkspace.getState().settings.modules.git) return;
    if (Object.keys(useGit.getState().repos).length > 0) void useGit.getState().refresh();
  }, delay);
}

function clearAutoSaveTimer(tabId: string): void {
  const timer = autoSaveTimers.get(tabId);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    autoSaveTimers.delete(tabId);
  }
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const applyLayout = (layout: PaneLayout, extra: Partial<WorkspaceState> = {}) => {
    set({
      tabs: layout.tabs,
      paneActive: layout.paneActive,
      splitOpen: layout.splitOpen,
      activePane: layout.activePane,
      activeTabId: layout.activeTabId,
      cursor: cursorForTab(layout.activeTabId),
      ...extra,
    });
  };

  const refreshExplorerDirs = async () => {
    const dirs = new Set<string>([
      ...get().roots.map((r) => r.path),
      ...Object.keys(get().children),
    ]);
    await Promise.all([...dirs].map((d) => get().refreshDir(d, true)));
    get().pruneOrphanDirs();
    await get().syncWatchers();
  };

  const repoForRoot = (root: RootFolder | null): string | null => {
    if (!root) return null;
    const git = useGit.getState();
    return git.rootRepos[root.path] ?? repoForPath(git.repos, root.path);
  };

  /** Switch the active project tab and keep Git/sidebar state in sync. */
  const activateRoot = (
    path: string | null,
    opts: { persist?: boolean; refreshGit?: boolean } = {},
  ) => {
    const state = get();
    const gitEnabled = state.settings.modules.git;
    const nextRoot = path
      ? (state.roots.find((r) => normProjectPath(r.path) === normProjectPath(path)) ?? null)
      : null;
    const nextPath = nextRoot?.path ?? null;
    if (state.activeRootPath === nextPath) {
      if (nextRoot && gitEnabled) {
        const git = useGit.getState();
        const repo = repoForRoot(nextRoot);
        if (repo) {
          if (git.activeRepo !== repo) git.setActiveRepo(repo);
          if (opts.refreshGit) void git.refresh(repo);
        }
      }
      if (opts.persist) get().persist();
      return;
    }
    set({
      activeRootPath: nextPath,
      ...(nextRoot ? { expanded: { ...state.expanded, [nextRoot.path]: true } } : {}),
    });
    if (nextRoot) {
      if (state.children[nextRoot.path] === undefined) void get().loadDir(nextRoot.path);
      else if (opts.refreshGit) void get().refreshDir(nextRoot.path, true);
      if (gitEnabled) {
        const git = useGit.getState();
        const repo = repoForRoot(nextRoot);
        if (repo) {
          if (git.activeRepo !== repo) git.setActiveRepo(repo);
          if (opts.refreshGit) void git.refresh(repo);
        } else if (Object.keys(git.repos).length > 0) {
          // The active project is not a Git repository; stop showing another project's repo.
          git.setActiveRepo(null);
        }
      }
    }
    if (opts.persist) get().persist();
  };

  /** Follow the active file/root when the active editor tab changes. */
  const followFileRoot = (path: string) => {
    const root = rootForPath(get().roots, path);
    if (root && root.path !== get().activeRootPath) activateRoot(root.path);
  };

  const syncActiveRepoAfterDiscover = () => {
    if (!get().settings.modules.git) return;
    const activeRoot = activeRootOf(get().roots, get().activeRootPath);
    if (!activeRoot) return;
    const git = useGit.getState();
    const repo = repoForRoot(activeRoot);
    if (repo) {
      if (git.activeRepo !== repo) git.setActiveRepo(repo);
    } else if (Object.keys(git.repos).length > 0) {
      git.setActiveRepo(null);
    }
  };

  const focusTab = (id: string) => {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) return;
    if (!tab.remote) followFileRoot(tab.path);
    set({
      paneActive: { ...get().paneActive, [tab.pane]: id },
      activePane: tab.pane,
      activeTabId: id,
      cursor: cursorForTab(id),
      dbWorkspaceOpen: false,
    });
    get().persist();
    if (!tab.remote && get().settings.modules.git) void useGit.getState().refreshForPath(tab.path);
  };

  const scheduleAutoSave = (tabId: string) => {
    clearAutoSaveTimer(tabId);
    const delay = get().settings.autoSaveDelay;
    const timer = window.setTimeout(() => {
      autoSaveTimers.delete(tabId);
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab && tab.dirty && !tab.missing && get().settings.autoSave) {
        void get().saveTab(tabId, true);
      }
    }, delay);
    autoSaveTimers.set(tabId, timer);
  };

  return {
    roots: [],
    activeRootPath: null,
    children: {},
    expanded: {},
    loadingDirs: {},
    tabs: [],
    paneActive: { main: null, side: null },
    activePane: "main",
    splitOpen: false,
    activeTabId: null,
    sidebarVisible: true,
    cursor: { line: 1, col: 1 },
    status: null,
    settings: DEFAULT_SETTINGS,
    settingsLoaded: false,
    settingsPath: null,
    settingsTarget: null,
    reloadToken: 0,
    quickOpenOpen: false,
    commandPaletteOpen: false,
    settingsOpen: false,
    gotoOpen: false,
    pendingCloseTabId: null,
    pendingCloseQueue: [],
    revealRequest: null,
    findRequest: null,
    markdownModes: {},
    perfOpen: isPerfRequested(),
    dbWorkspaceOpen: false,
    dbStatus: null,

    // -----------------------------------------------------------------------
    // Startup & settings
    // -----------------------------------------------------------------------

    async init() {
      perfMark("init-start");
      await get().loadSettingsFromDisk();
      perfMark("settings-loaded");
      // First-run (or upgraded) installs show the onboarding wizard before any
      // workspace state, session restore or background service is initialized.
      if (!get().settings.onboarded) return;
      await get().startSession();
    },

    async startSession() {
      if (workspaceBooted) return;
      workspaceBooted = true;
      await get().restoreSession();
      perfMark("session-restored");
      await get().discoverGit();
      perfMark("init-done");
    },

    async discoverGit() {
      if (!get().settings.modules.git) return;
      await useGit.getState().discover(get().roots.map((r) => r.path));
      syncActiveRepoAfterDiscover();
    },

    async loadSettingsFromDisk() {
      try {
        const path = await settingsPath();
        set({ settingsPath: path });
        let text: string | null = null;
        try {
          text = (await readFile(path)).content;
        } catch {
          text = null;
        }
        if (text === null) {
          // First run: create settings.json from defaults plus any M1 localStorage options.
          const settings = parseSettings({ ...DEFAULT_SETTINGS, ...loadLegacySettings() });
          set({ settings });
          void writeFileAtomic(path, serializeSettings(settings), "utf-8", "\n").catch(() => {});
          return;
        }
        try {
          const raw = JSON.parse(text) as unknown;
          const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
          if (data.settingsVersion === SETTINGS_VERSION) {
            const settings = parseSettings(data);
            set({ settings });
            // Older v2 files predate modules / onboarded: fill them in on disk while
            // preserving every existing user setting.
            if (!data.modules || typeof data.onboarded !== "boolean") {
              void writeFileAtomic(path, serializeSettings(settings), "utf-8", "\n").catch(() => {});
            }
          } else {
            // Older versions hid dotfiles and gitignored entries by default, which
            // made the explorer look incomplete. Migrate existing installs once.
            const settings = parseSettings({ ...data, showHidden: true, showIgnored: true });
            set({ settings });
            void writeFileAtomic(path, serializeSettings(settings), "utf-8", "\n").catch(() => {});
          }
        } catch (err) {
          set({ settings: DEFAULT_SETTINGS });
          notify.error("设置文件 JSON 无效", {
            description: "已使用默认设置",
            detail: (err as Error).message,
            key: "settings-load",
          });
        }
      } catch {
        // Config dir unavailable: stay on defaults merged with legacy options.
        set({ settings: parseSettings({ ...DEFAULT_SETTINGS, ...loadLegacySettings() }) });
      } finally {
        set({ settingsLoaded: true });
      }
    },

    async writeSettingsFile() {
      const path = get().settingsPath;
      if (!path) return;
      try {
        await writeFileAtomic(path, serializeSettings(get().settings), "utf-8", "\n");
      } catch (err) {
        notify.error("写入设置文件失败", {
          description: formatError(err),
          key: "settings-write",
        });
      }
    },

    async applySettingsFromFile(text) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        notify.error("设置文件 JSON 无效，未应用", {
          description: (err as Error).message,
          key: "settings-apply",
        });
        return false;
      }
      const prev = get().settings;
      const settings = parseSettings(parsed);
      set({ settings });
      if (prev.showHidden !== settings.showHidden || prev.showIgnored !== settings.showIgnored) {
        await refreshExplorerDirs();
      }
      get().setStatus({ kind: "info", text: "设置已应用" });
      return true;
    },

    // -----------------------------------------------------------------------
    // Simple UI flags
    // -----------------------------------------------------------------------

    setQuickOpenOpen(open) {
      set({ quickOpenOpen: open });
    },

    setCommandPaletteOpen(open) {
      set({ commandPaletteOpen: open });
    },

    setSettingsOpen(open) {
      set(open ? { settingsOpen: true, settingsTarget: null } : { settingsOpen: false });
    },

    openSettings(target) {
      set((s) => ({
        settingsOpen: true,
        settingsTarget: target
          ? { ...target, seq: (s.settingsTarget?.seq ?? 0) + 1 }
          : null,
      }));
    },

    setGotoOpen(open) {
      set({ gotoOpen: open });
    },

    setMarkdownMode(tabId, mode) {
      set((s) => ({
        markdownModes: { ...s.markdownModes, [tabId]: mode },
      }));
    },

    setPerfOpen(open) {
      set({ perfOpen: open });
    },

    setDbWorkspaceOpen(open) {
      set({ dbWorkspaceOpen: open });
    },

    setDbStatus(status) {
      const prev = get().dbStatus;
      if (prev?.left === status?.left && prev?.right === status?.right) return;
      set({ dbStatus: status });
    },

    async saveAll() {
      const dirty = get().tabs.filter((t) => t.dirty && !t.missing);
      if (dirty.length === 0) {
        get().setStatus({ kind: "info", text: "没有需要保存的文件" });
        return;
      }
      let saved = 0;
      const failed: { name: string; path: string; error: string }[] = [];
      for (const tab of dirty) {
        const result = await get().saveTab(tab.id, true, true);
        if (result.ok) saved += 1;
        else failed.push({ name: tab.name, path: tab.path, error: result.error ?? "未知错误" });
      }
      const remaining = get().tabs.filter((t) => t.dirty && !t.missing).length;
      if (failed.length > 0) {
        notify.error(`${failed.length} 个文件保存失败`, {
          description: failed.map((item) => item.name).join("、"),
          detail: failed
            .map((item) => `${item.path}\n  ${item.error}`)
            .join("\n"),
          key: "save-all-failed",
        });
      }
      if (saved > 0 && remaining === 0) {
        get().setStatus({ kind: "info", text: `已保存 ${saved} 个文件` });
      }
    },

    async openTerminalHere() {
      const state = get();
      if (!state.settings.modules.terminal) {
        notify.info("终端模块已关闭", {
          description: "可在设置 → 模块中开启终端模块",
          key: "terminal-module-off",
        });
        return;
      }
      const tab = state.tabs.find((t) => t.id === state.activeTabId);
      const activeRoot = activeRootOf(state.roots, state.activeRootPath);
      const target = activeRoot?.path ?? tab?.path ?? state.roots[0]?.path;
      if (!target) {
        notify.error("无法打开终端", {
          description: "没有可打开终端的工作区目录",
          key: "terminal-cwd",
        });
        return;
      }
      // Embedded terminal: show the dock for this project (or hide it when its tab is active).
      await useTerminals.getState().openForProject(target);
    },

    toggleSidebar() {
      set((s) => ({ sidebarVisible: !s.sidebarVisible }));
    },

    openFind(pane, replace) {
      const seq = (get().findRequest?.seq ?? 0) + 1;
      set({ findRequest: { pane, replace, seq } });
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
      const { roots, activeRootPath, expanded, tabs, paneActive, activePane, splitOpen, activeTabId } = get();
      // Remote (SFTP) tabs are session-only and never restored from disk.
      const localTabs = tabs.filter((t) => !t.remote);
      const pathOf = (id: string | null) => localTabs.find((t) => t.id === id)?.path ?? null;
      const activeTab = localTabs.find((t) => t.id === activeTabId);
      saveSession({
        roots,
        activeRoot: activeRootPath,
        tabs: localTabs.map((t) => ({
          path: t.path,
          cursor: cursors.get(t.id) ?? null,
          scrollTop: scrollTops.get(t.id),
          pane: t.pane,
          pinned: t.pinned,
          preview: t.preview,
        })),
        activePath: activeTab?.path ?? null,
        expanded: Object.keys(expanded).filter((k) => expanded[k]),
        paneActive: { main: pathOf(paneActive.main), side: pathOf(paneActive.side) },
        activePane,
        splitOpen,
      });
    },

    persistSoon() {
      if (persistTimer) window.clearTimeout(persistTimer);
      persistTimer = window.setTimeout(() => get().persist(), 300);
    },

    // -----------------------------------------------------------------------
    // Directory loading / tree state
    // -----------------------------------------------------------------------

    loadDir: async (dir) => {
      const state = get();
      if (state.children[dir] !== undefined || state.loadingDirs[dir]) return;
      set((s) => ({ loadingDirs: { ...s.loadingDirs, [dir]: true } }));
      try {
        const startedAt = performance.now();
        const entries = await listDir(dir, get().settings);
        perfStat("list-dir", performance.now() - startedAt);
        set((s) => ({
          children: { ...s.children, [dir]: entries },
          loadingDirs: { ...s.loadingDirs, [dir]: false },
        }));
        const isRoot = get().roots.some((r) => normPath(r.path) === normPath(dir));
        if (isRoot) requestAnimationFrame(() => perfMark("root-painted"));
        if (get().expanded[dir] && !isRoot) {
          void watchDir(dir).catch(() => {});
        }
      } catch (err) {
        const description = formatError(err);
        set((s) => ({
          loadingDirs: { ...s.loadingDirs, [dir]: false },
          expanded: shallowCopyDelete(s.expanded, dir),
        }));
        notify.error("加载文件夹失败", {
          description,
          detail: dir,
          key: `load-dir-${dir}`,
        });
        void unwatchDir(dir).catch(() => {});
      }
    },

    refreshDir: async (dir, silent = true) => {
      try {
        const startedAt = performance.now();
        const entries = await listDir(dir, get().settings);
        perfStat("list-dir", performance.now() - startedAt);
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
        set((s) => ({
          children: shallowCopyDelete(s.children, dir),
          expanded: shallowCopyDelete(s.expanded, dir),
          loadingDirs: shallowCopyDelete(s.loadingDirs, dir),
        }));
        if (!silent) {
          notify.error("刷新文件夹失败", {
            description: formatError(err),
            detail: dir,
            key: `refresh-dir-${dir}`,
          });
        }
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

    // -----------------------------------------------------------------------
    // Roots
    // -----------------------------------------------------------------------

    addRootDialog: async () => {
      try {
        const paths = await pickFolders();
        if (paths.length > 0) await get().addRoots(paths);
      } catch (err) {
        notify.error("打开项目文件夹失败", {
          description: formatError(err),
          key: "pick-folders",
        });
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
      if (readable.length > 0) activateRoot(readable[0].path);
      get().persist();
      await get().discoverGit();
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
        const roots = s.roots.filter((r) => normPath(r.path) !== normPath(path));
        const activeRemoved =
          s.activeRootPath !== null && normPath(s.activeRootPath) === normPath(path);
        return {
          roots,
          activeRootPath: activeRemoved ? (roots[0]?.path ?? null) : s.activeRootPath,
          children,
          expanded,
          loadingDirs,
        };
      });
      await get().syncWatchers();
      get().persist();
      await get().discoverGit();
    },

    setActiveProject(path) {
      activateRoot(path, { persist: true, refreshGit: true });
    },

    reorderRoot(path, targetPath, after) {
      const from = get().roots.findIndex(
        (r) => normProjectPath(r.path) === normProjectPath(path),
      );
      if (from < 0) return;
      const targetIdxBefore = get().roots.findIndex(
        (r) => normProjectPath(r.path) === normProjectPath(targetPath),
      );
      if (targetIdxBefore < 0 || targetIdxBefore === from) return;
      const roots = [...get().roots];
      const [moving] = roots.splice(from, 1);
      const targetIdx = roots.findIndex(
        (r) => normProjectPath(r.path) === normProjectPath(targetPath),
      );
      if (targetIdx < 0) {
        roots.splice(from, 0, moving);
        return;
      }
      roots.splice(targetIdx + (after ? 1 : 0), 0, moving);
      set({ roots });
      get().persist();
    },

    // -----------------------------------------------------------------------
    // Session restore
    // -----------------------------------------------------------------------

    restoreSession: async () => {
      const session = loadSession();
      if (!session || session.roots.length === 0) return;
      const roots = session.roots;

      cursors.clear();
      scrollTops.clear();
      const expanded: Record<string, boolean> = {};
      for (const key of session.expanded) {
        if (roots.some((r) => isSameOrInside(key, r.path))) expanded[key] = true;
      }
      set({
        roots,
        activeRootPath: null,
        children: {},
        expanded,
        loadingDirs: {},
        tabs: [],
        paneActive: { main: null, side: null },
        activePane: "main",
        splitOpen: false,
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
        const savedActive = session.activeRoot
          ? roots.find((r) => normPath(r.path) === normPath(session.activeRoot as string))
          : undefined;
        const activePathRoot = rootForPath(roots, session.activePath);
        const activeRootPath = savedActive?.path ?? activePathRoot?.path ?? roots[0]?.path ?? null;
        return { children, expanded: nextExpanded, roots, activeRootPath };
      });
      if (get().roots.length === 0) return;

      const savedSplit = session.splitOpen === true;
      const tabs: Tab[] = [];
      const pathToTab: { path: string; pane: PaneId; id: string }[] = [];
      // Read restored files concurrently so 20-tab sessions do not serialize IPC round-trips.
      const loadedTabs = await Promise.all(
        session.tabs.map(async (saved) => {
          try {
            return { saved, file: await readFile(saved.path) };
          } catch {
            // File was deleted or moved since last session; skip it.
            return null;
          }
        }),
      );
      for (const loaded of loadedTabs) {
        if (!loaded) continue;
        const { saved, file } = loaded;
        const id = newTabId();
        if (saved.cursor) cursors.set(id, cloneCursor(saved.cursor));
        if (typeof saved.scrollTop === "number") scrollTops.set(id, saved.scrollTop);
        const pane: PaneId = savedSplit && saved.pane === "side" ? "side" : "main";
        tabs.push({
          id,
          path: saved.path,
          name: baseName(saved.path),
          content: file.content,
          savedContent: file.content,
          dirty: false,
          diskChanged: false,
          missing: false,
          encoding: file.encoding,
          eol: file.eol,
          pane,
          pinned: saved.pinned === true,
          preview: saved.preview === true,
        });
        pathToTab.push({ path: saved.path, pane, id });
      }
      const findSaved = (pane: PaneId, path: string | null | undefined): string | null => {
        if (!path) return null;
        const hit = pathToTab.find(
          (t) => t.pane === pane && normPath(t.path) === normPath(path),
        );
        return hit?.id ?? null;
      };
      const hasSide = tabs.some((t) => t.pane === "side");
      const splitOpen = savedSplit && hasSide;
      const layout = normalizePanes({
        tabs,
        paneActive: {
          main: findSaved("main", session.paneActive?.main ?? session.activePath),
          side: findSaved("side", session.paneActive?.side ?? session.activePath),
        },
        splitOpen,
        activePane: session.activePane === "side" && splitOpen ? "side" : "main",
      });
      applyLayout(layout);
      await get().syncWatchers();
      get().persist();
    },

    // -----------------------------------------------------------------------
    // Tabs, panes & editing
    // -----------------------------------------------------------------------

    openFile: async (path, targetPane, options) => {
      const startedAt = performance.now();
      const wantPreview = options?.preview === true;
      const existing = get().tabs.find((t) => !t.remote && normPath(t.path) === normPath(path));
      if (existing) {
        if (!wantPreview && existing.preview) get().promotePreviewTab(existing.id);
        focusTab(existing.id);
        return;
      }
      try {
        const file = await readFile(path);
        const desired: PaneId = targetPane ?? get().activePane;
        let createdId: string | null = null;
        let dupId: string | null = null;
        set((s) => {
          const dup = s.tabs.find((t) => !t.remote && normPath(t.path) === normPath(path));
          if (dup) {
            dupId = dup.id;
            return {};
          }
          const pane: PaneId = desired === "side" && !s.splitOpen ? "main" : desired;
          const tab: Tab = {
            id: newTabId(),
            path,
            name: baseName(path),
            content: file.content,
            savedContent: file.content,
            dirty: false,
            diskChanged: false,
            missing: false,
            encoding: file.encoding,
            eol: file.eol,
            pane,
            pinned: false,
            preview: wantPreview,
          };
          createdId = tab.id;
          // Preview opens reuse the existing preview tab slot in this pane;
          // other opens append a regular tab.
          let nextTabs: Tab[];
          if (wantPreview) {
            const replaceIdx = s.tabs.findIndex(
              (t) => t.preview && !t.dirty && !t.pinned && t.pane === pane,
            );
            nextTabs =
              replaceIdx >= 0
                ? s.tabs.map((t, i) => (i === replaceIdx ? tab : t))
                : [...s.tabs, tab];
          } else {
            nextTabs = [...s.tabs, tab];
          }
          const layout = normalizePanes({
            tabs: nextTabs,
            paneActive: { ...s.paneActive, [pane]: tab.id },
            splitOpen: s.splitOpen,
            activePane: pane,
          });
          return {
            tabs: layout.tabs,
            paneActive: layout.paneActive,
            splitOpen: layout.splitOpen,
            activePane: layout.activePane,
            activeTabId: layout.activeTabId,
            cursor: cursorForTab(layout.activeTabId),
          };
        });
        if (dupId) {
          if (!wantPreview) {
            const dupTab = get().tabs.find((t) => t.id === dupId);
            if (dupTab?.preview) get().promotePreviewTab(dupId);
          }
          focusTab(dupId);
        } else if (createdId) {
          followFileRoot(path);
          get().persist();
          if (get().settings.modules.git) void useGit.getState().refreshForPath(path);
          perfStat("file-open", performance.now() - startedAt);
        }
      } catch (err) {
        notify.error("打开文件失败", {
          description: formatError(err),
          detail: path,
          key: `open-file-${path}`,
        });
      }
    },

    openRemoteFile(input) {
      const existing = get().tabs.find(
        (t) =>
          t.remote &&
          t.remote.hostId === input.hostId &&
          t.remote.remotePath === input.remotePath,
      );
      if (existing) {
        focusTab(existing.id);
        return;
      }
      let createdId: string | null = null;
      set((s) => {
        const pane: PaneId = s.activePane === "side" && !s.splitOpen ? "main" : s.activePane;
        const tab: Tab = {
          id: newTabId(),
          path: input.remotePath,
          name: baseName(input.remotePath),
          remote: {
            hostId: input.hostId,
            hostName: input.hostName,
            remotePath: input.remotePath,
            mtime: input.mtime,
          },
          content: input.content,
          savedContent: input.content,
          dirty: false,
          diskChanged: false,
          missing: false,
          encoding: "utf-8",
          eol: input.eol || "\n",
          pane,
          pinned: false,
          preview: false,
        };
        createdId = tab.id;
        const layout = normalizePanes({
          tabs: [...s.tabs, tab],
          paneActive: { ...s.paneActive, [pane]: tab.id },
          splitOpen: s.splitOpen,
          activePane: pane,
        });
        return {
          tabs: layout.tabs,
          paneActive: layout.paneActive,
          splitOpen: layout.splitOpen,
          activePane: layout.activePane,
          activeTabId: layout.activeTabId,
          cursor: cursorForTab(layout.activeTabId),
        };
      });
      if (createdId) get().persist();
    },

    closeRemoteTabs() {
      const s = get();
      if (!s.tabs.some((t) => t.remote)) return;
      const ids = new Set(s.tabs.filter((t) => t.remote).map((t) => t.id));
      for (const id of ids) {
        clearAutoSaveTimer(id);
        scrollTops.delete(id);
      }
      const tabs = s.tabs.filter((t) => !ids.has(t.id));
      const paneActive: Record<PaneId, string | null> = { ...s.paneActive };
      for (const pane of ["main", "side"] as PaneId[]) {
        if (paneActive[pane] && ids.has(paneActive[pane] as string)) paneActive[pane] = null;
      }
      let splitOpen = s.splitOpen;
      let finalTabs = tabs;
      const sideCount = tabs.filter((t) => t.pane === "side").length;
      const mainCount = tabs.filter((t) => t.pane === "main").length;
      if (splitOpen && sideCount === 0) splitOpen = false;
      if (mainCount === 0 && sideCount > 0) {
        finalTabs = tabs.map((t) => (t.pane === "main" ? t : { ...t, pane: "main" as const }));
        paneActive.main = paneActive.main ?? paneActive.side;
        paneActive.side = null;
        splitOpen = false;
      }
      let activePane = s.activePane;
      if (activePane === "side" && !splitOpen) activePane = "main";
      const layout = normalizePanes({ tabs: finalTabs, paneActive, splitOpen, activePane });
      applyLayout(layout);
      get().persist();
    },

    updateRemoteTabPath(hostId, oldPath, newPath) {
      let changed = false;
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.remote && t.remote.hostId === hostId && t.remote.remotePath === oldPath) {
            changed = true;
            return {
              ...t,
              path: newPath,
              name: baseName(newPath),
              remote: { ...t.remote, remotePath: newPath },
            };
          }
          return t;
        }),
      }));
      if (changed) get().persistSoon();
    },

    promotePreviewTab(id) {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab || !tab.preview) return;
      set((s) => ({
        tabs: s.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)),
      }));
      get().persist();
    },

    setActiveTab(id) {
      if (get().activeTabId === id && get().activePane === get().tabs.find((t) => t.id === id)?.pane) {
        return;
      }
      focusTab(id);
    },

    setActivePane(pane) {
      const s = get();
      if (pane === "side" && !s.splitOpen) return;
      if (s.activePane === pane) return;
      set({
        activePane: pane,
        activeTabId: s.paneActive[pane],
        cursor: cursorForTab(s.paneActive[pane]),
      });
      const nextTab = get().tabs.find((t) => t.id === get().activeTabId);
      if (nextTab) followFileRoot(nextTab.path);
      get().persistSoon();
    },

    toggleSplit() {
      const s = get();
      if (!s.splitOpen) {
        const layout = normalizePanes({
          tabs: s.tabs,
          paneActive: s.paneActive,
          splitOpen: true,
          activePane: "side",
        });
        applyLayout(layout);
      } else {
        const tabs = s.tabs.map((t) => (t.pane === "side" ? { ...t, pane: "main" as const } : t));
        const layout = normalizePanes({
          tabs,
          paneActive: { main: s.paneActive.main ?? s.paneActive.side, side: null },
          splitOpen: false,
          activePane: "main",
        });
        applyLayout(layout);
      }
      get().persist();
    },

    reorderTab(tabId, targetPane, targetTabId, after) {
      const s = get();
      const tab = s.tabs.find((t) => t.id === tabId);
      if (!tab || tabId === targetTabId) return;
      const splitOpen = targetPane === "side" ? true : s.splitOpen;
      const oldPane = tab.pane;
      const moving: Tab = tab.pane === targetPane ? tab : { ...tab, pane: targetPane };
      const rest = s.tabs.filter((t) => t.id !== tabId);
      let insertAt: number;
      if (targetTabId && targetTabId !== tabId) {
        const idx = rest.findIndex((t) => t.id === targetTabId);
        insertAt = idx < 0 ? rest.length : idx + (after ? 1 : 0);
      } else {
        let lastIdx = -1;
        rest.forEach((t, i) => {
          if (t.pane === targetPane) lastIdx = i;
        });
        insertAt = lastIdx + 1;
      }
      const tabs = [...rest.slice(0, insertAt), moving, ...rest.slice(insertAt)];
      const paneActive: Record<PaneId, string | null> = { ...s.paneActive, [targetPane]: tabId };
      if (oldPane !== targetPane && paneActive[oldPane] === tabId) paneActive[oldPane] = null;
      const layout = normalizePanes({
        tabs,
        paneActive,
        splitOpen,
        activePane: targetPane,
      });
      applyLayout(layout);
      const moved = get().tabs.find((t) => t.id === tabId);
      if (moved) followFileRoot(moved.path);
      get().persist();
    },

    moveTabToPane(tabId, targetPane) {
      get().reorderTab(tabId, targetPane, null, true);
    },

    updateContent(id, content) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === id
            ? {
                ...t,
                content,
                dirty: content !== t.savedContent,
                deferredContent: false,
                preview: false,
              }
            : t,
        ),
      }));
      if (get().settings.autoSave) scheduleAutoSave(id);
      get().persistSoon();
    },

    markDirty(id) {
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== id) return t;
          if (t.dirty && t.deferredContent && !t.preview) return t;
          return { ...t, dirty: true, deferredContent: true, preview: false };
        }),
      }));
      if (get().settings.autoSave) scheduleAutoSave(id);
      get().persistSoon();
    },

    closeTab(id) {
      clearAutoSaveTimer(id);
      const s = get();
      const closing = s.tabs.find((t) => t.id === id);
      if (!closing) return;
      const tabs = s.tabs.filter((t) => t.id !== id);
      const paneActive: Record<PaneId, string | null> = { ...s.paneActive };
      for (const pane of ["main", "side"] as PaneId[]) {
        if (paneActive[pane] === id) paneActive[pane] = null;
      }
      let splitOpen = s.splitOpen;
      let finalTabs = tabs;
      const sideCount = tabs.filter((t) => t.pane === "side").length;
      const mainCount = tabs.filter((t) => t.pane === "main").length;
      // Closing the last side tab collapses the split view.
      if (splitOpen && sideCount === 0) splitOpen = false;
      // If main became empty while side still has tabs, move them back to main.
      if (mainCount === 0 && sideCount > 0) {
        finalTabs = tabs.map((t) => (t.pane === "main" ? t : { ...t, pane: "main" as const }));
        paneActive.main = paneActive.main ?? paneActive.side;
        paneActive.side = null;
        splitOpen = false;
      }
      let activePane = s.activePane;
      if (activePane === "side" && !splitOpen) activePane = "main";
      const layout = normalizePanes({ tabs: finalTabs, paneActive, splitOpen, activePane });
      scrollTops.delete(id);
      applyLayout(layout);
      get().persist();
    },

    requestCloseTab(id) {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab) return;
      if (tab.dirty) set({ pendingCloseTabId: id, pendingCloseQueue: [] });
      else get().closeTab(id);
    },

    requestCloseTabs(ids) {
      const seen = new Set<string>();
      const dirty: string[] = [];
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const tab = get().tabs.find((t) => t.id === id);
        if (!tab) continue;
        if (tab.dirty) dirty.push(id);
        else get().closeTab(id);
      }
      if (dirty.length > 0) {
        set({ pendingCloseTabId: dirty[0], pendingCloseQueue: dirty.slice(1) });
      }
    },

    confirmCloseTab() {
      const id = get().pendingCloseTabId;
      if (id) get().closeTab(id);
      let queue = get().pendingCloseQueue;
      let nextId: string | null = null;
      while (queue.length > 0 && !nextId) {
        const [candidate, ...rest] = queue;
        queue = rest;
        const tab = get().tabs.find((t) => t.id === candidate);
        if (!tab) continue;
        if (tab.dirty) nextId = candidate;
        else get().closeTab(candidate);
      }
      set({ pendingCloseTabId: nextId, pendingCloseQueue: queue });
    },

    cancelCloseTab() {
      set({ pendingCloseTabId: null, pendingCloseQueue: [] });
    },

    togglePinTab(id) {
      const s = get();
      const tab = s.tabs.find((t) => t.id === id);
      if (!tab) return;
      const tabs = s.tabs.map((t) =>
        t.id === id ? { ...t, pinned: !t.pinned, preview: false } : t,
      );
      const layout = normalizePanes({
        tabs,
        paneActive: s.paneActive,
        splitOpen: s.splitOpen,
        activePane: s.activePane,
      });
      applyLayout(layout);
      get().persist();
    },

    async revealInExplorerView(path) {
      const root = rootForPath(get().roots, path);
      if (!root) {
        notify.error("无法在资源管理器视图中显示", {
          description: "文件不在当前工作区中",
          key: "reveal-view",
        });
        return;
      }
      if (normProjectPath(get().activeRootPath ?? "") !== normProjectPath(root.path)) {
        activateRoot(root.path, { persist: true });
      }
      if (!get().sidebarVisible) set({ sidebarVisible: true });
      useGit.getState().setSidebarMode("explorer");

      const cleanRoot = root.path.replace(/[\\/]+$/, "");
      const tail = path.slice(cleanRoot.length).replace(/^[\\/]+/, "");
      const sep = path.includes("\\") ? "\\" : "/";
      const parts = tail.split(/[\\/]/).filter(Boolean);
      const dirs: string[] = [root.path];
      let cur = cleanRoot;
      for (let i = 0; i < parts.length - 1; i += 1) {
        cur += sep + parts[i];
        dirs.push(cur);
      }
      set((s) => {
        const expanded = { ...s.expanded };
        for (const dir of dirs) expanded[dir] = true;
        return { expanded };
      });
      for (const dir of dirs) {
        if (get().children[dir] === undefined) await get().loadDir(dir);
      }
      set((s) => ({
        revealRequest: { path, seq: (s.revealRequest?.seq ?? 0) + 1 },
      }));
    },

    saveActive: async () => {
      const { tabs, activeTabId, settings } = get();
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || tab.missing) return;
      if (tab.preview) get().promotePreviewTab(tab.id);
      if (!tab.dirty && !(settings.trimTrailingWhitespace && hasTrailingWhitespace(tab.content))) {
        return;
      }
      await get().saveTab(tab.id, false);
    },

    saveTab: async (id, silent = false, deferErrorToast = false) => {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab || tab.missing) return { ok: true };
      clearAutoSaveTimer(id);
      // Large buffers defer full-text store sync while typing, so pull the
      // latest text from the editor state rather than trusting tab.content.
      const liveBeforeSave = tab.deferredContent ? editorStates.get(id)?.doc.toString() : undefined;
      const original = liveBeforeSave ?? tab.content;
      let content = original;
      if (get().settings.trimTrailingWhitespace) {
        content = trimTrailingWhitespaceInState(id) ?? trimTrailingWhitespaceText(original);
      }
      const snapshot = content;
      const encoding = tab.encoding || "utf-8";
      const eol = tab.eol || "\n";
      try {
        let remoteMtime: number | null | undefined;
        if (tab.remote) {
          const { useRemote } = await import("./remote");
          const result = await useRemote.getState().writeRemoteFile(
            tab.remote.hostId,
            tab.remote.remotePath,
            snapshot,
            eol,
            tab.remote.mtime,
          );
          remoteMtime = result.mtime;
        } else {
          await writeFileAtomic(tab.path, snapshot, encoding, eol);
        }
        set((s) => ({
          tabs: s.tabs.map((t) => {
            if (t.id !== id) return t;
            // Keep edits typed while the write was in flight.
            let nextContent: string;
            if (t.deferredContent) {
              const liveNow = editorStates.get(id)?.doc.toString();
              nextContent =
                liveNow !== undefined
                  ? liveNow === original || liveNow === snapshot
                    ? snapshot
                    : liveNow
                  : t.content === original
                    ? snapshot
                    : t.content;
            } else {
              nextContent = t.content === original ? snapshot : t.content;
            }
            return {
              ...t,
              content: nextContent,
              savedContent: snapshot,
              dirty: nextContent !== snapshot,
              deferredContent: false,
              diskChanged: false,
              missing: false,
              preview: false,
              ...(t.remote && remoteMtime !== undefined
                ? { remote: { ...t.remote, mtime: remoteMtime } }
                : {}),
            };
          }),
        }));
        const sp = get().settingsPath;
        if (!tab.remote && sp && normPath(tab.path) === normPath(sp)) {
          await get().applySettingsFromFile(snapshot);
        } else if (!silent) {
          get().setStatus({
            kind: "info",
            text: tab.remote ? `已写回远端 ${tab.name}` : `已保存 ${tab.name}`,
          });
        }
        get().persist();
        if (!tab.remote && get().settings.modules.git) {
          void useGit.getState().refreshForPath(tab.path);
        }
        return { ok: true };
      } catch (err) {
        const errCode = (err as { code?: string } | null)?.code;
        if (tab.remote && errCode === "REMOTE.SFTP.EXTERNAL_CHANGED") {
          let currentMtime: number | null = null;
          const rawDetail = (err as { detail?: string | null }).detail;
          try {
            const parsed = rawDetail ? (JSON.parse(rawDetail) as { mtime?: number }) : null;
            if (typeof parsed?.mtime === "number") currentMtime = parsed.mtime;
          } catch {
            // keep previous timestamp
          }
          set((s) => ({
            tabs: s.tabs.map((t) =>
              t.id === id && t.remote
                ? {
                    ...t,
                    diskChanged: true,
                    remote: { ...t.remote, mtime: currentMtime ?? t.remote.mtime },
                  }
                : t,
            ),
          }));
          notify.warning("远程文件已在外部被修改", {
            description: "已更新远程时间戳；请检查当前内容后再次保存以覆盖",
            key: `save-tab-${tab.id}`,
          });
          return { ok: false, error: "远程文件已在外部被修改" };
        }
        const description = formatError(err);
        if (!deferErrorToast) {
          notify.error(`保存 ${tab.name} 失败`, {
            description,
            detail: tab.remote
              ? `${tab.remote.hostName}:${tab.remote.remotePath}`
              : tab.path,
            key: `save-tab-${tab.id}`,
          });
        }
        return { ok: false, error: description };
      }
    },

    setCursorPos(line, col) {
      const cur = get().cursor;
      if (cur.line === line && cur.col === col) return;
      set({ cursor: { line, col } });
    },

    // -----------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------

    updateSettings: async (patch) => {
      const prev = get().settings;
      const merged = {
        ...prev,
        ...patch,
        modules: patch.modules ? { ...prev.modules, ...patch.modules } : prev.modules,
      };
      const settings = parseSettings(merged);
      set({ settings });
      if (settingsWriteTimer) window.clearTimeout(settingsWriteTimer);
      settingsWriteTimer = window.setTimeout(() => {
        settingsWriteTimer = undefined;
        void get().writeSettingsFile();
      }, 250);
      if (prev.showHidden !== settings.showHidden || prev.showIgnored !== settings.showIgnored) {
        await refreshExplorerDirs();
      }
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

    // -----------------------------------------------------------------------
    // External filesystem changes (from the Rust watcher)
    // -----------------------------------------------------------------------

    handleFsChanges: async (rawChanges) => {
      // `.git` metadata changes constantly during Git operations; ignore them so
      // indexing/staging does not trigger a watch → git status feedback loop.
      const changes = rawChanges.filter(
        (change) => !change.path.split(/[\\/]/).some((segment) => segment === ".git"),
      );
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
      scheduleGitRefresh();
    },

    syncTabFromDisk: async (tabId, diskPath) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab) return;
      try {
        const file = await readFile(diskPath);
        const content = file.content;
        const current = get().tabs.find((t) => t.id === tabId);
        if (!current || normPath(current.path) !== normPath(diskPath)) return;
        if (content === current.savedContent) {
          if (
            current.diskChanged ||
            current.missing ||
            current.encoding !== file.encoding ||
            current.eol !== file.eol
          ) {
            set((s) => ({
              tabs: s.tabs.map((t) =>
                t.id === tabId
                  ? {
                      ...t,
                      diskChanged: false,
                      missing: false,
                      encoding: file.encoding,
                      eol: file.eol,
                    }
                  : t,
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
                  encoding: file.encoding,
                  eol: file.eol,
                }
              : t,
          ),
          reloadToken: s.reloadToken + 1,
        }));
        get().setStatus({ kind: "info", text: `已从磁盘重新加载 ${current.name}` });
        // An externally edited settings.json is applied immediately as well.
        const sp = get().settingsPath;
        if (sp && normPath(current.path) === normPath(sp)) {
          await get().applySettingsFromFile(content);
        }
      } catch {
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id === tabId ? { ...t, missing: true, diskChanged: false } : t,
          ),
        }));
      }
    },

    // -----------------------------------------------------------------------
    // File operations (tree context menu / dialogs)
    // -----------------------------------------------------------------------

    createFileIn: async (parent, name) => {
      try {
        const newPath = await createFile(parent, name);
        set((s) => ({ expanded: { ...s.expanded, [parent]: true } }));
        await get().refreshDir(parent, true);
        await get().syncWatchers();
        await get().openFile(newPath);
        get().persist();
        scheduleGitRefresh(60);
      } catch (err) {
        const description = formatError(err);
        notify.error("新建文件失败", {
          description,
          detail: parent,
          key: `create-file-${parent}`,
        });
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
        scheduleGitRefresh(60);
      } catch (err) {
        const description = formatError(err);
        notify.error("新建文件夹失败", {
          description,
          detail: parent,
          key: `create-dir-${parent}`,
        });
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
        scheduleGitRefresh(60);
      } catch (err) {
        const description = formatError(err);
        notify.error("重命名失败", {
          description,
          detail: path,
          key: `rename-${path}`,
        });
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
        scheduleGitRefresh(60);
      } catch (err) {
        const description = formatError(err);
        notify.error("删除失败", {
          description,
          detail: path,
          key: `delete-${path}`,
        });
        throw err;
      }
    },
  };
});
