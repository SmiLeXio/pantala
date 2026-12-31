import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Copy01Icon,
  DeleteRowIcon,
  EyeIcon,
  FilterIcon,
  FloppyDiskIcon,
  MinusIcon,
  PencilEdit02Icon,
  Refresh01Icon,
  RestoreBinIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  cellEditKey,
  useDbStore,
  type DataDbTab,
} from "../../stores/db";
import { useWorkspace } from "../../stores/workspace";
import { cellRawText } from "../../lib/dbSql";
import { copyText, formatError } from "../../lib/tauri";
import { DbReadOnlyIcon } from "./DbKindBadge";
import { ResultGrid, type CellPos, type CellRequest } from "./ResultGrid";

function canEditCellValue(value: unknown): boolean {
  return value === null || value === undefined || typeof value !== "object";
}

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
  const setTableCell = useDbStore((s) => s.setTableCell);
  const clearTableCell = useDbStore((s) => s.clearTableCell);
  const deleteTableRow = useDbStore((s) => s.deleteTableRow);
  const restoreTableRow = useDbStore((s) => s.restoreTableRow);
  const clearTableEdits = useDbStore((s) => s.clearTableEdits);
  const saveTableChanges = useDbStore((s) => s.saveTableChanges);
  const connection = useDbStore(
    (s) => s.connections.find((c) => c.id === tab.connectionId) ?? null,
  );
  const allowWrite = useWorkspace((s) => s.settings.dbAllowWrite);
  const setDbStatus = useWorkspace((s) => s.setDbStatus);

  const columns = tab.data?.columns ?? [];
  const rows = tab.data?.rows ?? [];
  const edits = tab.edits;
  const deletedRows = tab.deletedRows;
  const editCount = Object.keys(edits).length;
  const pendingCount = editCount + deletedRows.length;
  const hasPending = pendingCount > 0;

  const connectionReadOnly = connection?.readOnly ?? false;
  const pkMissing = !!tab.data && tab.data.primaryKeys.length === 0;
  const canEdit = !!tab.data && allowWrite && !connectionReadOnly && !pkMissing;
  const readOnlyReason = connectionReadOnly
    ? "只读连接：仅支持查看与复制"
    : !allowWrite
      ? "全局只读模式：可在设置中开启「允许数据库写操作」后编辑"
      : pkMissing
        ? "该表没有主键，无法安全编辑或删除行"
        : null;

  const [selected, setSelected] = useState<CellPos | null>(null);
  const [filterCol, setFilterCol] = useState<string>(tab.filterColumn ?? "");
  const [filterText, setFilterText] = useState(tab.filterValue);
  const [jumpPage, setJumpPage] = useState(String(tab.page + 1));
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [menu, setMenu] = useState<GridMenu | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [editRequest, setEditRequest] = useState<CellRequest | null>(null);
  const [expandRequest, setExpandRequest] = useState<CellRequest | null>(null);
  const requestSeq = useRef(0);
  const nextRequest = (row: number, col: number): CellRequest => {
    requestSeq.current += 1;
    return { row, col, seq: requestSeq.current };
  };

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
    setEditRequest(null);
    setExpandRequest(null);
    setActionError(null);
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
    if (!column || hasPending || tab.saving) return;
    setTableFilter(tab.id, column, filterText);
  };

  const clearFilter = () => {
    if (hasPending || tab.saving) return;
    setFilterText("");
    setFilterCol(columns[0]?.name ?? "");
    setTableFilter(tab.id, null, "");
  };

  const copyCell = (row: number, col: number) => {
    const pending = edits[cellEditKey(row, col)];
    const value = pending ? pending.value : rows[row]?.[col];
    if (value === undefined) return;
    void copyText(cellRawText(value))
      .then(() => setNotice("已复制单元格内容"))
      .catch((err) => setNotice(formatError(err)));
  };

  const handleSave = async () => {
    if (tab.saving || !hasPending) return;
    setActionError(null);
    setNotice(null);
    try {
      const res = await saveTableChanges(tab.id, allowWrite);
      setNotice(
        `已保存：更新 ${res.updatedCells} 个单元格（${res.updatedRows} 行），删除 ${res.deletedRows} 行 · ${res.elapsedMs} ms`,
      );
    } catch (err) {
      setActionError(formatError(err));
    }
  };

  const handleCancelChanges = () => {
    if (tab.saving) return;
    setActionError(null);
    setNotice(null);
    clearTableEdits(tab.id);
  };

  const handleToggleDeleteRow = () => {
    if (!selected || !canEdit || tab.saving) return;
    setActionError(null);
    if (tab.deletedRows.includes(selected.row)) restoreTableRow(tab.id, selected.row);
    else deleteTableRow(tab.id, selected.row);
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
    const rowDeleted = deletedRows.includes(row);
    const original = rows[row]?.[col];
    const editableCell = canEdit && !rowDeleted && !tab.saving && canEditCellValue(original);
    const hasCellEdit = !!edits[cellEditKey(row, col)];
    let itemCount = 1;
    if (canEdit && !tab.saving) {
      itemCount += 1; // view full value
      if (editableCell) itemCount += 2; // edit + set NULL
      if (hasCellEdit) itemCount += 1; // discard cell edit
      itemCount += 1; // delete / restore row
    }
    const menuW = 196;
    const menuH = itemCount * 32 + 12;
    setMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8)),
      row,
      col,
    });
  };

  const submitJump = () => {
    if (hasPending || tab.saving) return;
    const n = Number.parseInt(jumpPage, 10);
    if (!Number.isFinite(n) || n < 1) {
      setJumpPage(String(tab.page + 1));
      return;
    }
    setTablePage(tab.id, n - 1);
  };

  const selectedRowDeleted =
    selected !== null && deletedRows.includes(selected.row);

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-bg"
      data-testid="db-data-view"
      data-editable={canEdit ? "true" : "false"}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="truncate text-[13px] font-medium text-ink"
            data-testid="db-data-title"
            title={canEdit ? "双击单元格编辑，修改后点击保存" : readOnlyReason ?? undefined}
          >
            {tab.schema}.{tab.table}
          </span>
          <DbReadOnlyIcon
            testId="db-data-readonly-icon"
            readOnly={readOnlyReason !== null}
            reason={readOnlyReason ?? "可编辑"}
            className="h-[15px] w-[15px]"
          />
          {hasPending && (
            <span
              data-testid="db-pending-summary"
              className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400"
            >
              未保存 {pendingCount} 项
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canEdit && (
            <>
              <button
                type="button"
                aria-label="保存更改"
                title="保存更改到数据库（单个事务执行）"
                data-testid="db-save-changes"
                disabled={!hasPending || tab.saving}
                onClick={() => void handleSave()}
                className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <UiIcon
                  icon={FloppyDiskIcon}
                  size={12}
                  className="text-emerald-400"
                />
                {tab.saving ? "保存中…" : "保存"}
              </button>
              <button
                type="button"
                aria-label="取消未保存更改"
                title="取消所有未保存的修改"
                data-testid="db-cancel-changes"
                disabled={!hasPending || tab.saving}
                onClick={handleCancelChanges}
                className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <UiIcon icon={Cancel01Icon} size={12} />
                取消
              </button>
              <button
                type="button"
                aria-label={selectedRowDeleted ? "恢复选中行" : "删除选中行"}
                title={
                  !selected
                    ? "先选中要删除的行"
                    : selectedRowDeleted
                      ? "恢复该行（取消删除标记）"
                      : "标记删除选中行，点击保存后生效"
                }
                data-testid="db-delete-row"
                disabled={!selected || tab.saving}
                onClick={handleToggleDeleteRow}
                className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <UiIcon
                  icon={selectedRowDeleted ? RestoreBinIcon : DeleteRowIcon}
                  size={12}
                  className={selectedRowDeleted ? "text-emerald-400" : "text-red-400"}
                />
                {selectedRowDeleted ? "恢复行" : "删除行"}
              </button>
              <span className="mx-0.5 h-4 w-px bg-line" />
            </>
          )}
          <button
            type="button"
            aria-label="刷新表数据"
            title={hasPending ? "请先保存或取消更改" : "刷新当前页"}
            data-testid="db-refresh-data"
            disabled={hasPending || tab.saving}
            onClick={() => void loadTableData(tab.id)}
            className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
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
            disabled={hasPending || tab.saving}
            onClick={applyFilter}
            className="h-6 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
          >
            过滤
          </button>
          {(tab.filterValue || filterText) && (
            <button
              type="button"
              data-testid="db-filter-clear"
              disabled={hasPending || tab.saving}
              onClick={clearFilter}
              className="h-6 rounded px-1.5 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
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
            disabled={tab.page <= 0 || tab.loading || hasPending || tab.saving}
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
            disabled={tab.loading || !tab.data?.hasMore || hasPending || tab.saving}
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
            disabled={hasPending || tab.saving}
            value={jumpPage}
            onChange={(e) => setJumpPage(e.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitJump();
            }}
            className="h-6 w-12 rounded border border-line bg-bg px-1.5 text-center text-[11px] text-ink outline-none focus:border-accent/70 disabled:opacity-35"
          />
          <button
            type="button"
            data-testid="db-page-go"
            disabled={hasPending || tab.saving}
            onClick={submitJump}
            className="h-6 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
          >
            跳转
          </button>
        </div>
      </div>

      {tab.error && (
        <div
          data-testid="db-data-error"
          className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[11px] break-all text-red-400"
        >
          {tab.error}
          <button
            type="button"
            onClick={() => void loadTableData(tab.id)}
            className="ml-2 underline hover:text-red-300"
          >
            重试
          </button>
        </div>
      )}
      {actionError && (
        <div
          data-testid="db-save-error"
          className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[11px] break-all text-red-400"
        >
          {actionError}
        </div>
      )}
      {notice && (
        <div
          data-testid="db-data-notice"
          className="shrink-0 border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] break-all text-emerald-400"
        >
          {notice}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col" onContextMenu={openGridMenu}>
        {(tab.loading || tab.saving) && (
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
            onSort={
              hasPending || tab.saving
                ? undefined
                : (column) => setTableSort(tab.id, column)
            }
            emptyText="这一页没有数据"
            testId="db-data-grid"
            footerNote={`第 ${tab.page + 1} 页 · 每页 ${tab.pageSize} 行 · ${tab.data.elapsedMs} ms${
              tab.data.hasMore ? " · 还有更多" : " · 已到末尾"
            }${canEdit ? " · 双击单元格编辑" : ""}`}
            onStatusChange={setDbStatus}
            editable={canEdit && !tab.saving}
            edits={edits}
            deletedRows={deletedRows}
            onCommitCell={(row, col, value, original) =>
              setTableCell(tab.id, row, col, value, original)
            }
            onDeleteRow={
              canEdit && !tab.saving
                ? (row) => {
                    setActionError(null);
                    deleteTableRow(tab.id, row);
                  }
                : undefined
            }
            editRequest={editRequest}
            expandRequest={expandRequest}
          />
        )}
      </div>

      {menu && (() => {
        const row = menu.row;
        const col = menu.col;
        const rowDeleted = deletedRows.includes(row);
        const original = rows[row]?.[col];
        const hasCellEdit = !!edits[cellEditKey(row, col)];
        const editableCell =
          canEdit && !rowDeleted && !tab.saving && canEditCellValue(original);
        return (
          <div
            ref={menuRef}
            role="menu"
            aria-label="表格操作"
            data-testid="db-grid-context-menu"
            style={{ left: menu.x, top: menu.y }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[97] w-48 overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-[12px] shadow-2xl"
          >
            <button
              type="button"
              role="menuitem"
              data-testid="db-ctx-copy"
              disabled={rows[row]?.[col] === undefined && !hasCellEdit}
              onClick={() => {
                copyCell(row, col);
                setMenu(null);
              }}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <UiIcon icon={Copy01Icon} size={13} className="shrink-0 text-muted" />
              复制单元格
            </button>
            {canEdit && !tab.saving && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="db-ctx-view"
                  onClick={() => {
                    setExpandRequest(nextRequest(row, col));
                    setMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
                >
                  <UiIcon icon={EyeIcon} size={13} className="shrink-0 text-muted" />
                  查看完整值
                </button>
                {editableCell && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="db-ctx-edit"
                      onClick={() => {
                        setEditRequest(nextRequest(row, col));
                        setMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
                    >
                      <UiIcon
                        icon={PencilEdit02Icon}
                        size={13}
                        className="shrink-0 text-muted"
                      />
                      编辑单元格
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="db-ctx-set-null"
                      disabled={original === null && !hasCellEdit}
                      onClick={() => {
                        setActionError(null);
                        setTableCell(tab.id, row, col, null, original);
                        setMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      <UiIcon icon={MinusIcon} size={13} className="shrink-0 text-muted" />
                      设为 NULL
                    </button>
                  </>
                )}
                {hasCellEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-ctx-undo-edit"
                    onClick={() => {
                      clearTableCell(tab.id, row, col);
                      setMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
                  >
                    <UiIcon icon={Cancel01Icon} size={13} className="shrink-0 text-muted" />
                    撤销单元格修改
                  </button>
                )}
                <div className="my-1 h-px bg-line" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid={rowDeleted ? "db-ctx-restore-row" : "db-ctx-delete-row"}
                  onClick={() => {
                    setActionError(null);
                    if (rowDeleted) restoreTableRow(tab.id, row);
                    else deleteTableRow(tab.id, row);
                    setMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
                >
                  <UiIcon
                    icon={rowDeleted ? RestoreBinIcon : DeleteRowIcon}
                    size={13}
                    className={`shrink-0 ${rowDeleted ? "text-emerald-400" : "text-red-400"}`}
                  />
                  {rowDeleted ? "恢复该行" : "删除行"}
                </button>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
}
