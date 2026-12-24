import { languageLabel } from "../lib/languages";
import { useWorkspace } from "../stores/workspace";

const ENCODING_LABELS: Record<string, string> = {
  "utf-8": "UTF-8",
  "utf-8-bom": "UTF-8 BOM",
  gbk: "GBK",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

export function StatusBar() {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const rootCount = useWorkspace((s) => s.roots.length);
  const cursor = useWorkspace((s) => s.cursor);
  const status = useWorkspace((s) => s.status);

  const encoding = tab ? (ENCODING_LABELS[tab.encoding] ?? tab.encoding.toUpperCase()) : "";
  const eol = tab ? (tab.eol === "\r\n" ? "CRLF" : "LF") : "";

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-4 border-t border-line bg-panel px-3 text-[11px] text-muted">
      <div className="min-w-0 flex-1 truncate">
        {status ? (
          <span className={status.kind === "error" ? "text-red-400" : "text-accent-2"}>
            {status.kind === "error" ? "错误：" : ""}
            {status.text}
          </span>
        ) : (
          <span className="truncate">{tab ? tab.path : `${rootCount} 个项目`}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {tab && (
          <>
            {tab.missing ? (
              <span className="text-red-400">文件已被删除</span>
            ) : tab.diskChanged ? (
              <span className="text-accent-2">磁盘已变更（保存将覆盖）</span>
            ) : null}
            <span>{tab.dirty ? "● 未保存" : "已保存"}</span>
            <span>{languageLabel(tab.path)}</span>
            <span title="编码">{encoding}</span>
            <span title="换行符">{eol}</span>
            <span>
              行 {cursor.line}，列 {cursor.col}
            </span>
          </>
        )}
      </div>
    </footer>
  );
}
