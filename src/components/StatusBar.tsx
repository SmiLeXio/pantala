import { languageLabel } from "../lib/languages";
import { useWorkspace } from "../stores/workspace";

export function StatusBar() {
  const root = useWorkspace((s) => s.root);
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const hasTabs = useWorkspace((s) => s.tabs.length > 0);
  const cursor = useWorkspace((s) => s.cursor);
  const status = useWorkspace((s) => s.status);

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-4 border-t border-line bg-panel px-3 text-[11px] text-muted">
      <div className="min-w-0 flex-1 truncate">
        {status ? (
          <span className={status.kind === "error" ? "text-red-400" : "text-accent-2"}>
            {status.kind === "error" ? "错误：" : ""}
            {status.text}
          </span>
        ) : (
          <span className="truncate">{root ?? "未打开文件夹"}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {tab && (
          <>
            <span>{tab.dirty ? "● 未保存" : "已保存"}</span>
            <span>{languageLabel(tab.path)}</span>
            <span>
              行 {cursor.line}，列 {cursor.col}
            </span>
          </>
        )}
        {!tab && hasTabs && <span>未选中标签页</span>}
      </div>
    </footer>
  );
}
