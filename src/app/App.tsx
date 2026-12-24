import { useEffect } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { CommandPalette } from "../components/CommandPalette";
import { ConflictBanner } from "../components/ConflictBanner";
import { Editor } from "../components/editor/Editor";
import { TabBar } from "../components/editor/TabBar";
import { Sidebar } from "../components/explorer/Sidebar";
import { BranchPanel } from "../components/git/BranchPanel";
import { CommitDetail } from "../components/git/CommitDetail";
import { DiffView } from "../components/git/DiffView";
import { GitSidebar } from "../components/git/GitSidebar";
import { ReviewView } from "../components/git/ReviewView";
import { GotoLine } from "../components/GotoLine";
import { PendingCloseDialog } from "../components/PendingCloseDialog";
import { PerfPanel } from "../components/PerfPanel";
import { QuickOpen } from "../components/QuickOpen";
import { SearchPanel } from "../components/SearchPanel";
import { SettingsPanel } from "../components/SettingsPanel";
import { ShortcutsPanel } from "../components/ShortcutsPanel";
import { StatusBar } from "../components/StatusBar";
import { TitleBar, WindowResizeHandles } from "../components/TitleBar";
import type { PaneId } from "../lib/editorStates";
import { perfMark } from "../lib/perf";
import { applyDocumentTheme, useResolvedDark } from "../lib/theme";
import { repoForPath, useGit } from "../stores/git";
import { useSearch, type ContentSearchPayload } from "../stores/search";
import { useWorkspace, type FsChange } from "../stores/workspace";

interface FsChangePayload {
  changes: FsChange[];
}

