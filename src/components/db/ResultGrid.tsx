import { useEffect, useMemo, useRef, useState } from "react";
import { Cancel01Icon, Copy01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import type { QueryColumn } from "../../lib/db";
import { cellRawText, formatCell } from "../../lib/dbSql";
import { copyText } from "../../lib/tauri";
import { cellEditKey, type PendingCellEdit } from "../../stores/db";

export interface CellPos {
  row: number;
  col: number;
}

export interface CellRequest extends CellPos {
  seq: number;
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
  /** Enables inline cell editing. */
  editable?: boolean;
  /** Pending edits keyed by `${row}:${col}`; values override the loaded rows visually. */
  edits?: Record<string, PendingCellEdit>;
  /** Row indexes marked for deletion (shown struck through, not editable). */
  deletedRows?: readonly number[];
  onCommitCell?: (row: number, col: number, value: unknown, original: unknown) => void;
  onDeleteRow?: (row: number) => void;
  editRequest?: CellRequest | null;
  expandRequest?: CellRequest | null;
}

function canEditValue(value: unknown): boolean {
  return value === null || value === undefined || typeof value !== "object";
}

function CellEditor({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const skipBlur = useRef(false);
  const latest = useRef({ draft, touched });
  latest.current = { draft, touched };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const finish = () => {
    skipBlur.current = true;
    if (!latest.current.touched) {
      onCancel();
      return;
    }
    onCommit(latest.current.draft);
  };

  const cancel = () => {
    skipBlur.current = true;
    onCancel();
  };

  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      placeholder="NULL"
      aria-label="编辑单元格"
      data-testid="db-cell-editor"
      onChange={(e) => {
        setDraft(e.target.value);
        setTouched(true);
      }}
      onBlur={() => {
        if (skipBlur.current) {
          skipBlur.current = false;
          return;
        }
        finish();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish();
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish();
        }
      }}
      className="h-full w-full resize-none overflow-auto border-0 bg-bg px-1.5 py-0 font-mono text-[12px] leading-[26px] text-ink outline-none select-text"
    />
  );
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
  editable = false,
  edits,
  deletedRows,
  onCommitCell,
  onDeleteRow,
  editRequest = null,
  expandRequest = null,
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(420);
  const [expanded, setExpanded] = useState<CellPos | null>(null);
  const [editing, setEditing] = useState<CellPos | null>(null);
  const [copied, setCopied] = useState(false);
  const deletedSet = useMemo(() => new Set(deletedRows ?? []), [deletedRows]);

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
    setEditing(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [rows]);

  const pendingCount = Object.keys(edits ?? {}).length + (deletedRows?.length ?? 0);

  useEffect(() => {
    if (!onStatusChange) return;
    const parts = [`${rows.length} 行`];
    if (columns.length > 0) parts.push(`${columns.length} 列`);
    if (selected) parts.push(`已选 第 ${selected.row + 1} 行 第 ${selected.col + 1} 列`);
    if (pendingCount > 0) parts.push(`待保存 ${pendingCount} 项`);
    if (copied) parts.push("已复制单元格");
    onStatusChange({ left: parts.join(" · "), right: footerNote ?? "" });
  }, [rows.length, columns.length, selected, copied, footerNote, onStatusChange, pendingCount]);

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

  const getCellValue = (row: number, col: number): unknown => {
    const pending = edits?.[cellEditKey(row, col)];
    return pending ? pending.value : rows[row]?.[col];
  };

  const beginEdit = (pos: CellPos) => {
    if (!editable || !onCommitCell) return;
    if (deletedSet.has(pos.row)) return;
    const original = rows[pos.row]?.[pos.col];
    if (!canEditValue(original)) return;
    const current = getCellValue(pos.row, pos.col);
    if (!canEditValue(current)) return;
    setExpanded(null);
    setEditing(pos);
    onSelect(pos);
  };

  // External requests (cell context menu) can start editing / open the detail modal.
  const seenRequestSeq = useRef({ edit: 0, expand: 0 });
  useEffect(() => {
    if (!editRequest || editRequest.seq === seenRequestSeq.current.edit) return;
    seenRequestSeq.current.edit = editRequest.seq;
    beginEdit({ row: editRequest.row, col: editRequest.col });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest]);
  useEffect(() => {
    if (!expandRequest || expandRequest.seq === seenRequestSeq.current.expand) return;
    seenRequestSeq.current.expand = expandRequest.seq;
    setEditing(null);
    setExpanded({ row: expandRequest.row, col: expandRequest.col });
  }, [expandRequest]);

  const commitEdit = (row: number, col: number, value: string) => {
    const original = rows[row]?.[col];
    setEditing(null);
    onCommitCell?.(row, col, value, original);
  };

  const copyValue = (value: unknown) => {
    void copyText(cellRawText(value))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => {});
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selected) {
      const value = getCellValue(selected.row, selected.col);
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
      if (editable && onCommitCell) beginEdit(selected);
      else setExpanded(selected);
      return;
    } else if (e.key === "F2" && editable && onCommitCell) {
      e.preventDefault();
      beginEdit(selected);
      return;
    } else if (e.key === "Delete" && editable && onDeleteRow) {
      e.preventDefault();
      if (!deletedSet.has(selected.row)) onDeleteRow(selected.row);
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

  const expandedValue = expanded ? getCellValue(expanded.row, expanded.col) : null;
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
                const isDeletedRow = deletedSet.has(ri);
                return (
                  <div
                    key={ri}
                    role="row"
                    data-testid="db-grid-row"
                    data-row={ri}
                    data-deleted={isDeletedRow ? "true" : undefined}
                    className={`absolute top-0 left-0 flex hover:bg-panel-2/45 ${
                      isDeletedRow ? "bg-red-500/10" : ""
                    }`}
                    style={{ height: ROW_H, width: Math.max(totalWidth, 1), transform: `translateY(${ri * ROW_H}px)` }}
                  >
                    {columns.map((_, ci) => {
                      const original = row?.[ci];
                      const pending = edits?.[cellEditKey(ri, ci)];
                      const value = pending ? pending.value : original;
                      const f = formatCell(value);
                      const isSelected = selected?.row === ri && selected?.col === ci;
                      const isEditing = editing?.row === ri && editing?.col === ci;
                      const isEdited = !!pending;
                      return (
                        <div
                          key={ci}
                          role="gridcell"
                          data-testid="db-grid-cell"
                          data-row={ri}
                          data-col={ci}
                          data-edited={isEdited ? "true" : undefined}
                          data-editing={isEditing ? "true" : undefined}
                          title={isEdited ? `${f.text}\n（已修改，未保存）` : f.text}
                          onClick={() => onSelect({ row: ri, col: ci })}
                          onDoubleClick={() => {
                            onSelect({ row: ri, col: ci });
                            if (isDeletedRow) return;
                            if (editable && onCommitCell && canEditValue(original)) {
                              beginEdit({ row: ri, col: ci });
                            } else {
                              setExpanded({ row: ri, col: ci });
                            }
                          }}
                          className={`relative flex shrink-0 cursor-default items-center overflow-hidden border-r border-b border-line/40 ${
                            isEditing ? "p-0" : "px-2"
                          } ${numericCols[ci] && !isEditing ? "justify-end tabular-nums" : ""} ${
                            isDeletedRow
                              ? "text-muted line-through"
                              : f.isNull && !isEditing
                                ? "italic text-muted/55"
                                : ""
                          } ${
                            !isDeletedRow && f.blob
                              ? "text-purple-400"
                              : !isDeletedRow && f.json
                                ? "text-sky-400"
                                : ""
                          } ${
                            isEdited && !isDeletedRow && !isSelected
                              ? "bg-amber-500/15 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.55)]"
                              : ""
                          } ${
                            isSelected
                              ? "bg-accent/15 text-ink shadow-[inset_0_0_0_1px_var(--color-accent)]"
                              : "text-ink"
                          }`}
                          style={{ width: widths[ci], height: ROW_H }}
                        >
                          {isEditing ? (
                            <CellEditor
                              initial={value === null ? "" : cellRawText(value)}
                              onCommit={(next) => commitEdit(ri, ci, next)}
                              onCancel={() => setEditing(null)}
                            />
                          ) : (
                            <span className="truncate">{f.text}</span>
                          )}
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
