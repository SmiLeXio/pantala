import { useState, type DragEvent } from "react";
import { Cancel01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import { activeRootOf, projectInitials } from "../lib/project";
import { useWorkspace } from "../stores/workspace";

interface DropTarget {
  path: string;
  after: boolean;
}

/** Top-bar project tabs: one chip per opened project, like editor tabs. */
export function ProjectTabs() {
  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const setActiveProject = useWorkspace((s) => s.setActiveProject);
  const reorderRoot = useWorkspace((s) => s.reorderRoot);
  const removeRoot = useWorkspace((s) => s.removeRoot);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);

  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const activeRoot = activeRootOf(roots, activeRootPath);

  const clearDrag = () => {
    setDragPath(null);
    setDropTarget(null);
  };

  const draggedPath = (e: DragEvent): string | null =>
    dragPath ?? (e.dataTransfer.getData("text/plain") || null);

  const onTabDragOver = (e: DragEvent<HTMLDivElement>, path: string) => {
    if (!dragPath || dragPath === path) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (dropTarget?.path !== path || dropTarget.after !== after) {
      setDropTarget({ path, after });
    }
  };

  const onTabDrop = (e: DragEvent<HTMLDivElement>, path: string) => {
    e.preventDefault();
    const from = draggedPath(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (from && from !== path) reorderRoot(from, path, after);
    clearDrag();
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div
        role="tablist"
        aria-label="项目标签页"
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {roots.map((root) => {
          const selected = activeRoot?.path === root.path;
          const isDropTarget = dropTarget?.path === root.path;
          return (
            <div
              key={root.path}
              role="tab"
              aria-selected={selected}
              aria-label={`项目 ${root.name}`}
              title={root.path}
              tabIndex={0}
              draggable
              data-testid="project-tab"
              data-project-path={root.path}
              onClick={() => setActiveProject(root.path)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveProject(root.path);
                }
              }}
              onDragStart={(e) => {
                setDragPath(root.path);
                e.dataTransfer.setData("text/plain", root.path);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={clearDrag}
              onDragOver={(e) => onTabDragOver(e, root.path)}
              onDrop={(e) => onTabDrop(e, root.path)}
              className={`group relative flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-1 text-[12px] transition-colors outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent)] ${
                selected
                  ? "bg-panel-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                  : "text-muted hover:bg-panel-2/60 hover:text-ink"
              } ${dragPath === root.path ? "opacity-50" : ""}`}
            >
              {isDropTarget && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute top-0.5 -bottom-0.5 z-10 w-0.5 bg-accent ${
                    dropTarget?.after ? "-right-1" : "-left-1"
                  }`}
                />
              )}
              <span
                aria-hidden
                className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] text-[8.5px] leading-none font-bold tracking-tight"
                style={{ backgroundColor: root.color, color: "#141418" }}
              >
                {projectInitials(root.name)}
              </span>
              <span className="max-w-32 truncate">{root.name}</span>
              <button
                type="button"
                aria-label={`关闭项目 ${root.name}`}
                title="关闭项目（不删除文件）"
                onClick={(e) => {
                  e.stopPropagation();
                  void removeRoot(root.path);
                }}
                className={`ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[12px] leading-none hover:bg-line hover:text-ink ${
                  selected ? "opacity-60" : "opacity-0 group-hover:opacity-60"
                } hover:opacity-100`}
              >
                <UiIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="打开项目"
        title="打开项目文件夹…"
        onClick={() => void addRootDialog()}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
      >
        <UiIcon icon={PlusSignIcon} size={15} strokeWidth={1.7} />
      </button>
    </div>
  );
}
