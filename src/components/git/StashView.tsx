import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Archive02Icon,
  CheckIcon,
  Clock01Icon,
  Delete02Icon,
  InboxDownloadIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { gitStashFiles, type GitChange, type GitRepoStatus } from "../../lib/tauri";
import { useGit } from "../../stores/git";
import { FileChangeList } from "./FileChangeList";
import { relativeTime } from "./relativeTime";

export function StashView({ repo, status }: { repo: string; status: GitRepoStatus }) {
  const storedStashes = useGit((s) => s.stashes);
  const stashesRepo = useGit((s) => s.stashesRepo);
  const busy = useGit((s) => s.busy);
  const loadStashes = useGit((s) => s.loadStashes);
  const stashPush = useGit((s) => s.stashPush);
  const stashApply = useGit((s) => s.stashApply);
  const stashDrop = useGit((s) => s.stashDrop);

  const stashes = stashesRepo === repo ? storedStashes : [];
  const selectorKey = useMemo(() => stashes.map((entry) => entry.selector).join(","), [stashes]);

  const [message, setMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [loadingIndex, setLoadingIndex] = useState<number | null>(null);
  const [filesByIndex, setFilesByIndex] = useState<Record<number, GitChange[]>>({});
  const [filesError, setFilesError] = useState<number | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{ index: number; selector: string } | null>(null);

  useEffect(() => {
    setMessage("");
    setIncludeUntracked(true);
    setExpanded(null);
    setPendingDrop(null);
    setFilesByIndex({});
    setFilesError(null);
    setLoadingIndex(null);
    void loadStashes(repo);
  }, [repo, loadStashes]);

  // Indices shift whenever the stash list changes, so cached file lists must reset.
  useEffect(() => {
    setExpanded(null);
    setFilesByIndex({});
    setFilesError(null);
    setLoadingIndex(null);
  }, [selectorKey]);

  const hasTracked = status.staged.length > 0 || status.unstaged.length > 0;
  const hasUntracked = status.untracked.length > 0;
  const blockedByState = !!status.operation || status.conflicted.length > 0;
  const canStash = !blockedByState && (hasTracked || (includeUntracked && hasUntracked));
  const stashHint = status.operation
    ? "请先完成或放弃当前 Git 操作"
    : status.conflicted.length > 0
      ? "请先解决冲突文件"
      : !hasTracked && !hasUntracked
        ? "没有可暂存的更改"
        : !canStash
          ? "勾选“包含未跟踪文件”以暂存未跟踪文件"
          : hasTracked
            ? `${status.staged.length + status.unstaged.length} 个已跟踪文件${hasUntracked ? ` · ${status.untracked.length} 个未跟踪` : ""}`
            : `${status.untracked.length} 个未跟踪文件`;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canStash || busy) return;
    const ok = await stashPush(repo, message.trim() || null, includeUntracked);
    if (ok) setMessage("");
  };

  const toggle = async (index: number) => {
    if (expanded === index) {
      setExpanded(null);
      return;
    }
    setExpanded(index);
    if (filesByIndex[index]) return;
    setLoadingIndex(index);
    setFilesError(null);
    try {
      const files = await gitStashFiles(repo, index);
      setFilesByIndex((prev) => ({ ...prev, [index]: files }));
    } catch {
      setFilesError(index);
    } finally {
      setLoadingIndex(null);
    }
  };

  const confirmDrop = async () => {
    if (!pendingDrop) return;
    const ok = await stashDrop(repo, pendingDrop.index);
    if (ok) setPendingDrop(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="git-stashes">
      <form
        onSubmit={(event) => void submit(event)}
        className="shrink-0 border-b border-line px-2 py-2"
      >
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            aria-label="暂存说明"
            data-testid="git-stash-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="暂存说明（可选）"
            className="h-7 min-w-0 flex-1 rounded-md border border-line/80 bg-bg px-2 text-[11.5px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
          />
          <button
            type="submit"
            aria-label="暂存当前更改"
            title="git stash push（将当前工作区改动保存到暂存记录）"
            disabled={!canStash || !!busy}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 text-[11.5px] font-semibold text-[#1a1405] hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <UiIcon icon={Archive02Icon} size={13} strokeWidth={1.9} />
            <span>暂存</span>
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-muted">
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 hover:text-ink">
            <input
              type="checkbox"
              checked={includeUntracked}
              onChange={(event) => setIncludeUntracked(event.target.checked)}
              className="accent-[#f0b429]"
            />
            包含未跟踪文件
          </label>
          <span className="min-w-0 truncate text-right" title={stashHint}>
            {stashHint}
          </span>
        </div>
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {stashes.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
            暂无暂存记录。
            <br />
            在「修改」页有未提交更改时，可在这里暂存当前工作区。
          </p>
        ) : (
          stashes.map((entry) => {
            const isExpanded = expanded === entry.index;
            return (
              <div
                key={entry.selector}
                className={`border-b border-line/50 ${isExpanded ? "bg-bg/20" : ""}`}
                data-testid="git-stash-item"
                data-selector={entry.selector}
              >
                <button
                  type="button"
                  aria-label={`展开暂存 ${entry.selector}`}
                  aria-expanded={isExpanded}
                  title={entry.message}
                  onClick={() => void toggle(entry.index)}
                  className="flex w-full flex-col gap-0.5 px-2.5 py-2 text-left hover:bg-panel-2/60"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-panel-2 px-1 font-mono text-[10px] leading-4 text-muted">
                      {entry.selector}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted">
                      {entry.shortHash}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-muted">
                      <UiIcon icon={Clock01Icon} size={11} strokeWidth={1.6} />
                      {relativeTime(entry.date)}
                    </span>
                  </span>
                  <span className="block truncate text-[12px] leading-5 text-ink">
                    {entry.message || "（无说明）"}
                  </span>
                </button>
                <div className="flex items-center gap-1 px-2 pb-2">
                  <button
                    type="button"
                    aria-label={`应用暂存 ${entry.selector}`}
                    title="应用暂存：恢复改动但保留这条暂存记录"
                    disabled={!!busy}
                    onClick={() => void stashApply(repo, entry.index, false)}
                    className="flex h-6 items-center gap-1 rounded border border-line px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
                  >
                    <UiIcon icon={CheckIcon} size={11} strokeWidth={2} />
                    应用
                  </button>
                  <button
                    type="button"
                    aria-label={`弹出暂存 ${entry.selector}`}
                    title="弹出暂存：应用改动，成功后删除这条暂存记录（冲突时保留）"
                    disabled={!!busy}
                    onClick={() => void stashApply(repo, entry.index, true)}
                    className="flex h-6 items-center gap-1 rounded border border-line px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
                  >
                    <UiIcon icon={InboxDownloadIcon} size={11} strokeWidth={1.8} />
                    弹出
                  </button>
                  <button
                    type="button"
                    aria-label={`删除暂存 ${entry.selector}`}
                    title="删除这条暂存记录"
                    disabled={!!busy}
                    onClick={() =>
                      setPendingDrop({ index: entry.index, selector: entry.selector })
                    }
                    className="ml-auto flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
                  >
                    <UiIcon icon={Delete02Icon} size={11} strokeWidth={1.8} />
                    删除
                  </button>
                </div>
                {isExpanded && (
                  <FileChangeList
                    repo={repo}
                    files={filesByIndex[entry.index] ?? []}
                    loading={loadingIndex === entry.index && !filesByIndex[entry.index]}
                    error={filesError === entry.index ? "读取暂存文件失败。" : null}
                    mode="stash"
                    rev={entry.selector}
                    title={entry.message}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {pendingDrop && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingDrop(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            data-testid="stash-drop-dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">删除暂存记录</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定删除 {pendingDrop.selector} 吗？其中的改动如果没有应用到工作区，删除后将无法从这条记录恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingDrop(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="stash-drop-confirm"
                aria-label={`确认删除暂存 ${pendingDrop.selector}`}
                disabled={!!busy}
                onClick={() => void confirmDrop()}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400 disabled:opacity-50"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
