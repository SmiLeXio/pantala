import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  FilterIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { useDbStore, type DataDbTab } from "../../stores/db";
import { useWorkspace } from "../../stores/workspace";
import { cellRawText } from "../../lib/dbSql";
import { copyText, formatError } from "../../lib/tauri";
import { DbReadOnlyIcon } from "./DbKindBadge";
import { ResultGrid, type CellPos } from "./ResultGrid";

interface GridMenu {
  x: number;
  y: number;
  row: number;
  col: number;
}

export function TableDataView({ tab }: { tab: DataDbTab }) {
  const loadTableData = useDbStore((s) => s.loadTableData);
  const setTablePage = useDbStore((s) => s.setTablePage);
  const setTableSort = useDbStore((s) => s.setTableSort);
  const setTableFilter = useDbStore((s) => s.setTableFilter);
  const setDbStatus = useWorkspace((s) => s.setDbStatus);

  const columns = tab.data?.columns ?? [];
  const rows = tab.data?.rows ?? [];

  const [selected, setSelected] = useState<CellPos | null>(null);
  const [filterCol, setFilterCol] = useState<string>(tab.filterColumn ?? "");
  const [filterText, setFilterText] = useState(tab.filterValue);
  const [jumpPage, setJumpPage] = useState(String(tab.page + 1));
  const [notice, setNotice] = useState<string | null>(null);
  const [menu, setMenu] = useState<GridMenu | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const close = () => setMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  useEffect(() => {
    setSelected(null);
    setJumpPage(String(tab.page + 1));
  }, [tab.page, tab.orderBy, tab.orderDir, tab.filterColumn, tab.filterValue, tab.data]);

  useEffect(() => {
    setFilterCol(tab.filterColumn ?? columns[0]?.name ?? "");
    // Only resync when the tab identity or active filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.filterColumn, columns.length]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (tab.data) return;
    setDbStatus({
      left: tab.error
        ? "读取表数据失败"
        : tab.loading
          ? "正在读取表数据…"
          : "暂无数据",
      right: `${tab.schema}.${tab.table} · 第 ${tab.page + 1} 页`,
    });
  }, [tab.data, tab.error, tab.loading, tab.page, tab.schema, tab.table, setDbStatus]);

  const applyFilter = () => {
    const column = filterCol || columns[0]?.name || null;
    if (!column) return;
    setTableFilter(tab.id, column, filterText);
  };

  const clearFilter = () => {
    setFilterText("");
    setFilterCol(columns[0]?.name ?? "");
    setTableFilter(tab.id, null, "");
  };

  const copyCell = (row: number, col: number) => {
    const value = rows[row]?.[col];
    if (value === undefined) return;
    void copyText(cellRawText(value))
      .then(() => setNotice("已复制单元格内容"))
      .catch((err) => setNotice(formatError(err)));
  };

  const openGridMenu = (e: React.MouseEvent) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    const cell = target?.closest<HTMLElement>('[data-testid="db-grid-cell"]');
    if (!cell) return;
    e.preventDefault();
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return;
    setSelected({ row, col });
    const menuW = 184;
    const menuH = 48;
    setMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8)),
      row,
      col,
    });
  };

  const submitJump = () => {
    const n = Number.parseInt(jumpPage, 10);
    if (!Number.isFinite(n) || n < 1) {
      setJumpPage(String(tab.page + 1));
      return;
    }
    setTablePage(tab.id, n - 1);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg" data-testid="db-data-view">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-medium text-ink" data-testid="db-data-title">
            {tab.schema}.{tab.table}
          </span>
          <DbReadOnlyIcon
            testId="db-data-readonly-icon"
            reason="数据页只读：仅支持查看与复制"
            className="h-[15px] w-[15px]"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="刷新表数据"
            title="刷新当前页"
            data-testid="db-refresh-data"
            onClick={() => void loadTableData(tab.id)}
            className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon
              icon={Refresh01Icon}
              size={13}
              className={tab.loading ? "animate-spin" : ""}
            />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel/60 px-3 py-1.5 text-[11px] text-muted">
        <div className="flex min-w-0 items-center gap-1.5">
          <UiIcon icon={FilterIcon} size={12} className="shrink-0" />
          <select
            aria-label="过滤列"
            data-testid="db-filter-column"
            value={filterCol}
            onChange={(e) => setFilterCol(e.target.value)}
            className="h-6 max-w-[140px] rounded border border-line bg-bg px-1.5 text-[11px] text-ink outline-none focus:border-accent/70"
          >
            {columns.length === 0 && <option value="">（列）</option>}
            {columns.map((col) => (
              <option key={col.name} value={col.name}>
                {col.name}
              </option>
            ))}
          </select>
          <input
            aria-label="过滤值"
            data-testid="db-filter-input"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyFilter();
              if (e.key === "Escape") clearFilter();
            }}
            placeholder="包含文本，回车过滤…"
            className="h-6 w-44 rounded border border-line bg-bg px-2 text-[11px] text-ink outline-none focus:border-accent/70"
          />
          <button
            type="button"
            data-testid="db-filter-apply"
            onClick={applyFilter}
            className="h-6 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            过滤
          </button>
          {(tab.filterValue || filterText) && (
            <button
              type="button"
              data-testid="db-filter-clear"
              onClick={clearFilter}
              className="h-6 rounded px-1.5 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              清除
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="上一页"
            data-testid="db-page-prev"
            disabled={tab.page <= 0 || tab.loading}
            onClick={() => setTablePage(tab.id, tab.page - 1)}
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
          >
            <UiIcon icon={ArrowLeft01Icon} size={11} />
            上一页
          </button>
          <span className="px-1 whitespace-nowrap" data-testid="db-page-info">
            第 {tab.page + 1} 页
          </span>
          <button
            type="button"
            aria-label="下一页"
            data-testid="db-page-next"
            disabled={tab.loading || !tab.data?.hasMore}
            onClick={() => setTablePage(tab.id, tab.page + 1)}
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
          >
            下一页
            <UiIcon icon={ArrowRight01Icon} size={11} />
          </button>
          <span className="mx-1 h-4 w-px bg-line" />
          <input
            aria-label="跳转到页"
            data-testid="db-page-jump"
            value={jumpPage}
            onChange={(e) => setJumpPage(e.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitJump();
            }}
            className="h-6 w-12 rounded border border-line bg-bg px-1.5 text-center text-[11px] text-ink outline-none focus:border-accent/70"
          />
          <button
            type="button"
            data-testid="db-page-go"
            onClick={submitJump}
            className="h-6 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            跳转
          </button>
        </div>
      </div>

      {(tab.error || notice) && (
        <div
          data-testid={tab.error ? "db-data-error" : "db-data-notice"}
          className={`shrink-0 border-b px-3 py-1.5 text-[11px] break-all ${
            tab.error
              ? "border-red-500/30 bg-red-500/10 text-red-400"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
          }`}
        >
          {tab.error ? (
            <>
              {tab.error}
              <button
                type="button"
                onClick={() => void loadTableData(tab.id)}
                className="ml-2 underline hover:text-red-300"
              >
                重试
              </button>
            </>
          ) : (
            notice
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col" onContextMenu={openGridMenu}>
        {tab.loading && (
          <div className="absolute top-0 right-0 left-0 z-20 h-0.5 overflow-hidden bg-accent/20">
            <div className="h-full w-1/3 animate-pulse bg-accent" />
          </div>
        )}
        {!tab.data && tab.loading && (
          <div className="flex flex-1 items-center justify-center text-[12px] text-muted">
            正在读取表数据…
          </div>
        )}
        {!tab.data && !tab.loading && !tab.error && (
          <div className="flex flex-1 items-center justify-center text-[12px] text-muted">
            暂无数据
          </div>
        )}
        {tab.data && (
          <ResultGrid
            columns={columns}
            rows={rows}
            selected={selected}
            onSelect={setSelected}
            sortBy={tab.orderBy}
            sortDir={tab.orderDir}
            onSort={(column) => setTableSort(tab.id, column)}
            emptyText="这一页没有数据"
            testId="db-data-grid"
            footerNote={`第 ${tab.page + 1} 页 · 每页 ${tab.pageSize} 行 · ${tab.data.elapsedMs} ms${
              tab.data.hasMore ? " · 还有更多" : " · 已到末尾"
            }`}
            onStatusChange={setDbStatus}
          />
        )}
      </div>

      {menu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="表格操作"
          data-testid="db-grid-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[97] w-44 overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-[12px] shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="db-ctx-copy"
            disabled={rows[menu.row]?.[menu.col] === undefined}
            onClick={() => {
              copyCell(menu.row, menu.col);
              setMenu(null);
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <UiIcon icon={Copy01Icon} size={13} className="shrink-0 text-muted" />
            复制单元格
          </button>
        </div>
      )}
    </div>
  );
}
