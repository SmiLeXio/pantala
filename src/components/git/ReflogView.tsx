import { useEffect, useMemo, useState } from "react";
import {
  Alert02Icon,
  CancelCircleIcon,
  Copy01Icon,
  RestoreBinIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { copyText, gitCommitFiles, type GitChange, type GitReflogEntry } from "../../lib/tauri";
import { useGit } from "../../stores/git";
import { FileChangeList } from "./FileChangeList";
import { relativeTime } from "./relativeTime";

type ResetMode = "soft" | "mixed" | "hard";

const RESET_MODES: { value: ResetMode; label: string; desc: string }[] = [
  { value: "soft", label: "软重置（--soft）", desc: "保留暂存区与工作区改动，只移动 HEAD" },
  { value: "mixed", label: "混合重置（--mixed）", desc: "保留工作区改动，清空暂存区" },
  { value: "hard", label: "硬重置（--hard）", desc: "丢弃暂存区与工作区所有未提交改动" },
];

function entryKey(entry: GitReflogEntry): string {
  return `${entry.selector}:${entry.hash}`;
}

export function ReflogView({ repo }: { repo: string }) {
  const storedReflog = useGit((s) => s.reflog);
  const reflogRepo = useGit((s) => s.reflogRepo);
  const busy = useGit((s) => s.busy);
  const loadReflog = useGit((s) => s.loadReflog);
  const reflogReset = useGit((s) => s.reflogReset);

  const entries = reflogRepo === repo ? storedReflog : [];

  const [query, setQuery] = useState("");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [filesByKey, setFilesByKey] = useState<Record<string, GitChange[]>>({});
  const [filesErrorKey, setFilesErrorKey] = useState<string | null>(null);
  const [pendingReset, setPendingReset] = useState<GitReflogEntry | null>(null);
  const [resetMode, setResetMode] = useState<ResetMode>("mixed");

  useEffect(() => {
    setQuery("");
    setExpandedKey(null);
    setLoadingKey(null);
    setFilesByKey({});
    setFilesErrorKey(null);
    setPendingReset(null);
    setResetMode("mixed");
    void loadReflog(repo);
  }, [repo, loadReflog]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (entry) =>
        entry.subject.toLowerCase().includes(q) ||
        entry.shortHash.toLowerCase().includes(q) ||
        entry.selector.toLowerCase().includes(q),
    );
  }, [entries, query]);

  const toggle = async (entry: GitReflogEntry) => {
    const key = entryKey(entry);
    if (expandedKey === key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(key);
    if (filesByKey[key]) return;
    setLoadingKey(key);
    setFilesErrorKey(null);
    try {
      const files = await gitCommitFiles(repo, entry.hash);
      setFilesByKey((prev) => ({ ...prev, [key]: files }));
    } catch {
      setFilesErrorKey(key);
    } finally {
      setLoadingKey(null);
    }
  };

  const copyHash = async (hash: string) => {
    try {
      await copyText(hash);
      notify.success("已复制提交哈希");
    } catch {
      notify.error("复制失败");
    }
  };

  const confirmReset = async () => {
    if (!pendingReset) return;
    const ok = await reflogReset(repo, pendingReset.hash, resetMode);
    if (ok) setPendingReset(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="git-reflog">
      <div className="shrink-0 border-b border-line bg-panel/95 px-2 py-1.5">
        <div className="relative">
          <UiIcon
            icon={Search01Icon}
            size={12}
            strokeWidth={1.8}
            className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted"
          />
          <input
            type="text"
            data-testid="git-reflog-filter"
            aria-label="筛选 Reflog"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选 Reflog（操作 / 哈希）"
            className="h-6 w-full rounded-md border border-line/80 bg-bg pr-6 pl-7 text-[11px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
          />
          {query && (
            <button
              type="button"
              aria-label="清除 Reflog 筛选"
              title="清除筛选"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-1 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
            >
              <UiIcon icon={CancelCircleIcon} size={12} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <p className="px-3 pt-2 pb-1.5 text-[10.5px] leading-relaxed text-muted">
          Reflog 记录 HEAD 的移动历史，默认保留 90 天。误删提交或重置错误时，可以在这里找到旧提交并重置回来。
        </p>
        {filteredEntries.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
            {query.trim() ? "没有匹配的 Reflog 记录。" : "暂无 Reflog 记录。"}
          </p>
        ) : (
          filteredEntries.map((entry) => {
            const key = entryKey(entry);
            const isExpanded = expandedKey === key;
            return (
              <div
                key={key}
                className={`border-b border-line/50 ${isExpanded ? "bg-bg/20" : ""}`}
                data-testid="git-reflog-item"
                data-selector={entry.selector}
              >
                <button
                  type="button"
                  aria-label={`展开 Reflog ${entry.selector}`}
                  aria-expanded={isExpanded}
                  title={entry.subject}
                  onClick={() => void toggle(entry)}
                  className="flex w-full flex-col gap-0.5 px-2.5 py-2 text-left hover:bg-panel-2/60"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-panel-2 px-1 font-mono text-[10px] leading-4 text-muted">
                      {entry.selector}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted">
                      {entry.shortHash}
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted">
                      · {relativeTime(entry.date)}
                    </span>
                  </span>
                  <span className="block break-words text-[12px] leading-5 text-ink">
                    {entry.subject || "（无说明）"}
                  </span>
                </button>
                <div className="flex items-center gap-1 px-2 pb-2">
                  <button
                    type="button"
                    aria-label={`查看 Reflog ${entry.selector} 的改动`}
                    title="查看这次 HEAD 指向提交的改动文件"
                    onClick={() => void toggle(entry)}
                    className="h-6 rounded border border-line px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink"
                  >
                    {isExpanded ? "收起改动" : "查看改动"}
                  </button>
                  <button
                    type="button"
                    aria-label={`复制哈希 ${entry.shortHash}`}
                    title="复制完整提交哈希"
                    onClick={() => void copyHash(entry.hash)}
                    className="flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink"
                  >
                    <UiIcon icon={Copy01Icon} size={11} strokeWidth={1.8} />
                    复制哈希
                  </button>
                  <button
                    type="button"
                    aria-label={`重置到 ${entry.shortHash}`}
                    title="将当前分支重置到此状态（可选软 / 混合 / 硬重置）"
                    disabled={!!busy}
                    onClick={() => {
                      setPendingReset(entry);
                      setResetMode("mixed");
                    }}
                    className="ml-auto flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
                  >
                    <UiIcon icon={RestoreBinIcon} size={11} strokeWidth={1.8} />
                    重置
                  </button>
                </div>
                {isExpanded && (
                  <FileChangeList
                    repo={repo}
                    files={filesByKey[key] ?? []}
                    loading={loadingKey === key && !filesByKey[key]}
                    error={filesErrorKey === key ? "无法读取该提交的改动。" : null}
                    mode="commit"
                    rev={entry.hash}
                    title={entry.subject}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {pendingReset && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingReset(null)}
        >
          <div
            className="w-[22rem] rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            data-testid="reflog-reset-dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">重置当前分支</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              将当前分支重置到{" "}
              <span className="font-mono text-ink">{pendingReset.shortHash}</span>
              （{pendingReset.selector}）：
            </p>
            <p
              className="mt-1 truncate text-[11px] text-muted"
              title={pendingReset.subject}
            >
              {pendingReset.subject}
            </p>
            <div className="mt-3 flex flex-col gap-1.5">
              {RESET_MODES.map((mode) => (
                <label
                  key={mode.value}
                  className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-[11.5px] ${
                    resetMode === mode.value
                      ? mode.value === "hard"
                        ? "border-red-500/50 bg-red-500/10"
                        : "border-accent/60 bg-accent/10"
                      : "border-line hover:bg-panel"
                  }`}
                >
                  <input
                    type="radio"
                    name="reflog-reset-mode"
                    value={mode.value}
                    checked={resetMode === mode.value}
                    onChange={() => setResetMode(mode.value)}
                    className="mt-0.5 accent-[#f0b429]"
                  />
                  <span className="min-w-0">
                    <span
                      className={`block font-medium ${
                        mode.value === "hard" ? "text-red-300" : "text-ink"
                      }`}
                    >
                      {mode.label}
                    </span>
                    <span className="block text-[10.5px] leading-relaxed text-muted">
                      {mode.desc}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {resetMode === "hard" && (
              <p className="mt-2 flex items-start gap-1.5 rounded border border-red-500/30 bg-red-500/10 px-2 py-1 text-[10.5px] leading-relaxed text-red-300">
                <UiIcon
                  icon={Alert02Icon}
                  size={13}
                  strokeWidth={1.8}
                  className="mt-0.5 shrink-0"
                />
                硬重置会丢弃暂存区与工作区所有未提交改动；已提交的历史可通过 Reflog 找回。
              </p>
            )}
            <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
              如果选错了提交，可以再次打开 Reflog，重置回当前 HEAD（{pendingReset.selector}）。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingReset(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="reflog-reset-confirm"
                aria-label={`确认重置到 ${pendingReset.shortHash}`}
                disabled={!!busy}
                onClick={() => void confirmReset()}
                className={`rounded px-3 py-1 font-medium text-white disabled:opacity-50 ${
                  resetMode === "hard"
                    ? "bg-red-500 hover:bg-red-400"
                    : "bg-accent text-[#1a1405] hover:bg-accent-2"
                }`}
              >
                重置到 {pendingReset.shortHash}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
