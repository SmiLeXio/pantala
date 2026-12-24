import { useEffect } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { Editor } from "../components/editor/Editor";
import { TabBar } from "../components/editor/TabBar";
import { Sidebar } from "../components/explorer/Sidebar";
import { QuickOpen } from "../components/QuickOpen";
import { StatusBar } from "../components/StatusBar";
import { useWorkspace, type FsChange } from "../stores/workspace";

interface FsChangePayload {
  changes: FsChange[];
}

export default function App() {
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const hasRoots = useWorkspace((s) => s.roots.length > 0);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);
  const quickOpenOpen = useWorkspace((s) => s.quickOpenOpen);
  const title = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? `${tab.dirty ? "● " : ""}${tab.name} — Pantala` : "Pantala";
  });

  // Restore last session once on startup.
  useEffect(() => {
    void useWorkspace.getState().restoreSession();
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

  // Global shortcuts: Ctrl/Cmd+S to save, Ctrl/Cmd+P for quick open.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        void useWorkspace.getState().saveActive();
      } else if (key === "p") {
        e.preventDefault();
        const store = useWorkspace.getState();
        if (store.roots.length === 0) return;
        store.setQuickOpenOpen(!store.quickOpenOpen);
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
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col">
          <TabBar />
          <div className="relative min-h-0 flex-1">
            <Editor />
            {!activeTabId && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
                <p className="text-base font-medium text-ink">Pantala</p>
                <p className="max-w-sm text-[13px] leading-relaxed text-muted">
                  {hasRoots
                    ? "从左侧文件树选择一个文件开始编辑，Ctrl+P 快速打开。"
                    : "添加一个或多个文件夹开始编辑。Ctrl+S 保存，Ctrl+P 快速打开。"}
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
        </main>
      </div>
      <StatusBar />
      {quickOpenOpen && <QuickOpen />}
    </div>
  );
}
