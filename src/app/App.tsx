import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Toaster } from "sonner";

import { ActivityRail } from "../components/ActivityRail";
import { ConflictBanner } from "../components/ConflictBanner";
import { Editor } from "../components/editor/Editor";
import { TabBar } from "../components/editor/TabBar";
import { Sidebar } from "../components/explorer/Sidebar";
import { PendingCloseDialog } from "../components/PendingCloseDialog";
import { SearchPanel } from "../components/SearchPanel";
import { StatusBar } from "../components/StatusBar";
import { TitleBar, WindowResizeHandles } from "../components/TitleBar";
import { handleGlobalKeyDown } from "../lib/keybindings";
import type { PaneId } from "../lib/editorStates";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  loadSidebarWidth,
  maxSidebarWidth,
  saveSidebarWidth,
} from "../lib/layout";
import { perfMark } from "../lib/perf";
import { applyDocumentTheme, useResolvedDark } from "../lib/theme";
import { useSearch, type ContentSearchPayload } from "../stores/search";
import { initTerminalEvents, useTerminals } from "../stores/terminal";
import { initGitEvents, useGit } from "../stores/git";
import { useWorkspace, type FsChange } from "../stores/workspace";

// Database UI lives in its own chunks, loaded only when the user opens the database panel.
const DbSidebar = lazy(() => import("../components/db/DbSidebar"));
const DbWorkspace = lazy(() => import("../components/db/DbWorkspace"));
// Terminal (xterm) and one-shot dialogs stay out of the startup bundle so idle
// memory and startup parse time stay low until the feature is actually opened.
const TerminalDock = lazy(() =>
  import("../components/terminal/TerminalDock").then((m) => ({ default: m.TerminalDock })),
);
const CommandPalette = lazy(() =>
  import("../components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const QuickOpen = lazy(() =>
  import("../components/QuickOpen").then((m) => ({ default: m.QuickOpen })),
);
const GotoLine = lazy(() =>
  import("../components/GotoLine").then((m) => ({ default: m.GotoLine })),
);
const SettingsPanel = lazy(() =>
  import("../components/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
const PerfPanel = lazy(() =>
  import("../components/PerfPanel").then((m) => ({ default: m.PerfPanel })),
);
// First-run wizard and optional remote panel stay out of the startup bundle.
const Onboarding = lazy(() => import("../components/Onboarding"));
const RemotePanel = lazy(() => import("../components/RemotePanel"));
const RemoteOverlays = lazy(() => import("../components/remote/RemoteOverlays"));
// Git panels are lazy too, so turning the Git module off keeps their code unloaded.
const GitSidebar = lazy(() =>
  import("../components/git/GitSidebar").then((m) => ({ default: m.GitSidebar })),
);
const BranchPanel = lazy(() =>
  import("../components/git/BranchPanel").then((m) => ({ default: m.BranchPanel })),
);
const DiffView = lazy(() =>
  import("../components/git/DiffView").then((m) => ({ default: m.DiffView })),
);
const ReviewView = lazy(() =>
  import("../components/git/ReviewView").then((m) => ({ default: m.ReviewView })),
);

interface FsChangePayload {
  changes: FsChange[];
}

function SidebarResizer({
  width,
  viewportWidth,
  onLive,
  onCommit,
}: {
  width: number;
  viewportWidth: number;
  onLive: (width: number | null) => void;
  onCommit: (width: number) => void;
}) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const latestRef = useRef(width);
  latestRef.current = width;
  const maxWidth = maxSidebarWidth(viewportWidth);

  const finish = (commit: boolean) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.classList.remove("col-resizing");
    if (commit) onCommit(clampSidebarWidth(latestRef.current));
    else onLive(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startWidth: width };
    latestRef.current = width;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is best-effort; window-less drag still works while over the divider.
    }
    document.body.classList.add("col-resizing");
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampSidebarWidth(drag.startWidth + e.clientX - drag.startX, viewportWidth);
    latestRef.current = next;
    onLive(next);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    latestRef.current = clampSidebarWidth(
      drag.startWidth + e.clientX - drag.startX,
      viewportWidth,
    );
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Capture was not acquired.
    }
    finish(true);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width - (e.shiftKey ? 48 : 16);
    else if (e.key === "ArrowRight") next = width + (e.shiftKey ? 48 : 16);
    else if (e.key === "Home") next = SIDEBAR_MIN_WIDTH;
    else if (e.key === "End") next = maxWidth;
    else if (e.key === "Enter") next = SIDEBAR_DEFAULT_WIDTH;
    if (next === null) return;
    e.preventDefault();
    onCommit(clampSidebarWidth(next, viewportWidth));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧边栏宽度"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      title="拖动调整宽度，双击重置"
      tabIndex={0}
      data-testid="sidebar-resizer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => finish(false)}
      onLostPointerCapture={() => finish(true)}
      onDoubleClick={() => onCommit(clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH, viewportWidth))}
      onKeyDown={onKeyDown}
      className="relative flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center outline-none"
    />
  );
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
      className="flex min-h-0 min-w-0 flex-1 flex-col"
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
                : "打开一个或多个项目开始编辑。Ctrl+S 保存，Ctrl+P 快速打开，Ctrl+Shift+P 命令面板。"}
            </p>
            {!hasRoots && (
              <button
                type="button"
                onClick={() => void addRootDialog()}
                className="rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-[#1a1405] hover:bg-accent-2"
              >
                打开项目
              </button>
            )}
            {hasRoots && (
              <p className="text-[11px] text-muted/80">在顶部栏切换项目标签页</p>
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
  const perfOpen = useWorkspace((s) => s.perfOpen);
  const sidebarVisible = useWorkspace((s) => s.sidebarVisible);
  const dbWorkspaceOpen = useWorkspace((s) => s.dbWorkspaceOpen);
  const splitOpen = useWorkspace((s) => s.splitOpen);
  const sidebarMode = useGit((s) => s.sidebarMode);
  const settingsLoaded = useWorkspace((s) => s.settingsLoaded);
  const onboarded = useWorkspace((s) => s.settings.onboarded);
  const modules = useWorkspace((s) => s.settings.modules);
  const theme = useWorkspace((s) => s.settings.theme);
  const dark = useResolvedDark(theme);
  const title = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? `${tab.dirty ? "● " : ""}${tab.name} — Pantala` : "Pantala";
  });
  const hasTerminalTabs = useTerminals((s) => s.tabs.length > 0);
  const gitOutputOpen = useGit((s) => s.outputOpen);
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const shownSidebarWidth = dragWidth ?? clampSidebarWidth(sidebarWidth, viewportWidth);
  const commitSidebarWidth = (next: number) => {
    const clamped = clampSidebarWidth(next);
    setSidebarWidth(clamped);
    saveSidebarWidth(clamped);
    setDragWidth(null);
  };

  // Restore settings + last session once on startup.
  useEffect(() => {
    perfMark("ui-mounted");
    const raf = requestAnimationFrame(() => perfMark("first-frame"));
    void useWorkspace.getState().init();
    return () => cancelAnimationFrame(raf);
  }, []);

  // Event bridges are initialized only for enabled modules, and lazily when a
  // module is turned back on later.
  useEffect(() => {
    if (!settingsLoaded || !onboarded || !modules.terminal) return;
    void initTerminalEvents();
  }, [settingsLoaded, onboarded, modules.terminal]);

  useEffect(() => {
    if (!settingsLoaded || !onboarded || !modules.git) return;
    void initGitEvents();
  }, [settingsLoaded, onboarded, modules.git]);

  // Remote module: dynamically imported only while the module is enabled.
  useEffect(() => {
    if (!settingsLoaded || !onboarded || !modules.remote) return;
    let disposed = false;
    void import("../stores/remote").then(({ initRemoteModule }) => {
      if (disposed) return;
      void initRemoteModule();
    });
    return () => {
      disposed = true;
    };
  }, [settingsLoaded, onboarded, modules.remote]);

  // Clean up module resources when a module is turned off (settings, wizard or
  // external settings.json edit). Disabled modules load no code: the database
  // store is imported dynamically only on the true -> false transition.
  const prevModulesRef = useRef({
    git: modules.git,
    terminal: modules.terminal,
    database: modules.database,
    remote: modules.remote,
  });
  useEffect(() => {
    const prev = prevModulesRef.current;
    prevModulesRef.current = {
      git: modules.git,
      terminal: modules.terminal,
      database: modules.database,
      remote: modules.remote,
    };
    if (!settingsLoaded) return;
    const offGit = prev.git && !modules.git;
    const offTerminal = prev.terminal && !modules.terminal;
    const offDatabase = prev.database && !modules.database;
    const offRemote = prev.remote && !modules.remote;
    if (offTerminal) {
      useTerminals.getState().closeAll();
      useGit.getState().closeOutput();
    }
    if (offGit) {
      useGit.getState().shutdown();
    }
    if (offRemote) {
      void import("../stores/remote")
        .then(({ shutdownRemote }) => {
          // Re-enabled before the chunk finished loading: keep the new session.
          if (useWorkspace.getState().settings.modules.remote) return;
          return shutdownRemote();
        })
        .catch(() => {});
    }
    if (offDatabase) {
      useWorkspace.getState().setDbWorkspaceOpen(false);
      useWorkspace.getState().setDbStatus(null);
      void import("../stores/db")
        .then(({ useDbStore }) => {
          // Re-enabled before the chunk finished loading: keep the new session.
          if (!useWorkspace.getState().settings.modules.database) {
            return useDbStore.getState().shutdown();
          }
        })
        .catch(() => {});
    }
    if (offGit || offDatabase || offRemote) {
      const git = useGit.getState();
      if (
        (git.sidebarMode === "git" && !modules.git) ||
        (git.sidebarMode === "db" && !modules.database) ||
        (git.sidebarMode === "remote" && !modules.remote)
      ) {
        git.setSidebarMode("explorer");
      }
    }
    if (!prev.git && modules.git && onboarded) {
      void useWorkspace.getState().discoverGit();
    }
  }, [settingsLoaded, onboarded, modules.git, modules.terminal, modules.database, modules.remote]);

  // Apply the resolved theme to the document chrome.
  useEffect(() => {
    applyDocumentTheme(dark);
  }, [dark]);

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

  // Global shortcuts are resolved from the keybinding registry (settings.keybindings).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handleGlobalKeyDown(e);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Reflect the active file (and its dirty state) in the window title.
  useEffect(() => {
    document.title = title;
  }, [title]);

  if (!settingsLoaded) {
    return (
      <div
        className="h-screen w-screen overflow-hidden border border-frame bg-bg"
        data-testid="app-loading"
      />
    );
  }

  if (!onboarded) {
    return (
      <Suspense
        fallback={
          <div
            className="h-screen w-screen overflow-hidden border border-frame bg-bg"
            data-testid="onboarding-loading"
          />
        }
      >
        <Onboarding />
      </Suspense>
    );
  }

  const showDbWorkspace = modules.database && dbWorkspaceOpen;
  const effectiveSidebarMode =
    (sidebarMode === "git" && !modules.git) ||
    (sidebarMode === "db" && !modules.database) ||
    (sidebarMode === "remote" && !modules.remote)
      ? "explorer"
      : sidebarMode;

  return (
    <div className="flex h-screen flex-col overflow-hidden border border-frame bg-bg text-[13px] text-ink select-none">
      <div className="flex min-h-0 flex-1">
        <ActivityRail />
        <div className="flex min-w-0 flex-1 flex-col">
          <TitleBar />
          <div className="flex min-h-0 flex-1 pr-1.5 pb-1.5">
            {sidebarVisible && (
              <>
                <div
                  className="flex min-w-0 shrink-0 flex-col overflow-hidden rounded-[10px] border border-line bg-panel"
                  style={{ width: shownSidebarWidth }}
                  data-testid="sidebar-card"
                >
                  {effectiveSidebarMode === "git" ? (
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-[12px] text-muted">
                          正在加载源代码管理…
                        </div>
                      }
                    >
                      <GitSidebar />
                    </Suspense>
                  ) : effectiveSidebarMode === "search" ? (
                    <SearchPanel />
                  ) : effectiveSidebarMode === "db" ? (
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-[12px] text-muted">
                          正在加载数据库…
                        </div>
                      }
                    >
                      <DbSidebar />
                    </Suspense>
                  ) : effectiveSidebarMode === "remote" ? (
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-[12px] text-muted">
                          正在加载远程面板…
                        </div>
                      }
                    >
                      <RemotePanel />
                    </Suspense>
                  ) : (
                    <Sidebar />
                  )}
                </div>
                <SidebarResizer
                  width={shownSidebarWidth}
                  viewportWidth={viewportWidth}
                  onLive={setDragWidth}
                  onCommit={commitSidebarWidth}
                />
              </>
            )}
            <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-line bg-panel">
              <div
                className={
                  showDbWorkspace
                    ? "hidden"
                    : "relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
                }
              >
                <EditorPane paneId="main" />
                {splitOpen && (
                  <>
                    <div className="w-px shrink-0 bg-line" />
                    <EditorPane paneId="side" />
                  </>
                )}
              </div>
              {showDbWorkspace && (
                <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                  <Suspense
                    fallback={
                      <div className="flex flex-1 items-center justify-center text-[12px] text-muted">
                        正在加载数据库工作区…
                      </div>
                    }
                  >
                    <DbWorkspace />
                  </Suspense>
                </div>
              )}
              {modules.terminal && (hasTerminalTabs || gitOutputOpen) && (
                <Suspense fallback={null}>
                  <TerminalDock />
                </Suspense>
              )}
              {modules.git && (
                <Suspense fallback={null}>
                  <DiffView />
                  <ReviewView />
                </Suspense>
              )}
            </main>
          </div>
        </div>
      </div>
      <StatusBar />
      <Toaster
        position="bottom-right"
        theme={dark ? "dark" : "light"}
        richColors
        closeButton
        duration={4000}
        visibleToasts={4}
        expand={false}
        offset={{ bottom: 36, right: 16 }}
        mobileOffset={{ bottom: 36, right: 12, left: 12 }}
        hotkey={[]}
        containerAriaLabel="通知"
        className="pantala-toaster"
        toastOptions={{ className: "pantala-toast" }}
      />
      <Suspense fallback={null}>
        {quickOpenOpen && <QuickOpen />}
        {commandPaletteOpen && <CommandPalette />}
        {settingsOpen && <SettingsPanel />}
        {gotoOpen && <GotoLine />}
        {perfOpen && <PerfPanel onClose={() => useWorkspace.getState().setPerfOpen(false)} />}
      </Suspense>
      <PendingCloseDialog />
      {modules.git && (
        <Suspense fallback={null}>
          <BranchPanel />
        </Suspense>
      )}
      {modules.remote && (
        <Suspense fallback={null}>
          <RemoteOverlays />
        </Suspense>
      )}
      <WindowResizeHandles />
    </div>
  );
}
