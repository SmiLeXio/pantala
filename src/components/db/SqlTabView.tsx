import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert02Icon,
  Cancel01Icon,
  Clock01Icon,
  CommandLineIcon,
  HistoryIcon,
  PlayIcon,
  StopIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  classifySql,
  splitSqlStatements,
  statementAt,
  type SqlStatement,
} from "../../lib/dbSql";
import { useDbStore, type SqlDbTab } from "../../stores/db";
import { useWorkspace } from "../../stores/workspace";
import { DbKindBadge, DbReadOnlyIcon } from "./DbKindBadge";
import { ResultGrid, type CellPos } from "./ResultGrid";
import { SqlEditor, type SqlSelectionInfo } from "./SqlEditor";

const MIN_EDITOR_H = 96;
const MAX_EDITOR_H = 640;

interface ConfirmState {
  statements: SqlStatement[];
  missingWhere: SqlStatement[];
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

function ResultBody({
  tab,
  activeIndex,
}: {
  tab: SqlDbTab;
  activeIndex: number;
}) {
  const result = tab.results[activeIndex] ?? null;
  const settings = useWorkspace((s) => s.settings);
  const setDbStatus = useWorkspace((s) => s.setDbStatus);
  const [selected, setSelected] = useState<CellPos | null>(null);

  useEffect(() => {
    setSelected(null);
  }, [result?.id]);

  const gridVisible = !!(
    result &&
    result.ok &&
    result.result &&
    result.result.kind !== "write"
  );

  useEffect(() => {
    if (gridVisible) return;
    if (!result) {
      setDbStatus({
        left: tab.running ? "正在执行 SQL…" : "SQL 编辑器",
        right: tab.running ? "等待结果" : "Ctrl+Enter 运行当前语句",
      });
    } else if (!result.ok || !result.result) {
      setDbStatus({
        left:
          result.code === "DB.CANCELLED"
            ? `查询已取消 · 第 ${result.line} 行`
            : `执行失败 · 第 ${result.line} 行`,
        right: `${result.elapsedMs} ms`,
      });
    } else {
      setDbStatus({
        left: `影响 ${result.result.affectedRows ?? 0} 行 · ${result.result.elapsedMs} ms`,
        right: `写操作 · 第 ${result.line} 行`,
      });
    }
  }, [gridVisible, result, tab.running, setDbStatus]);

  if (!result) {
    if (tab.running) {
      return (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 text-[12px] text-muted"
          data-testid="db-sql-running"
        >
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
          正在执行…
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <UiIcon icon={CommandLineIcon} size={26} className="text-muted/45" />
        <p className="text-[12px] text-muted">输入 SQL 后点击「运行」或按 Ctrl+Enter</p>
        <p className="max-w-sm text-[11px] leading-relaxed text-muted/70">
          有选中内容时只运行选中部分；Ctrl+Shift+Enter 运行编辑器中的全部语句，结果会以多个标签页展示。
        </p>
      </div>
    );
  }

  if (!result.ok || !result.result) {
    const cancelled = result.code === "DB.CANCELLED";
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-3" data-testid="db-sql-error">
        <div
          className={`flex shrink-0 items-start gap-2 rounded-md border px-3 py-2 text-[12px] ${
            cancelled
              ? "border-line bg-panel-2/60 text-muted"
              : "border-red-500/40 bg-red-500/10 text-red-400"
          }`}
        >
          <UiIcon
            icon={Alert02Icon}
            size={15}
            className={`mt-0.5 shrink-0 ${cancelled ? "text-muted" : "text-red-400"}`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {cancelled ? "查询已取消" : "执行失败"}
              </span>
              <span className="text-[11px] opacity-80">第 {result.line} 行</span>
              {result.code && (
                <span className="rounded border border-current/30 px-1 font-mono text-[10px] opacity-80">
                  {result.code}
                </span>
              )}
            </div>
            <p
              className="mt-1 text-[12px] leading-relaxed break-words whitespace-pre-wrap select-text"
              data-testid="db-sql-error-message"
            >
              {result.error}
            </p>
          </div>
        </div>
        <div className="mt-2 shrink-0 rounded border border-line bg-bg/60 px-3 py-2">
          <div className="mb-1 text-[10px] text-muted">失败语句</div>
          <pre className="max-h-40 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted select-text">
            {result.sql}
          </pre>
        </div>
      </div>
    );
  }

  const res = result.result;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="db-sql-result">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel/40 px-3 py-1.5 text-[11px] text-muted">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {res.kind === "write" ? (
            <span className="flex items-center gap-1 text-emerald-400" data-testid="db-sql-summary">
              <UiIcon icon={Tick02Icon} size={13} />
              影响 {res.affectedRows ?? 0} 行 · {res.elapsedMs} ms
            </span>
          ) : (
            <span data-testid="db-sql-summary">
              返回 {res.rowCount} 行 · {res.elapsedMs} ms
            </span>
          )}
          {res.truncated && (
            <span
              data-testid="db-sql-truncated"
              className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-400"
            >
              结果已截断（上限 {settings.dbMaxRows} 行）
            </span>
          )}
          <span className="hidden truncate font-mono text-[10px] text-muted/70 md:inline">
            {result.sql.replace(/\s+/g, " ").slice(0, 80)}
          </span>
        </div>
        <span className="shrink-0 text-[10px] text-muted/70">第 {result.line} 行</span>
      </div>
      {res.kind === "write" ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
          data-testid="db-sql-write-done"
        >
          <UiIcon icon={Tick02Icon} size={26} className="text-emerald-400" />
          <p className="text-[13px] text-ink">语句执行成功</p>
          <p className="text-[12px] text-muted">
            影响 {res.affectedRows ?? 0} 行 · 耗时 {res.elapsedMs} ms
          </p>
        </div>
      ) : (
        <ResultGrid
          key={result.id}
          columns={res.columns}
          rows={res.rows}
          selected={selected}
          onSelect={setSelected}
          emptyText="查询没有返回数据"
          testId="db-sql-grid"
          footerNote={`${res.elapsedMs} ms · 第 ${result.line} 行`}
          onStatusChange={setDbStatus}
        />
      )}
    </div>
  );
}