function EditorPane({ paneId }: { paneId: PaneId }) {
  const paneTabId = useWorkspace((s) => s.paneActive[paneId]);
  const paneHasTabs = useWorkspace((s) => s.tabs.some((t) => t.pane === paneId));
  const anyTabs = useWorkspace((s) => s.tabs.length > 0);
  const splitOpen = useWorkspace((s) => s.splitOpen);
  const hasRoots = useWorkspace((s) => s.roots.length > 0);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);

  const showSplitHint = splitOpen && anyTabs && (!paneTabId || (paneId === "side" && !paneHasTabs));
  const showWelcome = paneId === "main" && !anyTabs;

  return (
    <section
      className="flex min-w-0 flex-1 flex-col"
      onMouseDownCapture={() => {
        const store = useWorkspace.getState();
        if (store.activePane !== paneId) store.setActivePane(paneId);
      }}
    >
      <TabBar paneId={paneId} />
      <ConflictBanner paneId={paneId} />
      <div className="relative min-h-0 flex-1">
        <Editor paneId={paneId} />
        {showSplitHint && !showWelcome && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bg px-6 text-center">
            <p className="text-[13px] text-muted">拆分视图</p>
            <p className="max-w-xs text-[12px] leading-relaxed text-muted/80">
              从文件树、Ctrl+P 或拖动标签页在此栏打开文件；Ctrl+\ 或标签栏右侧按钮关闭分栏。
            </p>
          </div>
        )}
        {showWelcome && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
            <p className="text-base font-medium text-ink">Pantala</p>
            <p className="max-w-sm text-[13px] leading-relaxed text-muted">
              {hasRoots
                ? "从左侧文件树选择一个文件开始编辑，Ctrl+P 快速打开，Ctrl+Shift+P 打开命令面板。"
                : "添加一个或多个文件夹开始编辑。Ctrl+S 保存，Ctrl+P 快速打开，Ctrl+Shift+P 命令面板。"}
            </p>
            {!hasRoots && (
              <button
                type="button"
                onClick={() => void addRootDialog()}
                className="rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-[#1a1405] hover:bg-accent-2"
              >
                添加文件夹
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default function App() {
  const quickOpenOpen = useWorkspace((s) => s.quickOpenOpen);
  const commandPaletteOpen = useWorkspace((s) => s.commandPaletteOpen);
  const settingsOpen = useWorkspace((s) => s.settingsOpen);
  const gotoOpen = useWorkspace((s) => s.gotoOpen);
  const shortcutsOpen = useWorkspace((s) => s.shortcutsOpen);
  const perfOpen = useWorkspace((s) => s.perfOpen);
  const sidebarVisible = useWorkspace((s) => s.sidebarVisible);
  const splitOpen = useWorkspace((s) => s.splitOpen);
  const sidebarMode = useGit((s) => s.sidebarMode);
  const activeTabPath = useWorkspace(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.path ?? null,
  );
  const repoKeys = useGit((s) => Object.keys(s.repos).join("\n"));
  const theme = useWorkspace((s) => s.settings.theme);
  const dark = useResolvedDark(theme);
  const title = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? `${tab.dirty ? "● " : ""}${tab.name} — Pantala` : "Pantala";
  });

  // Restore settings + last session once on startup.
  useEffect(() => {
    perfMark("ui-mounted");
    const raf = requestAnimationFrame(() => perfMark("first-frame"));
    void useWorkspace.getState().init();
    return () => cancelAnimationFrame(raf);
  }, []);

  // Apply the resolved theme to the document chrome.
  useEffect(() => {
    applyDocumentTheme(dark);
  }, [dark]);

  // Keep the active repository in sync with the focused file, where possible.
  useEffect(() => {
    if (!activeTabPath) return;
    const repo = repoForPath(useGit.getState().repos, activeTabPath);
    if (repo && useGit.getState().activeRepo !== repo) useGit.getState().setActiveRepo(repo);
  }, [activeTabPath, repoKeys]);

  // Surface git notices in the bottom status bar as well.
  useEffect(() => {
    return useGit.subscribe((state, prev) => {
      if (state.notice && state.notice !== prev.notice) {
        useWorkspace.getState().setStatus(state.notice);
      }
    });
  }, []);

  // Subscribe to filesystem watcher events from Rust.
  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | null = null;
    const setup = async () => {
      const un = await listen<FsChangePayload>("fs://change", (event) => {
        void useWorkspace.getState().handleFsChanges(event.payload.changes);
      });
      if (disposed) un();
      else unlisten = un;
    };
    void setup().catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Subscribe to streaming content search events from Rust.
  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | null = null;
    const setup = async () => {
      const un = await listen<ContentSearchPayload>("search://content", (event) => {
        useSearch.getState().handleEvent(event.payload);
      });
      if (disposed) un();
      else unlisten = un;
    };
    void setup().catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Global shortcuts.
  useEffect(() => {
    const cycleTab = (dir: 1 | -1) => {
      const store = useWorkspace.getState();
      const paneTabs = store.tabs.filter((t) => t.pane === store.activePane);
      if (paneTabs.length === 0) return;
      const idx = paneTabs.findIndex((t) => t.id === store.activeTabId);
      const next = paneTabs[(idx + dir + paneTabs.length) % paneTabs.length];
      store.setActiveTab(next.id);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const store = useWorkspace.getState();
      if (e.key === "F1") {
        e.preventDefault();
        store.setShortcutsOpen(!store.shortcutsOpen);
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        store.setPerfOpen(!store.perfOpen);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey) {
        if (key === "p") {
          e.preventDefault();
          store.setCommandPaletteOpen(!store.commandPaletteOpen);
        } else if (key === "f") {
          e.preventDefault();
          store.setCommandPaletteOpen(false);
          store.setQuickOpenOpen(false);
          if (!store.sidebarVisible) store.toggleSidebar();
          useGit.getState().setSidebarMode("search");
          useSearch.getState().requestFocus();
        } else if (key === "e") {
          e.preventDefault();
          if (!store.sidebarVisible) store.toggleSidebar();
          useGit.getState().setSidebarMode("explorer");
        } else if (key === "g") {
          e.preventDefault();
          if (!store.sidebarVisible) store.toggleSidebar();
          useGit.getState().setSidebarMode("git");
          useGit.getState().setGitView("changes");
        } else if (key === "s") {
          e.preventDefault();
          void store.saveAll();
        } else if (key === "tab") {
          e.preventDefault();
          cycleTab(-1);
        } else if (e.code === "Comma" || key === "," || key === "<") {
          e.preventDefault();
          if (store.settingsPath) void store.openFile(store.settingsPath);
        }
        return;
      }
      switch (key) {
        case "s":
          e.preventDefault();
          void store.saveActive();
          break;
        case "p": {
          e.preventDefault();
          if (store.roots.length === 0) return;
          if (store.commandPaletteOpen) store.setCommandPaletteOpen(false);
          store.setQuickOpenOpen(!store.quickOpenOpen);
          break;
        }
        case "f":
          e.preventDefault();
          if (!store.activeTabId) return;
          store.setCommandPaletteOpen(false);
          store.setQuickOpenOpen(false);
          store.openFind(store.activePane, false);
          break;
        case "h":
          e.preventDefault();
          if (!store.activeTabId) return;
          store.setCommandPaletteOpen(false);
          store.setQuickOpenOpen(false);
          store.openFind(store.activePane, true);
          break;
        case "g":
          e.preventDefault();
          if (store.activeTabId) store.setGotoOpen(true);
          break;
        case "b":
          e.preventDefault();
          store.toggleSidebar();
          break;
        case "w":
          e.preventDefault();
          if (store.activeTabId) store.requestCloseTab(store.activeTabId);
          break;
        case "tab":
          e.preventDefault();
          cycleTab(1);
          break;
        case "`":
          e.preventDefault();
          void store.openTerminalHere();
          break;
        case ",":
          e.preventDefault();
          store.setSettingsOpen(true);
          break;
        case "\\":
          e.preventDefault();
          store.toggleSplit();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Reflect the active file (and its dirty state) in the window title.
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-[13px] text-ink select-none">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        {sidebarVisible &&
          (sidebarMode === "git" ? (
            <GitSidebar />
          ) : sidebarMode === "search" ? (
            <SearchPanel />
          ) : (
            <Sidebar />
          ))}
        <main className="relative flex min-w-0 flex-1">
          <EditorPane paneId="main" />
          {splitOpen && (
            <>
              <div className="w-px shrink-0 bg-line" />
              <EditorPane paneId="side" />
            </>
          )}
          <DiffView />
          <ReviewView />
        </main>
      </div>
      <StatusBar />
      {quickOpenOpen && <QuickOpen />}
      {commandPaletteOpen && <CommandPalette />}
      {settingsOpen && <SettingsPanel />}
      {gotoOpen && <GotoLine />}
      <PendingCloseDialog />
      <BranchPanel />
      <CommitDetail />
      {shortcutsOpen && <ShortcutsPanel onClose={() => useWorkspace.getState().setShortcutsOpen(false)} />}
      {perfOpen && <PerfPanel onClose={() => useWorkspace.getState().setPerfOpen(false)} />}
      <WindowResizeHandles />
    </div>
  );
}
