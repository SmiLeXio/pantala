import { useWorkspace } from "../../stores/workspace";
import type { DirEntry } from "../../lib/tauri";

function fileDotColor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "#f0c94a";
    case "ts":
    case "tsx":
      return "#5aa2f0";
    case "json":
      return "#e8a33d";
    case "html":
    case "htm":
    case "css":
      return "#e8775a";
    case "md":
    case "markdown":
      return "#8b98b8";
    default:
      return "#5b6472";
  }
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`h-3 w-3 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M6 3.5 10.5 8 6 12.5z" />
    </svg>
  );
}

function TreeNode({ entry, depth }: { entry: DirEntry; depth: number }) {
  const expanded = useWorkspace((s) => !!s.expanded[entry.path]);
  const children = useWorkspace((s) => s.children[entry.path]);
  const loading = useWorkspace((s) => !!s.loadingDirs[entry.path]);
  const active = useWorkspace((s) => s.activeTabId === entry.path);
  const toggleDir = useWorkspace((s) => s.toggleDir);
  const openFile = useWorkspace((s) => s.openFile);

  const indent = { paddingLeft: `${depth * 14 + 10}px` };

  if (entry.is_dir) {
    return (
      <div>
        <button
          type="button"
          onClick={() => toggleDir(entry.path)}
          title={entry.path}
          style={indent}
          className="flex w-full items-center gap-1.5 py-[3px] pr-2 text-left text-[13px] text-ink hover:bg-panel-2"
        >
          <Chevron open={expanded} />
          <span className="truncate">{entry.name}</span>
        </button>
        {expanded && (
          <div>
            {loading && !children ? (
              <div
                style={{ paddingLeft: `${(depth + 1) * 14 + 26}px` }}
                className="py-[3px] text-xs text-muted"
              >
                加载中…
              </div>
            ) : children && children.length === 0 ? (
              <div
                style={{ paddingLeft: `${(depth + 1) * 14 + 26}px` }}
                className="py-[3px] text-xs text-muted"
              >
                （空）
              </div>
            ) : (
              children?.map((child) => (
                <TreeNode key={child.path} entry={child} depth={depth + 1} />
              ))
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void openFile(entry.path)}
      title={entry.path}
      style={indent}
      className={`flex w-full items-center gap-2 py-[3px] pr-2 text-left text-[13px] ${
        active ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel-2 hover:text-ink"
      }`}
    >
      <span className="w-3 shrink-0" />
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-[2px]"
        style={{ backgroundColor: fileDotColor(entry.name) }}
      />
      <span className="truncate">{entry.name}</span>
    </button>
  );
}

export function FileTree() {
  const root = useWorkspace((s) => s.root);
  const entries = useWorkspace((s) => (s.root ? s.children[s.root] : undefined));
  const loading = useWorkspace((s) => (s.root ? !!s.loadingDirs[s.root] : false));

  if (!root) {
    return (
      <div className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
        尚未打开文件夹
        <br />
        点击上方「打开文件夹」开始
      </div>
    );
  }
  if (loading && !entries) {
    return <div className="px-3 py-4 text-xs text-muted">加载中…</div>;
  }
  if (!entries || entries.length === 0) {
    return <div className="px-3 py-4 text-xs text-muted">文件夹为空</div>;
  }
  return (
    <div className="py-1">
      {entries.map((entry) => (
        <TreeNode key={entry.path} entry={entry} depth={0} />
      ))}
    </div>
  );
}
