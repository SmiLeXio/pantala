import { useWorkspace } from "../../stores/workspace";
import { FileTree } from "./FileTree";

export function Sidebar() {
  const root = useWorkspace((s) => s.root);
  const openFolderDialog = useWorkspace((s) => s.openFolderDialog);
  const rootName = root ? root.split(/[\\/]/).filter(Boolean).pop() : null;

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">
          资源管理器
        </span>
        <button
          type="button"
          onClick={() => void openFolderDialog()}
          title="打开文件夹"
          className="rounded px-1.5 py-0.5 text-xs text-muted hover:bg-panel-2 hover:text-ink"
        >
          打开文件夹
        </button>
      </div>
      {root && rootName && (
        <div
          className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line px-3 text-[13px] font-medium text-ink"
          title={root}
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
          <span className="truncate">{rootName}</span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <FileTree />
      </div>
    </aside>
  );
}
