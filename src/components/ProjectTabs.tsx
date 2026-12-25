import { activeRootOf, projectInitials } from "../lib/project";
import { useWorkspace } from "../stores/workspace";

/** Top-bar project tabs: one chip per opened project, like editor tabs. */
export function ProjectTabs() {
  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const setActiveProject = useWorkspace((s) => s.setActiveProject);
  const removeRoot = useWorkspace((s) => s.removeRoot);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);

  const activeRoot = activeRootOf(roots, activeRootPath);

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div
        role="tablist"
        aria-label="项目标签页"
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {roots.map((root) => {
          const selected = activeRoot?.path === root.path;
          return (
            <div
              key={root.path}
              role="tab"
              aria-selected={selected}
              aria-label={`项目 ${root.name}`}
              title={root.path}
              tabIndex={0}
              data-testid="project-tab"
              data-project-path={root.path}
              onClick={() => setActiveProject(root.path)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveProject(root.path);
                }
              }}
              className={`group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-1 text-[12px] transition-colors outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent)] ${
                selected
                  ? "bg-panel-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                  : "text-muted hover:bg-panel-2/60 hover:text-ink"
              }`}
            >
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
                <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
                </svg>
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
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M8 3v10M3 8h10" />
        </svg>
      </button>
    </div>
  );
}
