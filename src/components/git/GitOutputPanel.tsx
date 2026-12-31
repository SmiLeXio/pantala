import { useEffect, useRef, useState } from "react";
import {
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { copyText, formatError } from "../../lib/tauri";
import { useGit } from "../../stores/git";

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function entryText(entry: {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  repo: string;
}): string {
  const parts = [`$ ${entry.command}`, `# ${entry.repo}`, `# exit ${entry.exitCode}`];
  if (entry.stdout.trim()) parts.push(entry.stdout.trimEnd());
  if (entry.stderr.trim()) parts.push(entry.stderr.trimEnd());
  return parts.join("\n");
}

/** Bottom-dock panel showing the ring log of recent Git commands and raw output. */
export function GitOutputPanel() {
  const entries = useGit((s) => s.outputEntries);
  const focusId = useGit((s) => s.outputFocusId);
  const loadOutput = useGit((s) => s.loadOutput);
  const clearOutput = useGit((s) => s.clearOutput);
  const [selected, setSelected] = useState<number | null>(focusId);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadOutput();
  }, [loadOutput]);

  useEffect(() => {
    if (focusId == null) return;
    setSelected(focusId);
    const frame = requestAnimationFrame(() => {
      const node = listRef.current?.querySelector<HTMLElement>(
        `[data-output-id="${focusId}"]`,
      );
      node?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, entries.length]);

  const copy = async (text: string, label: string) => {
    try {
      await copyText(text);
      notify.success(label);
    } catch (err) {
      notify.error("复制失败", { description: formatError(err), key: "git-output-copy" });
    }
  };

  const copyAll = () =>
    void copy(
      entries.map((entry) => entryText(entry)).join("\n\n"),
      "已复制 Git 输出",
    );

  const ordered = [...entries].reverse();

  return (
    <div
      data-testid="git-output-panel"
      className="flex h-full min-h-0 flex-col bg-bg"
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line/70 px-3 py-1.5 text-[11px]">
        <span className="font-medium text-ink">Git 输出</span>
        <span className="text-muted">最近 {entries.length} 条</span>
        <span className="min-w-0 flex-1" />
        <button
          type="button"
          title="刷新输出"
          aria-label="刷新 Git 输出"
          onClick={() => void loadOutput()}
          className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={Refresh01Icon} size={13} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          data-testid="git-output-copy"
          disabled={entries.length === 0}
          onClick={copyAll}
          className="flex h-6 items-center gap-1 rounded px-1.5 text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
        >
          <UiIcon icon={Copy01Icon} size={12} strokeWidth={1.7} />
          复制全部
        </button>
        <button
          type="button"
          data-testid="git-output-clear"
          disabled={entries.length === 0}
          onClick={() => void clearOutput()}
          className="flex h-6 items-center gap-1 rounded px-1.5 text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
        >
          <UiIcon icon={Delete02Icon} size={12} strokeWidth={1.7} />
          清空
        </button>
        <button
          type="button"
          aria-label="关闭 Git 输出"
          title="关闭 Git 输出"
          onClick={() => useGit.getState().closeOutput()}
          className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={Cancel01Icon} size={13} strokeWidth={1.7} />
        </button>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto">
        {ordered.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-[12px] text-muted">
            还没有 Git 命令记录。执行 Git 操作后，这里会显示完整命令与输出。
          </div>
        ) : (
          <div className="divide-y divide-line/50">
            {ordered.map((entry) => {
              const open = selected === entry.id;
              const focused = focusId === entry.id;
              return (
                <div
                  key={entry.id}
                  data-output-id={entry.id}
                  data-testid="git-output-entry"
                  className={focused ? "bg-accent/10" : undefined}
                >
                  <div className="flex items-center gap-2 px-3 py-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelected(open ? null : entry.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className="shrink-0 font-mono text-[10px] text-muted">
                        {formatTime(entry.time)}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 font-mono text-[10px] ${
                          entry.exitCode === 0
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-red-500/15 text-red-400"
                        }`}
                      >
                        {entry.exitCode === 0 ? "0" : entry.exitCode || "失败"}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">
                        {entry.command}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted">
                        {entry.durationMs} ms
                      </span>
                    </button>
                    <button
                      type="button"
                      title="复制这条命令及输出"
                      aria-label="复制这条 Git 输出"
                      onClick={() => void copy(entryText(entry), "已复制 Git 输出")}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
                    >
                      <UiIcon icon={Copy01Icon} size={12} strokeWidth={1.7} />
                    </button>
                  </div>
                  {entry.errorMessage && (
                    <div className="px-3 pb-1 text-[11px] text-red-400">
                      {entry.errorMessage}
                    </div>
                  )}
                  {open && (
                    <div className="space-y-1 border-t border-line/50 bg-panel/40 px-3 py-2">
                      <div className="text-[10px] text-muted">{entry.repo}</div>
                      {entry.stdout.trim() && (
                        <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink select-text">
                          {entry.stdout.trimEnd()}
                        </pre>
                      )}
                      {entry.stderr.trim() && (
                        <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-red-300 select-text">
                          {entry.stderr.trimEnd()}
                        </pre>
                      )}
                      {!entry.stdout.trim() && !entry.stderr.trim() && (
                        <div className="text-[11px] text-muted">（无输出）</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