export function SqlTabView({ tab }: { tab: SqlDbTab }) {
  const connections = useDbStore((s) => s.connections);
  const runSqlStatements = useDbStore((s) => s.runSqlStatements);
  const cancelSql = useDbStore((s) => s.cancelSql);
  const setSqlTabConnection = useDbStore((s) => s.setSqlTabConnection);
  const setSqlTabSql = useDbStore((s) => s.setSqlTabSql);
  const setSqlActiveResult = useDbStore((s) => s.setSqlActiveResult);
  const history = useDbStore((s) => s.history);
  const loadHistory = useDbStore((s) => s.loadHistory);
  const settings = useWorkspace((s) => s.settings);

  const [selection, setSelection] = useState<SqlSelectionInfo>({
    from: 0,
    to: 0,
    head: 0,
    empty: true,
  });
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editorHeight, setEditorHeight] = useState(210);
  const [historyConnOnly, setHistoryConnOnly] = useState(true);
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);

  const conn = connections.find((c) => c.id === tab.connectionId) ?? null;
  const activeIndex =
    tab.activeResult >= 0 && tab.activeResult < tab.results.length
      ? tab.activeResult
      : tab.results.length - 1;
  const writeBlocked = !settings.dbAllowWrite || !!conn?.readOnly;
  const options = useMemo(
    () => ({
      allowWrite: settings.dbAllowWrite,
      maxRows: settings.dbMaxRows,
      timeoutMs: settings.dbQueryTimeoutMs,
    }),
    [settings.dbAllowWrite, settings.dbMaxRows, settings.dbQueryTimeoutMs],
  );

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleRun = (scope: "current" | "all") => {
    if (tab.running) return;
    const text = tab.sql;
    let statements: SqlStatement[];
    if (scope === "all") {
      statements = splitSqlStatements(text);
    } else if (!selection.empty) {
      const selectedText = text.slice(selection.from, selection.to);
      const startLine = text.slice(0, selection.from).split("\n").length;
      statements = splitSqlStatements(selectedText, startLine);
    } else {
      const current = statementAt(text, selection.head);
      statements = current ? [current] : [];
    }
    if (statements.length === 0) return;
    const classified = statements.map((s) => ({ stmt: s, ...classifySql(s.sql) }));
    const writes = classified.filter((c) => c.write);
    if (writes.length > 0 && settings.dbAllowWrite && !conn?.readOnly) {
      setConfirm({
        statements,
        missingWhere: classified.filter((c) => c.missingWhere).map((c) => c.stmt),
      });
      return;
    }
    void runSqlStatements(tab.id, statements, options);
  };

  const confirmRun = () => {
    const pending = confirm;
    setConfirm(null);
    if (!pending) return;
    void runSqlStatements(tab.id, pending.statements, options);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragRef.current = { startY: e.clientY, startH: editorHeight };
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      setEditorHeight(
        Math.max(MIN_EDITOR_H, Math.min(MAX_EDITOR_H, drag.startH + ev.clientY - drag.startY)),
      );
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const historyEntries = useMemo(() => {
    const list = historyConnOnly
      ? history.filter((h) => h.connectionId === tab.connectionId)
      : history;
    return [...list].reverse();
  }, [history, historyConnOnly, tab.connectionId]);

  const resultTabs = tab.results.length > 1;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg" data-testid="db-sql-view">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel/60 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[11px] text-muted">连接</span>
          {conn && <DbKindBadge kind={conn.kind} className="h-[17px] w-[17px]" />}
          <select
            aria-label="SQL 标签连接"
            data-testid="db-sql-connection"
            disabled={tab.running}
            value={tab.connectionId}
            onChange={(e) => setSqlTabConnection(tab.id, e.target.value)}
            className="h-6 max-w-[190px] rounded border border-line bg-bg px-1.5 text-[11px] text-ink outline-none focus:border-accent/70 disabled:opacity-60"
          >
            {connections.length === 0 && <option value="">没有连接</option>}
            {!conn && connections.length > 0 && <option value="">请选择连接</option>}
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {writeBlocked && (
            <DbReadOnlyIcon
              testId="db-sql-readonly-badge"
              reason={
                conn?.readOnly
                  ? "该连接设置为只读，写操作会被拒绝"
                  : "全局默认只读，可在设置中开启「允许数据库写操作」"
              }
              className="h-[17px] w-[17px]"
            />
          )}
          <span className="hidden text-[10px] text-muted/70 lg:inline">
            上限 {settings.dbMaxRows} 行 · 超时 {Math.round(settings.dbQueryTimeoutMs / 1000)}s
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="db-sql-run"
            disabled={tab.running || !tab.connectionId}
            title="运行选中内容或光标所在语句 (Ctrl+Enter)"
            onClick={() => handleRun("current")}
            className="flex h-6 items-center gap-1 rounded bg-accent px-2 text-[11px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-40"
          >
            <UiIcon icon={PlayIcon} size={12} />
            运行
          </button>
          <button
            type="button"
            data-testid="db-sql-run-all"
            disabled={tab.running || !tab.connectionId}
            title="运行编辑器中的全部语句 (Ctrl+Shift+Enter)"
            onClick={() => handleRun("all")}
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <UiIcon icon={PlayIcon} size={11} />
            运行全部
          </button>
          <button
            type="button"
            data-testid="db-sql-cancel"
            disabled={!tab.running}
            title="取消正在执行的查询"
            onClick={() => cancelSql(tab.id)}
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:border-red-500/50 hover:bg-red-500/15 hover:text-red-400 disabled:opacity-40"
          >
            <UiIcon icon={StopIcon} size={12} />
            取消
          </button>
          <button
            type="button"
            data-testid="db-sql-history"
            title="查询历史"
            onClick={() => {
              setHistoryOpen(true);
              void loadHistory();
            }}
            className="flex h-6 items-center gap-1 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={HistoryIcon} size={12} />
            历史
          </button>
        </div>
      </div>

      <div
        className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-bg"
        style={{ height: editorHeight }}
      >
        <SqlEditor
          value={tab.sql}
          kind={conn?.kind}
          onChange={(next) => setSqlTabSql(tab.id, next)}
          onSelectionChange={setSelection}
          onRun={() => handleRun("current")}
          onRunAll={() => handleRun("all")}
        />
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整 SQL 编辑区高度"
        title="拖动调整编辑区高度"
        data-testid="db-sql-resizer"
        onPointerDown={startResize}
        className="h-1 shrink-0 cursor-row-resize bg-line/70 transition-colors hover:bg-accent/60"
      />

      {resultTabs && (
        <div
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-panel/40 px-2 py-1"
          role="tablist"
          aria-label="查询结果"
          data-testid="db-sql-result-tabs"
        >
          {tab.results.map((entry, idx) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={idx === activeIndex}
              data-testid="db-sql-result-tab"
              data-result-index={idx}
              data-result-ok={entry.ok ? "true" : "false"}
              onClick={() => setSqlActiveResult(tab.id, idx)}
              className={`flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] ${
                idx === activeIndex
                  ? "bg-panel-2 text-ink"
                  : "text-muted hover:bg-panel-2/60 hover:text-ink"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  entry.ok ? "bg-emerald-400" : entry.code === "DB.CANCELLED" ? "bg-muted" : "bg-red-400"
                }`}
              />
              结果 {idx + 1}
              <span className="font-mono text-[9px] opacity-60">L{entry.line}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <ResultBody tab={tab} activeIndex={activeIndex} />
      </div>

      {confirm && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-black/45"
          onMouseDown={() => setConfirm(null)}
          data-testid="db-write-confirm-modal"
        >
          <div
            className="flex max-h-[80vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
              <UiIcon icon={Alert02Icon} size={16} className="text-amber-400" />
              <span className="text-[13px] font-medium text-ink">
                确认执行{confirm.statements.length > 1 ? ` ${confirm.statements.length} 条` : "写"}语句？
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
              <p className="text-[12px] leading-relaxed text-muted">
                以下语句包含写操作，将修改数据库中的数据或结构。请确认目标连接与语句无误后再执行。
              </p>
              {confirm.missingWhere.length > 0 && (
                <div
                  data-testid="db-missing-where-warning"
                  className="rounded-md border border-red-500/50 bg-red-500/10 px-3 py-2 text-[12px] leading-relaxed text-red-400"
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    <UiIcon icon={Alert02Icon} size={14} />
                    警告：UPDATE / DELETE 语句没有 WHERE 条件，可能会影响整张表！
                  </div>
                  <ul className="mt-1.5 space-y-1">
                    {confirm.missingWhere.map((s, i) => (
                      <li key={i} className="font-mono text-[11px] break-all whitespace-pre-wrap select-text">
                        第 {s.line} 行：{s.sql.trim()}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="rounded-md border border-line bg-bg/70">
                <div className="border-b border-line px-2.5 py-1 text-[10px] text-muted">
                  即将执行的语句
                </div>
                <div className="max-h-56 space-y-2 overflow-auto px-2.5 py-2">
                  {confirm.statements.map((s, i) => {
                    const cls = classifySql(s.sql);
                    return (
                      <div key={i}>
                        <div className="mb-0.5 flex items-center gap-2 text-[10px] text-muted">
                          <span>第 {s.line} 行</span>
                          {cls.write && (
                            <span className="rounded border border-amber-500/40 px-1 text-[9px] text-amber-400">
                              写操作
                            </span>
                          )}
                          {cls.missingWhere && (
                            <span className="rounded border border-red-500/50 px-1 text-[9px] text-red-400">
                              无 WHERE
                            </span>
                          )}
                        </div>
                        <pre className="font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-ink select-text">
                          {s.sql.trim()}
                        </pre>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
              <button
                type="button"
                data-testid="db-write-cancel"
                onClick={() => setConfirm(null)}
                className="rounded border border-line px-3 py-1 text-[12px] text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="db-confirm-write"
                onClick={confirmRun}
                className={`rounded px-3 py-1 text-[12px] font-medium text-white ${
                  confirm.missingWhere.length > 0
                    ? "bg-red-500 hover:bg-red-400"
                    : "bg-amber-500 hover:bg-amber-400"
                }`}
              >
                {confirm.missingWhere.length > 0 ? "仍然执行" : "确认执行"}
              </button>
            </div>
          </div>
        </div>
      )}

      {historyOpen && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-black/45"
          onMouseDown={() => setHistoryOpen(false)}
          data-testid="db-history-modal"
        >
          <div
            className="flex max-h-[78vh] w-[680px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="flex items-center gap-2">
                <UiIcon icon={HistoryIcon} size={15} className="text-muted" />
                <span className="text-[13px] font-medium text-ink">查询历史</span>
                <span className="text-[11px] text-muted">（每条连接保留最近 200 条）</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={historyConnOnly}
                    onChange={(e) => setHistoryConnOnly(e.target.checked)}
                  />
                  仅当前连接
                </label>
                <button
                  type="button"
                  aria-label="关闭查询历史"
                  onClick={() => setHistoryOpen(false)}
                  className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
                >
                  <UiIcon icon={Cancel01Icon} size={13} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2" data-testid="db-history-list">
              {historyEntries.length === 0 && (
                <div className="py-10 text-center text-[12px] text-muted">
                  还没有查询历史。执行 SQL 后会自动记录在这里。
                </div>
              )}
              {historyEntries.map((entry) => (
                <div
                  key={entry.id}
                  data-testid="db-history-item"
                  data-history-ok={entry.ok ? "true" : "false"}
                  className="group mb-1.5 rounded-md border border-line/70 bg-bg/50 px-3 py-2 hover:border-line hover:bg-panel/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-[10px] text-muted">
                      <span
                        className={`rounded px-1 ${
                          entry.ok
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-red-500/15 text-red-400"
                        }`}
                      >
                        {entry.ok ? "成功" : "失败"}
                      </span>
                      <span className="flex items-center gap-1">
                        <UiIcon icon={Clock01Icon} size={10} />
                        {formatTime(entry.executedAt)}
                      </span>
                      <span>{entry.elapsedMs} ms</span>
                      {entry.rowCount != null && <span>{entry.rowCount} 行</span>}
                    </div>
                    <button
                      type="button"
                      data-testid="db-history-use"
                      onClick={() => {
                        setSqlTabSql(tab.id, entry.sql);
                        setHistoryOpen(false);
                      }}
                      className="shrink-0 rounded border border-line px-2 py-0.5 text-[10px] text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-panel hover:text-ink"
                    >
                      填入编辑器
                    </button>
                  </div>
                  <pre className="mt-1 max-h-20 overflow-auto font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-ink select-text">
                    {entry.sql}
                  </pre>
                  {entry.error && (
                    <p className="mt-1 text-[10px] break-all text-red-400">{entry.error}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
