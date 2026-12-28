import { useEffect, useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  Download01Icon,
  FilterIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { useDbStore, type DataDbTab } from "../../stores/db";
import { cellRawText, toCsv, toJson } from "../../lib/dbSql";
import { copyText, formatError, writeFileAtomic } from "../../lib/tauri";
import { ResultGrid, type CellPos } from "./ResultGrid";

export function TableDataView({ tab }: { tab: DataDbTab }) {
  const loadTableData = useDbStore((s) => s.loadTableData);
  const setTablePage = useDbStore((s) => s.setTablePage);
  const setTableSort = useDbStore((s) => s.setTableSort);
  const setTableFilter = useDbStore((s) => s.setTableFilter);

  const columns = tab.data?.columns ?? [];
  const rows = tab.data?.rows ?? [];

  const [selected, setSelected] = useState<CellPos | null>(null);
  const [filterCol, setFilterCol] = useState<string>(tab.filterColumn ?? "");
  const [filterText, setFilterText] = useState(tab.filterValue);
  const [jumpPage, setJumpPage] = useState(String(tab.page + 1));
  const [notice, setNotice] = useState<string | null>(null);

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

  const selectedValue = useMemo(() => {
    if (!selected) return undefined;
    return rows[selected.row]?.[selected.col];
  }, [selected, rows]);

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

  const copySelected = () => {
    if (selectedValue === undefined) return;
    void copyText(cellRawText(selectedValue))
      .then(() => setNotice("已复制单元格内容"))
      .catch((err) => setNotice(formatError(err)));
  };

  const handleExport = async (format: "csv" | "json") => {
    if (!tab.data) return;
    try {
      const ext = format;
      const path = await save({
        title: `导出 ${tab.table} 为 ${format.toUpperCase()}`,
        defaultPath: `${tab.table}.${ext}`,
        filters: [
          format === "csv"
            ? { name: "CSV 文件", extensions: ["csv"] }
            : { name: "JSON 文件", extensions: ["json"] },
        ],
      });
      if (!path) return;
      const content =
        format === "csv"
          ? toCsv(tab.data.columns, tab.data.rows)
          : toJson(tab.data.columns, tab.data.rows);
      await writeFileAtomic(
        path,
        content,
        format === "csv" ? "utf-8-bom" : "utf-8",
        format === "csv" ? "\r\n" : "\n",
      );
      setNotice(`已导出 ${tab.data.rows.length} 行到 ${path}`);
    } catch (err) {
      setNotice(formatError(err));
    }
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
          <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-muted">
            数据 · 只读
          </span>
          <span className="hidden truncate text-[11px] text-muted sm:inline">数据库 {tab.database}</span>
          {tab.data?.primaryKeys?.length ? (
            <span className="hidden shrink-0 text-[10px] text-muted/80 md:inline">
              主键：{tab.data.primaryKeys.join(", ")}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={selectedValue === undefined}
            onClick={copySelected}
            title="复制选中单元格 (Ctrl+C)"
            data-testid="db-copy-cell"
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <UiIcon icon={Copy01Icon} size={12} />
            复制
          </button>
          <button
            type="button"
            disabled={!tab.data}
            onClick={() => void handleExport("csv")}
            title="导出当前页结果为 CSV"
            data-testid="db-export-csv"
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <UiIcon icon={Download01Icon} size={12} />
            CSV
          </button>
          <button
            type="button"
            disabled={!tab.data}
            onClick={() => void handleExport("json")}
            title="导出当前页结果为 JSON"
            data-testid="db-export-json"
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <UiIcon icon={Download01Icon} size={12} />
            JSON
          </button>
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

      <div className="relative flex min-h-0 flex-1 flex-col">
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
          />
        )}
      </div>
    </div>
  );
}
