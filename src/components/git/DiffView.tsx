import { useEffect, useMemo, useRef, useState } from "react";

import {
  buildHunkPatch,
  buildSplitRows,
  parsePatch,
  type DiffHunk,
  type DiffLine,
  type ParsedPatch,
} from "../../lib/diff";
import { gotoLineInPane } from "../../lib/editorStates";
import { highlightLines } from "../../lib/highlight";
import { gitDiff, gitFilePair, type GitFilePair } from "../../lib/tauri";
import { useResolvedDark } from "../../lib/theme";
import { baseName, dirName, useGit, type GitDiffTarget } from "../../stores/git";
import { useWorkspace } from "../../stores/workspace";
import { DiffCodeMirror, diffLineSets } from "./EditableDiff";

const MODE_LABEL: Record<string, string> = {
  staged: "已暂存",
  unstaged: "未暂存",
  untracked: "未跟踪",
  conflict: "冲突",
  commit: "提交",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface LoadedDiff {
  target: GitDiffTarget;
  patch: string;
  parsed: ParsedPatch;
  pair: GitFilePair;
  oldHl: string[] | null;
  newHl: string[] | null;
}

function lineHtml(line: DiffLine, side: "old" | "new", loaded: LoadedDiff): string {
  const no = side === "old" ? line.oldNo : line.newNo;
  const hl = side === "old" ? loaded.oldHl : loaded.newHl;
  if (no !== null && hl && no - 1 >= 0 && no - 1 < hl.length) {
    return hl[no - 1] || " ";
  }
  return escapeHtml(line.text) || " ";
}

function LineCell({
  line,
  side,
  loaded,
  sign,
  className,
}: {
  line: DiffLine | null;
  side: "old" | "new";
  loaded: LoadedDiff;
  sign: string;
  className?: string;
}) {
  if (!line) {
    return (
      <div
        className={`flex min-h-5 min-w-0 flex-1 items-start font-mono text-[12px] leading-5 ${className ?? ""}`}
      >
        <span className="w-11 shrink-0 select-none pr-2 text-right text-muted/50"> </span>
        <span className="w-4 shrink-0 select-none text-center text-muted/50"> </span>
        <span className="min-w-0 flex-1 whitespace-pre pl-1"> </span>
      </div>
    );
  }
  const no = side === "old" ? line.oldNo : line.newNo;
  return (
    <div
      className={`flex min-h-5 min-w-0 flex-1 items-start font-mono text-[12px] leading-5 ${className ?? ""}`}
    >
      <span className="w-11 shrink-0 select-none pr-2 text-right text-[11px] text-muted/70">
        {no ?? ""}
      </span>
      <span
        className={`w-4 shrink-0 select-none text-center ${
          line.kind === "add"
            ? "text-emerald-400"
            : line.kind === "del"
              ? "text-red-400"
              : "text-muted/50"
        }`}
      >
        {sign}
      </span>
      <span
        className="min-w-0 flex-1 whitespace-pre pl-1"
        // Highlight helper escapes all source text before wrapping it in spans.
        dangerouslySetInnerHTML={{ __html: lineHtml(line, side, loaded) }}
      />
    </div>
  );
}

function IconButton({
  label,
  title,
  onClick,
  disabled,
  pressed,
  active,
  danger,
  children,
}: {
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-6 w-6 items-center justify-center rounded disabled:opacity-40 ${
        active
          ? "bg-panel-2 text-ink"
          : danger
            ? "text-muted hover:bg-panel-2 hover:text-red-400"
            : "text-muted hover:bg-panel-2 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function HunkHeader({
  hunk,
  index,
  mode,
  busy,
  onStage,
  onDiscard,
  onOpenEdit,
  showOpenEdit,
}: {
  hunk: DiffHunk;
  index: number;
  mode: GitDiffTarget["mode"];
  busy: string | null;
  onStage: (index: number) => void;
  onDiscard: (index: number) => void;
  onOpenEdit: (hunk: DiffHunk) => void;
  showOpenEdit: boolean;
}) {
  const actionClass =
    "flex h-5 w-5 items-center justify-center rounded text-current opacity-80 hover:bg-black/20 hover:opacity-100 disabled:opacity-40";
  return (
    <div className="diff-hunk-header flex items-center gap-2 px-3 py-0.5 font-mono text-[11px]">
      <span className="whitespace-nowrap">{hunk.header}</span>
      <span className="flex shrink-0 items-center gap-0.5 font-sans">
        {mode === "unstaged" && (
          <>
            <button
              type="button"
              aria-label={`暂存此块 ${index + 1}`}
              title="暂存此块到暂存区"
              disabled={!!busy}
              onClick={() => onStage(index)}
              className={actionClass}
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M8 3v10M3.5 8.5L8 13l4.5-4.5" />
              </svg>
            </button>
            <button
              type="button"
              aria-label={`丢弃此块 ${index + 1}`}
              title="丢弃此块的工作区更改"
              disabled={!!busy}
              onClick={() => onDiscard(index)}
              className={actionClass}
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2" />
                <path d="M3.2 2.8v2.7h2.7" />
              </svg>
            </button>
          </>
        )}
        {mode === "staged" && (
          <button
            type="button"
            aria-label={`取消暂存此块 ${index + 1}`}
            title="取消暂存此块"
            disabled={!!busy}
            onClick={() => onStage(index)}
            className={actionClass}
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M3 8h10" />
            </svg>
          </button>
        )}
        {showOpenEdit && (
          <button
            type="button"
            aria-label={`打开编辑 ${index + 1}`}
            title="在编辑器中打开此块"
            onClick={() => onOpenEdit(hunk)}
            className={actionClass}
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M9.5 2.5h4v4M13.5 2.5L7 9" />
              <path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
            </svg>
          </button>
        )}
      </span>
    </div>
  );
}

export interface DiffViewProps {
  embedded?: boolean;
  targetOverride?: GitDiffTarget | null;
  onClose?: () => void;
  showOpenEdit?: boolean;
}

export function DiffView({ embedded = false, targetOverride, onClose, showOpenEdit = false }: DiffViewProps = {}) {
  const storeTarget = useGit((s) => s.diffView);
  const target = targetOverride !== undefined ? targetOverride : storeTarget;
  const closeDiff = useGit((s) => s.closeDiff);
  const diffVersion = useGit((s) => s.diffVersion);
  const busy = useGit((s) => s.busy);
  const theme = useWorkspace((s) => s.settings.theme);
  const dark = useResolvedDark(theme);

  const [split, setSplit] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [editDirty, setEditDirty] = useState(false);
  const [loaded, setLoaded] = useState<LoadedDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingHunk, setPendingHunk] = useState<number | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const lastKeyRef = useRef<string | null>(null);

  const close = () => {
    if (onClose) onClose();
    else closeDiff();
  };

  useEffect(() => {
    if (!target) {
      lastKeyRef.current = null;
      setLoaded(null);
      setEditing(false);
      return;
    }
    const key = `${target.repo}\0${target.path}\0${target.mode}\0${target.rev ?? ""}`;
    // A refresh for the same file (e.g. a duplicate watcher refresh right after
    // saving) must not blank the current diff or reset split / edit / confirm
    // state; reload silently and swap in the new result.
    const sameTarget = lastKeyRef.current === key;
    lastKeyRef.current = key;
    let cancelled = false;
    if (!sameTarget) {
      setLoading(true);
      setError(null);
      setLoaded(null);
      setEditing(false);
      setEditDirty(false);
      setPendingHunk(null);
    }
    (async () => {
      try {
        const [patch, pair] = await Promise.all([
          gitDiff(target.repo, target.path, target.mode, target.rev),
          gitFilePair(target.repo, target.path, target.mode, target.rev),
        ]);
        const parsed = parsePatch(patch);
        const [oldHl, newHl] = await Promise.all([
          highlightLines(pair.old, target.path),
          highlightLines(pair.new, target.path),
        ]);
        if (cancelled) return;
        setError(null);
        setLoaded({ target, patch, parsed, pair, oldHl, newHl });
      } catch (err) {
        if (cancelled) return;
        setError(
          err && typeof err === "object" && "message" in err
            ? String((err as { message: string }).message) +
                ((err as { detail?: string }).detail
                  ? `（${(err as { detail?: string }).detail}）`
                  : "")
            : String(err),
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target, diffVersion, retrySeq]);

  useEffect(() => {
    if (!target || embedded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeDiff();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, embedded, closeDiff]);

  const splitRows = useMemo(() => {
    if (!loaded) return [];
    return loaded.parsed.hunks.map((h) => ({ header: h.header, rows: buildSplitRows(h) }));
  }, [loaded]);

  const lineSets = useMemo(() => {
    if (!loaded) return { oldDel: new Set<number>(), newAdd: new Set<number>() };
    return diffLineSets(loaded.parsed);
  }, [loaded]);

  if (!target) return null;
  const name = baseName(target.path);
  const dir = dirName(target.path);
  const canEdit =
    target.mode === "unstaged" || target.mode === "untracked" || target.mode === "conflict";
  const canOpenEdit = target.mode !== "commit";
  const editingNow = editing && canEdit && !!loaded;
  const isBinary = !!loaded?.parsed.binary;

  const handleStage = (hi: number) => {
    if (!loaded) return;
    const patch = buildHunkPatch(loaded.parsed, hi);
    if (target.mode === "staged") {
      void useGit
        .getState()
        .applyHunk(target, patch, true, true, "已取消暂存所选更改");
    } else if (target.mode === "unstaged") {
      void useGit.getState().applyHunk(target, patch, true, false, "已暂存所选更改");
    }
  };

  const confirmDiscardHunk = () => {
    if (!loaded || pendingHunk === null) return;
    const hi = pendingHunk;
    setPendingHunk(null);
    const patch = buildHunkPatch(loaded.parsed, hi);
    void useGit.getState().applyHunk(target, patch, false, true, "已丢弃所选更改");
  };

  const openAtHunk = async (hunk: DiffHunk) => {
    const firstAdd = hunk.lines.find((l) => l.kind === "add" && l.newNo !== null);
    const firstDel = hunk.lines.find((l) => l.kind === "del" && l.oldNo !== null);
    const line = Math.max(
      1,
      firstAdd?.newNo ?? firstDel?.oldNo ?? hunk.newStart ?? hunk.oldStart ?? 1,
    );
    await useWorkspace.getState().openFile(target.absPath);
    const pane = useWorkspace.getState().activePane;
    let attempts = 0;
    const focus = () => {
      if (gotoLineInPane(pane, line, 1)) return;
      attempts += 1;
      if (attempts <= 40) requestAnimationFrame(focus);
    };
    requestAnimationFrame(focus);
    close();
  };

  const toggleEditing = () => {
    if (!loaded) return;
    if (editing) {
      setEditing(false);
      setEditDirty(false);
    } else {
      setEditText(loaded.pair.new);
      setEditDirty(false);
      setEditing(true);
    }
  };

  const saveEdits = async () => {
    if (!loaded || !target) return;
    const ok = await useGit.getState().saveWorktreeFile(target, editText);
    if (ok) {
      setEditing(false);
      setEditDirty(false);
    }
  };

  const rootClass = embedded
    ? "relative flex h-full min-w-0 flex-1 flex-col bg-bg"
    : "absolute inset-0 z-30 flex flex-col bg-bg";

  return (
    <div
      className={rootClass}
      data-testid="diff-view"
      role={embedded ? "region" : "dialog"}
      aria-label="差异视图"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <span className="shrink-0 text-[11px] font-semibold tracking-wider text-muted uppercase">
          差异
        </span>
        <span className="min-w-0 truncate text-[13px] text-ink">
          {name}
          {dir && <span className="ml-2 text-[11px] text-muted">{dir}</span>}
        </span>
        <span className="shrink-0 rounded bg-panel-2 px-1.5 py-0.5 text-[10px] text-muted">
          {MODE_LABEL[target.mode] ?? target.mode}
          {target.mode === "commit" && target.rev ? ` ${target.rev.slice(0, 7)}` : ""}
        </span>
        {target.title && (
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={target.title}>
            {target.title}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton
            label="统一视图"
            title="统一视图"
            pressed={!split}
            active={!split && !editingNow}
            onClick={() => {
              setSplit(false);
              if (editing) setEditing(false);
            }}
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
            </svg>
          </IconButton>
          <IconButton
            label="并排视图"
            title="并排视图"
            pressed={split}
            active={split && !editingNow}
            onClick={() => setSplit(true)}
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
              <path d="M8 2.5v11" />
            </svg>
          </IconButton>
          {canEdit && (
            <IconButton
              label="编辑工作区文件"
              title={editing ? "退出编辑模式" : "编辑工作区文件（右侧可改）"}
              pressed={editing}
              active={editing}
              disabled={!loaded || isBinary || !!busy}
              onClick={toggleEditing}
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M11.3 2.3l2.4 2.4L5.2 13.2l-3.1.7.7-3.1z" />
              </svg>
            </IconButton>
          )}
          {editingNow && (
            <IconButton
              label="保存工作区修改"
              title="保存工作区修改"
              disabled={!editDirty || !!busy}
              onClick={() => void saveEdits()}
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M8 2.5v7M5.2 6.8L8 9.6l2.8-2.8M2.8 12.8h10.4" />
              </svg>
            </IconButton>
          )}
          <IconButton label="关闭差异" title="关闭差异 (Esc)" onClick={close}>
            <svg viewBox="0 0 16 16" className="ml-0.5 h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </IconButton>
        </div>
      </div>

      <div
        className={
          editingNow
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "min-h-0 flex-1 overflow-auto"
        }
      >
        {loading && <div className="p-4 text-[13px] text-muted">正在加载差异…</div>}
        {error && (
          <div className="flex flex-col items-start gap-2 p-4 text-[13px] text-red-400">
            <span>{error}</span>
            <button
              type="button"
              aria-label="重试加载差异"
              onClick={() => {
                setError(null);
                setLoading(true);
                setRetrySeq((n) => n + 1);
              }}
              className="rounded border border-line px-2.5 py-1 text-xs text-muted hover:bg-panel hover:text-ink"
            >
              重试
            </button>
          </div>
        )}
        {!loading && !error && loaded && (
          <>
            {loaded.parsed.binary ? (
              <div className="p-4 text-[13px] text-muted">二进制文件，无法显示文本差异。</div>
            ) : editingNow ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex shrink-0 items-center gap-3 border-b border-line/60 bg-panel/50 px-3 py-1 text-[11px] text-muted">
                  <span className="truncate" title={loaded.pair.oldLabel}>
                    旧：{loaded.pair.oldLabel}
                  </span>
                  <span className="truncate" title={loaded.pair.newLabel}>
                    新：{loaded.pair.newLabel}（右侧可编辑）
                  </span>
                </div>
                <div className="flex min-h-0 flex-1">
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-line">
                    <div className="flex h-6 shrink-0 items-center border-b border-line bg-panel px-3 text-[11px] text-muted">
                      旧 · 只读
                    </div>
                    <div className="min-h-0 flex-1">
                      <DiffCodeMirror
                        key={`old-${target.path}`}
                        initialValue={loaded.pair.old}
                        path={target.path}
                        dark={dark}
                        readOnly
                        lineClass="diff-del"
                        lines={lineSets.oldDel}
                        testId="diff-edit-old"
                      />
                    </div>
                  </div>
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                    <div className="flex h-6 shrink-0 items-center justify-between border-b border-line bg-panel px-3 text-[11px] text-muted">
                      <span>新 · 可编辑</span>
                      {editDirty && <span className="text-accent-2">已修改，未保存</span>}
                    </div>
                    <div className="min-h-0 flex-1">
                      <DiffCodeMirror
                        key={`new-${target.path}`}
                        initialValue={loaded.pair.new}
                        path={target.path}
                        dark={dark}
                        lineClass="diff-add"
                        lines={lineSets.newAdd}
                        testId="diff-edit-new"
                        onChange={(text) => {
                          setEditText(text);
                          setEditDirty(true);
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : loaded.parsed.hunks.length === 0 ? (
              <div className="p-4 text-[13px] text-muted">
                {loaded.patch.trim()
                  ? "没有可显示的文本差异（可能只是文件模式或元数据变化）。"
                  : "没有差异。"}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 border-b border-line/60 bg-panel/50 px-3 py-1 text-[11px] text-muted">
                  <span className="truncate" title={loaded.pair.oldLabel}>
                    旧：{loaded.pair.oldLabel}
                  </span>
                  <span className="truncate" title={loaded.pair.newLabel}>
                    新：{loaded.pair.newLabel}
                  </span>
                </div>
                {split ? (
                  <div className="min-w-max">
                    <div className="sticky top-0 z-10 flex border-b border-line bg-panel text-[11px] text-muted">
                      <div className="min-w-0 flex-1 border-r border-line px-3 py-1">
                        旧 · {loaded.pair.oldLabel}
                      </div>
                      <div className="min-w-0 flex-1 px-3 py-1">新 · {loaded.pair.newLabel}</div>
                    </div>
                    {splitRows.map((hunk, hi) => (
                      <div key={`${hunk.header}-${hi}`} className="min-w-max">
                        <HunkHeader
                          hunk={loaded.parsed.hunks[hi]}
                          index={hi}
                          mode={target.mode}
                          busy={busy}
                          onStage={handleStage}
                          onDiscard={setPendingHunk}
                          onOpenEdit={(h) => void openAtHunk(h)}
                          showOpenEdit={showOpenEdit && canOpenEdit}
                        />
                        {hunk.rows.map((row, ri) => (
                          <div
                            key={`${hi}-${ri}`}
                            className="flex border-b border-line/20"
                            data-diff-row="split"
                          >
                            <div
                              className={`min-w-0 flex-1 border-r border-line/60 ${
                                row.left?.kind === "del"
                                  ? "diff-del"
                                  : row.left?.kind === "add"
                                    ? "diff-add"
                                    : ""
                              }`}
                            >
                              <LineCell
                                line={row.left}
                                side="old"
                                loaded={loaded}
                                sign={row.left?.kind === "del" ? "-" : " "}
                              />
                            </div>
                            <div
                              className={`min-w-0 flex-1 ${
                                row.right?.kind === "add"
                                  ? "diff-add"
                                  : row.right?.kind === "del"
                                    ? "diff-del"
                                    : ""
                              }`}
                            >
                              <LineCell
                                line={row.right}
                                side="new"
                                loaded={loaded}
                                sign={row.right?.kind === "add" ? "+" : " "}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="min-w-0">
                    {loaded.parsed.hunks.map((hunk, hi) => (
                      <div key={`${hunk.header}-${hi}`}>
                        <HunkHeader
                          hunk={hunk}
                          index={hi}
                          mode={target.mode}
                          busy={busy}
                          onStage={handleStage}
                          onDiscard={setPendingHunk}
                          onOpenEdit={(h) => void openAtHunk(h)}
                          showOpenEdit={showOpenEdit && canOpenEdit}
                        />
                        {hunk.lines.map((line, li) => (
                          <div
                            key={li}
                            data-diff-line={line.kind}
                            className={`${
                              line.kind === "add"
                                ? "diff-add"
                                : line.kind === "del"
                                  ? "diff-del"
                                  : ""
                            }`}
                          >
                            <LineCell
                              line={line}
                              side={line.kind === "del" ? "old" : "new"}
                              loaded={loaded}
                              sign={line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                            />
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {pendingHunk !== null && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingHunk(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">丢弃此更改块</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定丢弃 {name} 中这个更改块的工作区修改吗？此操作无法恢复。
            </p>
            {loaded && loaded.parsed.hunks[pendingHunk] && (
              <p className="mt-2 truncate rounded bg-panel px-2 py-1 font-mono text-[10px] text-muted">
                {loaded.parsed.hunks[pendingHunk].header}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingHunk(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                aria-label="确认丢弃此块"
                onClick={confirmDiscardHunk}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400"
              >
                丢弃此块
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
