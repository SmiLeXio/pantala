import { useEffect } from "react";

import { Editor } from "../components/editor/Editor";
import { TabBar } from "../components/editor/TabBar";
import { Sidebar } from "../components/explorer/Sidebar";
import { StatusBar } from "../components/StatusBar";
import { useWorkspace } from "../stores/workspace";

export default function App() {
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const root = useWorkspace((s) => s.root);
  const openFolderDialog = useWorkspace((s) => s.openFolderDialog);
  const title = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? `${tab.dirty ? "● " : ""}${tab.name} — Pantala` : "Pantala";
  });

  // Restore last session once on startup.
  useEffect(() => {
    void useWorkspace.getState().restoreSession();
  }, []);

  // Global Ctrl/Cmd+S, so saving works even when focus isn't in the editor.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void useWorkspace.getState().saveActive();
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
                  {root
                    ? "从左侧文件树选择一个文件开始编辑。Ctrl+S 保存。"
                    : "打开一个文件夹开始编辑。Ctrl+S 保存。"}
                </p>
                {!root && (
                  <button
                    type="button"
                    onClick={() => void openFolderDialog()}
                    className="rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-[#1a1405] hover:bg-accent-2"
                  >
                    打开文件夹
                  </button>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
      <StatusBar />
    </div>
  );
}
