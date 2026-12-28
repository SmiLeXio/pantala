import {
  ArrowLeft01Icon,
  Cancel01Icon,
  Database01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { useDbStore, type DbTab } from "../../stores/db";
import { DbKindBadge } from "./DbKindBadge";
import { TableStructureView } from "./TableStructureView";

function tabTitle(tab: DbTab): string {
  switch (tab.kind) {
    case "sql":
      return tab.title;
    case "data":
      return `${tab.table}`;
    case "structure":
      return `${tab.table} · 结构`;
  }
}

export default function DbWorkspace() {
  const tabs = useDbStore((s) => s.tabs);
  const activeTabId = useDbStore((s) => s.activeTabId);
  const connections = useDbStore((s) => s.connections);
  const setActiveDbTab = useDbStore((s) => s.setActiveDbTab);
  const closeDbTab = useDbStore((s) => s.closeDbTab);
  const returnToFiles = useDbStore((s) => s.returnToFiles);
  const active = tabs.find((t) => t.id === activeTabId) ?? tabs[tabs.length - 1] ?? null;
  const activeConn = active ? connections.find((c) => c.id === active.connectionId) : null;

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg"
      data-testid="db-workspace"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line bg-panel px-2">
        <button
          type="button"
          aria-label="返回文件编辑器"
          title="返回文件标签"
          data-testid="db-return-files"
          onClick={returnToFiles}
          className="flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={ArrowLeft01Icon} size={13} />
          文件
        </button>
        <div className="mx-0.5 h-4 w-px shrink-0 bg-line" />
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label="数据库标签">
          {tabs.map((tab) => {
            const selected = tab.id === active?.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={selected}
                data-testid="db-tab"
                data-db-tab-kind={tab.kind}
                onClick={() => setActiveDbTab(tab.id)}
                className={`group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] ${
                  selected
                    ? "bg-panel-2 text-ink"
                    : "text-muted hover:bg-panel-2/60 hover:text-ink"
                }`}
              >
                <UiIcon
                  icon={tab.kind === "sql" ? Database01Icon : Database01Icon}
                  size={12}
                  className="shrink-0 opacity-70"
                />
                <span className="max-w-[180px] truncate">{tabTitle(tab)}</span>
                <button
                  type="button"
                  aria-label={`关闭 ${tabTitle(tab)}`}
                  title="关闭标签"
                  data-testid="db-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeDbTab(tab.id);
                  }}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-bg hover:text-ink"
                >
                  <UiIcon icon={Cancel01Icon} size={10} />
                </button>
              </div>
            );
          })}
        </div>
        {activeConn && (
          <div className="flex shrink-0 items-center gap-1.5 pl-2 text-[11px] text-muted">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: activeConn.color || "var(--color-accent)" }}
            />
            <span className="max-w-[140px] truncate">{activeConn.name}</span>
            <DbKindBadge kind={activeConn.kind} />
            {activeConn.readOnly && (
              <span className="rounded border border-amber-500/40 px-1 text-[10px] text-amber-400">
                只读
              </span>
            )}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {!active && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <UiIcon icon={Database01Icon} size={28} className="text-muted/50" />
            <p className="text-[13px] text-muted">还没有打开的数据库标签</p>
            <p className="max-w-xs text-[12px] leading-relaxed text-muted/75">
              从左侧数据库面板双击表打开数据页，或右键 / 按钮查看表结构。
            </p>
          </div>
        )}
        {active?.kind === "structure" && (
          <TableStructureView
            connectionId={active.connectionId}
            database={active.database}
            schema={active.schema}
            table={active.table}
          />
        )}
        {active?.kind === "data" && (
          <div className="flex h-full items-center justify-center text-[12px] text-muted">
            数据页将在 D2 阶段提供
          </div>
        )}
        {active?.kind === "sql" && (
          <div className="flex h-full items-center justify-center text-[12px] text-muted">
            SQL 编辑器将在 D3 阶段提供
          </div>
        )}
      </div>
    </div>
  );
}
