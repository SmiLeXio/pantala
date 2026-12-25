import { useState, type DragEvent } from "react";

import type { PaneId } from "../../lib/editorStates";
import { rootForPath } from "../../lib/project";
import { useWorkspace } from "../../stores/workspace";

interface DropTarget {
  tabId: string | null;
  after: boolean;
}

export function TabBar({ paneId }: { paneId: PaneId }) {
  const tabs = useWorkspace((s) => s.tabs);
  const roots = useWorkspace((s) => s.roots);
  const paneActive = useWorkspace((s) => s.paneActive[paneId]);
  const requestCloseTab = useWorkspace((s) => s.requestCloseTab);
  const setActiveTab = useWorkspace((s) => s.setActiveTab);
  const reorderTab = useWorkspace((s) => s.reorderTab);
  const toggleSplit = useWorkspace((s) => s.toggleSplit);
  const isActivePane = useWorkspace((s) => s.activePane === paneId);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const paneTabs = tabs.filter((t) => t.pane === paneId);
  if (paneTabs.length === 0 && paneId === "main") return null;

  const clearDrag = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const draggedId = (e: DragEvent): string | null =>
    dragId ?? (e.dataTransfer.getData("text/plain") || null);

  const onTabDragOver = (e: DragEvent<HTMLDivElement>, tabId: string) => {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (dropTarget?.tabId !== tabId || dropTarget.after !== after) {
      setDropTarget({ tabId, after });
    }
  };

  const onTabDrop = (e: DragEvent<HTMLDivElement>, tabId: string) => {
    e.preventDefault();
    const id = draggedId(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (id && id !== tabId) reorderTab(id, paneId, tabId, after);
    clearDrag();
  };

  const onBarDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (e.target === e.currentTarget && dropTarget !== null) setDropTarget(null);
  };

  const onBarDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const id = draggedId(e);
    if (id) reorderTab(id, paneId, null, true);
    clearDrag();
  };

  return (
    <div
      className={`flex h-9 shrink-0 items-center border-b border-line bg-panel ${
        isActivePane ? "" : "opacity-90"
      }`}
      onDragOver={onBarDragOver}
      onDrop={onBarDrop}
    >
      <div
        role="tablist"
        aria-label={paneId === "side" ? "右侧分栏标签页" : "标签页"}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1.5"
      >
        {paneTabs.map((tab) => {
          const active = tab.id === paneActive;
          const isDropTarget = dropTarget?.tabId === tab.id;
          const project = rootForPath(roots, tab.path);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              draggable
              title={`${tab.path}${tab.diskChanged ? "\n磁盘已变更" : ""}${tab.missing ? "\n文件已被删除" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  requestCloseTab(tab.id);
                }
              }}
              onDragStart={(e) => {
                setDragId(tab.id);
                e.dataTransfer.setData("text/plain", tab.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={clearDrag}
              onDragOver={(e) => onTabDragOver(e, tab.id)}
              onDrop={(e) => onTabDrop(e, tab.id)}
              className={`group relative flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-colors ${
                active
                  ? "bg-panel-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                  : "text-muted hover:bg-panel-2/60 hover:text-ink"
              } ${dragId === tab.id ? "opacity-50" : ""}`}
            >
              {isDropTarget && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute top-1 -bottom-0.5 w-0.5 bg-accent ${
                    dropTarget?.after ? "-right-1" : "-left-1"
                  }`}
                />
              )}
              {project && (
                <span
                  aria-hidden
                  title={`项目：${project.name}`}
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: project.color }}
                />
              )}
              <span className="max-w-52 truncate">{tab.name}</span>
              {tab.missing && (
                <span title="文件已被删除" className="text-[11px] font-bold text-red-400">
                  !
                </span>
              )}
              {tab.diskChanged && !tab.missing && (
                <span title="磁盘已变更" className="text-[11px] font-bold text-accent-2">
                  ≠
                </span>
              )}
              <button
                type="button"
                aria-label={tab.dirty ? "未保存" : `关闭 ${tab.name}`}
                title={tab.dirty ? "有未保存的更改" : "关闭"}
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseTab(tab.id);
                }}
                className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-[13px] leading-none hover:bg-line hover:text-ink"
              >
                {tab.dirty ? (
                  <span className="h-2 w-2 rounded-full bg-accent group-hover:hidden" />
                ) : null}
                <span
                  className={
                    tab.dirty
                      ? "hidden group-hover:inline"
                      : "opacity-50 group-hover:opacity-100"
                  }
                >
                  ×
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {paneId === "side" && (
        <button
          type="button"
          onClick={toggleSplit}
          title="关闭分栏 (Ctrl+\)"
          aria-label="关闭分栏"
          className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.3">
            <rect x="2" y="3" width="12" height="10" rx="1.5" />
            <path d="M8 3v10" />
            <path d="M4.5 6l1.5 2-1.5 2" />
          </svg>
        </button>
      )}
    </div>
  );
}
