import { useEffect, useMemo, useRef, useState } from "react";
import { Cancel01Icon, Copy01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import type { QueryColumn } from "../../lib/db";
import { cellRawText, formatCell } from "../../lib/dbSql";
import { copyText } from "../../lib/tauri";

export interface CellPos {
  row: number;
  col: number;
}

interface Props {
  columns: QueryColumn[];
  rows: unknown[][];
  selected: CellPos | null;
  onSelect: (pos: CellPos | null) => void;
  sortBy?: string | null;
  sortDir?: "asc" | "desc";
  onSort?: (column: string) => void;
  emptyText?: string;
  testId?: string;
  /** Optional extra note shown at the right side of the status strip. */
  footerNote?: string;
  /** Reports grid info to the global status bar; the grid itself has no footer. */
  onStatusChange?: (status: { left: string; right: string } | null) => void;
}

const ROW_H = 27;
const HEADER_H = 28;

export function ResultGrid({
  columns,
  rows,
  selected,
  onSelect,
  sortBy = null,
  sortDir = "asc",
  onSort,
  emptyText = "查询没有返回数据",
  testId = "db-result-grid",
  footerNote,
  onStatusChange,
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(420);
  const [expanded, setExpanded] = useState<CellPos | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight || 420);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setScrollTop(0);
    setExpanded(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [rows]);

  useEffect(() => {
    if (!onStatusChange) return;
    const parts = [`${rows.length} 行`];
    if (columns.length > 0) parts.push(`${columns.length} 列`);
    if (selected) parts.push(`已选 第 ${selected.row + 1} 行 第 ${selected.col + 1} 列`);
    if (copied) parts.push("已复制单元格");
    onStatusChange({ left: parts.join(" · "), right: footerNote ?? "" });
  }, [rows.length, columns.length, selected, copied, footerNote, onStatusChange]);

  useEffect(() => {
    if (!onStatusChange) return;
    return () => onStatusChange(null);
  }, [onStatusChange]);

  const { widths, numericCols } = useMemo(() => {
    const sample = rows.slice(0, 80);
    const ws = columns.map((col, ci) => {
      let max = col.name.length + 2;
      for (const row of sample) {
        const f = formatCell(row[ci]);
        const firstLine = f.text.split("\n")[0];
        max = Math.max(max, Math.min(firstLine.length, 80));
      }
      return Math.max(64, Math.min(320, Math.round(max * 8 + 24)));
    });
    const nums = columns.map((_, ci) => {
      let seen = false;
      for (const row of sample) {
        const v = row[ci];
        if (v === null || v === undefined) continue;
        seen = true;
        if (typeof v !== "number") return false;
      }
      return seen;
    });
    return { widths: ws, numericCols: nums };
  }, [columns, rows]);

  const totalWidth = widths.reduce((a, b) => a + b, 0);

  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / ROW_H) + 6);
  const visible: number[] = [];
  for (let i = start; i < end; i += 1) visible.push(i);

  const copyValue = (value: unknown) => {
    void copyText(cellRawText(value))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => {});
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selected) {
      const value = rows[selected.row]?.[selected.col];
      if (value !== undefined) {
        e.preventDefault();
        copyValue(value);
      }
      return;
    }
    if (!selected) return;
    let { row, col } = selected;
    if (e.key === "ArrowDown") row = Math.min(rows.length - 1, row + 1);
    else if (e.key === "ArrowUp") row = Math.max(0, row - 1);
    else if (e.key === "ArrowRight") col = Math.min(columns.length - 1, col + 1);
    else if (e.key === "ArrowLeft") col = Math.max(0, col - 1);
    else if (e.key === "Enter") {
      e.preventDefault();
      setExpanded(selected);
      return;
    } else return;
    e.preventDefault();
    onSelect({ row, col });
    const nextTop = row * ROW_H;
    const el = scrollRef.current;
    if (el) {
      if (nextTop < el.scrollTop) el.scrollTop = nextTop;
      else if (nextTop + ROW_H > el.scrollTop + el.clientHeight) {
        el.scrollTop = nextTop + ROW_H - el.clientHeight;
      }
    }
  };

  const expandedValue = expanded ? rows[expanded.row]?.[expanded.col] : null;
  const expandedCol = expanded ? columns[expanded.col] : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-testid={testId}>
      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-auto bg-bg font-mono text-[12px] outline-none select-text"
      >
        <div style={{ width: Math.max(totalWidth, 1), minWidth: "100%" }}>
          <div
            className="sticky top-0 z-10 flex border-b border-line bg-panel text-[11px] text-muted"
            style={{ height: HEADER_H }}
            role="row"
          >
            {columns.map((col, ci) => (
              <div
                key={`${col.name}-${ci}`}
                role="columnheader"
                title={`${col.name} · ${col.typeName}`}
                onClick={() => onSort?.(col.name)}
                data-testid={onSort ? "db-grid-header-sort" : undefined}
                data-column={col.name}
                className={`flex shrink-0 items-center gap-1 border-r border-line/60 px-2 ${
                  onSort ? "cursor-pointer hover:bg-panel-2 hover:text-ink" : ""
                } ${numericCols[ci] ? "justify-end" : ""}`}
                style={{ width: widths[ci] }}
              >
                <span className="truncate font-medium">{col.name}</span>
                {sortBy === col.name && (
                  <span className="shrink-0 text-accent" data-sort-dir={sortDir}>
                    {sortDir === "asc" ? "↑" : "↓"}
                  </span>
                )}
              </div>
            ))}
            {columns.length === 0 && (
              <div className="flex items-center px-3 text-muted/70">结果</div>
            )}
          </div>

          {rows.length === 0 ? (
            <div className="px-3 py-6 text-center font-sans text-[12px] text-muted">{emptyText}</div>
          ) : (
            <div style={{ height: rows.length * ROW_H, position: "relative" }}>
              {visible.map((ri) => {
                const row = rows[ri];
                return (
                  <div
                    key={ri}
                    role="row"
                    data-testid="db-grid-row"
                    data-row={ri}
                    className="absolute top-0 left-0 flex hover:bg-panel-2/45"
                    style={{ height: ROW_H, width: Math.max(totalWidth, 1), transform: `translateY(${ri * ROW_H}px)` }}
                  >
                    {columns.map((_, ci) => {
                      const value = row?.[ci];
                      const f = formatCell(value);
                      const isSelected = selected?.row === ri && selected?.col === ci;
                      return (
                        <div
                          key={ci}
                          role="gridcell"
                          data-testid="db-grid-cell"
                          data-row={ri}
                          data-col={ci}
                          title={f.text}
                          onClick={() => onSelect({ row: ri, col: ci })}
                          onDoubleClick={() => {
                            onSelect({ row: ri, col: ci });
                            setExpanded({ row: ri, col: ci });
                          }}
                          className={`flex shrink-0 cursor-default items-center overflow-hidden border-r border-b border-line/40 px-2 ${
                            numericCols[ci] ? "justify-end tabular-nums" : ""
                          } ${f.isNull ? "italic text-muted/55" : ""} ${
                            f.blob ? "text-purple-400" : ""
                          } ${f.json ? "text-sky-400" : ""} ${
                            isSelected
                              ? "bg-accent/15 text-ink shadow-[inset_0_0_0_1px_var(--color-accent)]"
                              : "text-ink"
                          }`}
                          style={{ width: widths[ci], height: ROW_H }}
                        >
                          <span className="truncate">{f.text}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {expanded && expandedCol && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45"
          onMouseDown={() => setExpanded(null)}
          data-testid="db-cell-modal"
        >
          <div
            className="flex max-h-[72vh] w-[680px] max-w-[90vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <div className="flex min-w-0 items-center gap-2 text-[12px]">
                <span className="truncate font-medium text-ink">{expandedCol.name}</span>
                <span className="shrink-0 font-mono text-[10px] text-muted">
                  {expandedCol.typeName}
                </span>
                <span className="shrink-0 text-[10px] text-muted">
                  第 {expanded.row + 1} 行
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-testid="db-cell-copy"
                  onClick={() => copyValue(expandedValue)}
                  className="flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:bg-panel hover:text-ink"
                >
                  <UiIcon icon={Copy01Icon} size={12} />
                  复制
                </button>
                <button
                  type="button"
                  aria-label="关闭单元格详情"
                  onClick={() => setExpanded(null)}
                  className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
                >
                  <UiIcon icon={Cancel01Icon} size={13} />
                </button>
              </div>
            </div>
            <pre
              data-testid="db-cell-full-value"
              className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap text-ink select-text"
            >
              {cellRawText(expandedValue)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
