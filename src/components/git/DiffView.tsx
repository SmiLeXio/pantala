import { useEffect, useMemo, useState } from "react";

import {
  buildSplitRows,
  parsePatch,
  type DiffLine,
  type ParsedPatch,
} from "../../lib/diff";
import { highlightLines } from "../../lib/highlight";
import { baseName, dirName, useGit, type GitDiffTarget } from "../../stores/git";
import { gitDiff, gitFilePair, type GitFilePair } from "../../lib/tauri";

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

function lineHtml(
  line: DiffLine,
  side: "old" | "new",
  loaded: LoadedDiff,
): string {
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
      <div className={`flex min-h-5 min-w-0 flex-1 items-start font-mono text-[12px] leading-5 ${className ?? ""}`}>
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
          line.kind === "add" ? "text-emerald-400" : line.kind === "del" ? "text-red-400" : "text-muted/50"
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

export function DiffView() {
  const target = useGit((s) => s.diffView);
  const closeDiff = useGit((s) => s.closeDiff);
  const [split, setSplit] = useState(false);
  const [loaded, setLoaded] = useState<LoadedDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLoaded(null);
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
        setLoaded({ target, patch, parsed, pair, oldHl, newHl });
      } catch (err) {
        if (cancelled) return;
        setError(
          err && typeof err === "object" && "message" in err
            ? String((err as { message: string }).message) +
                ((err as { detail?: string }).detail ? `（${(err as { detail?: string }).detail}）` : "")
            : String(err),
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeDiff();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, closeDiff]);

  const splitRows = useMemo(() => {
    if (!loaded) return [];
    return loaded.parsed.hunks.map((h) => ({ header: h.header, rows: buildSplitRows(h) }));
  }, [loaded]);

  if (!target) return null;
  const name = baseName(target.path);
  const dir = dirName(target.path);

  return (
    <div
      className="absolute inset-0 z-30 flex flex-col bg-bg"
      data-testid="diff-view"
      role="dialog"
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
          <button
            type="button"
            aria-label="统一视图"
            aria-pressed={!split}
            onClick={() => setSplit(false)}
            className={`rounded px-2 py-0.5 text-[11px] ${
              !split ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"
            }`}
          >
            统一
          </button>
          <button
            type="button"
            aria-label="并排视图"
            aria-pressed={split}
            onClick={() => setSplit(true)}
            className={`rounded px-2 py-0.5 text-[11px] ${
              split ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"
            }`}
          >
            并排
          </button>
          <button
            type="button"
            aria-label="关闭差异"
            title="关闭差异 (Esc)"
            onClick={closeDiff}
            className="ml-1 flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            ×
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && <div className="p-4 text-[13px] text-muted">正在加载差异…</div>}
        {error && <div className="p-4 text-[13px] text-red-400">{error}</div>}
        {!loading && !error && loaded && (
          <>
            {loaded.parsed.binary ? (
              <div className="p-4 text-[13px] text-muted">二进制文件，无法显示文本差异。</div>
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
                        <div className="diff-hunk-header px-3 py-0.5 font-mono text-[11px]">
                          {hunk.header}
                        </div>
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
                        <div className="diff-hunk-header px-3 py-0.5 font-mono text-[11px]">
                          {hunk.header}
                        </div>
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
    </div>
  );
}
