import { useEffect, useMemo, useState } from "react";
import { Cancel01Icon, EyeIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import type { GitChange, GitDiffMode, GitRepoStatus } from "../../lib/tauri";
import { baseName, dirName, useGit, type ReviewScope } from "../../stores/git";
import { DiffView } from "./DiffView";

const STATUS_COLOR: Record<string, string> = {
  M: "text-accent-2",
  A: "text-emerald-400",
  D: "text-red-400",
  R: "text-sky-400",
  C: "text-sky-400",
  T: "text-muted",
  U: "text-emerald-400",
  "!": "text-red-400",
};

interface ReviewFile {
  path: string;
  absPath: string;
  name: string;
  dir: string;
  status: string;
  mode: GitDiffMode;
  tags: string[];
  priority: number;
}

function collectReviewFiles(status: GitRepoStatus, scope: ReviewScope): ReviewFile[] {
  const map = new Map<string, ReviewFile>();
  const add = (
    items: GitChange[],
    mode: GitDiffMode,
    tag: string,
    priority: number,
  ) => {
    for (const item of items) {
      const existing = map.get(item.path);
      if (!existing) {
        map.set(item.path, {
          path: item.path,
          absPath: item.absPath,
          name: baseName(item.path),
          dir: dirName(item.path),
          status: item.status,
          mode,
          tags: [tag],
          priority,
        });
      } else {
        if (!existing.tags.includes(tag)) existing.tags.push(tag);
        if (priority > existing.priority) {
          existing.mode = mode;
          existing.priority = priority;
        }
      }
    }
  };
  // Higher priority wins as the selected diff mode.
  if (scope === "all") {
    add(status.conflicted, "conflict", "冲突", 4);
    add(status.unstaged, "unstaged", "未暂存", 3);
    add(status.staged, "staged", "已暂存", 2);
    add(status.untracked, "untracked", "未跟踪", 1);
  } else if (scope === "staged") {
    add(status.staged, "staged", "已暂存", 2);
  } else {
    add(status.conflicted, "conflict", "冲突", 4);
    add(status.unstaged, "unstaged", "未暂存", 3);
    add(status.untracked, "untracked", "未跟踪", 1);
  }
  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function displayStatus(status: string): string {
  if (status === "?") return "U";
  if (status === "!") return "!";
  return status.toUpperCase();
}

export function ReviewView() {
  const open = useGit((s) => s.reviewOpen);
  const repo = useGit((s) => s.reviewRepo);
  const repos = useGit((s) => s.repos);
  const reviewScope = useGit((s) => s.reviewScope);
  const closeReview = useGit((s) => s.closeReview);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const status = repo ? repos[repo] : undefined;
  const files = useMemo(
    () => (status ? collectReviewFiles(status, reviewScope) : []),
    [status, reviewScope],
  );

  useEffect(() => {
    if (open) setSelectedPath(null);
  }, [open, repo]);

  useEffect(() => {
    if (!open) return;
    if (files.length === 0) {
      setSelectedPath(null);
      return;
    }
    setSelectedPath((current) => {
      if (current && files.some((f) => f.path === current)) return current;
      return files[0].path;
    });
  }, [open, files]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[aria-label="确认丢弃此块"]')) return;
      e.stopPropagation();
      closeReview();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeReview]);

  const selected = files.find((f) => f.path === selectedPath) ?? null;
  const target = useMemo(() => {
    if (!repo || !selected) return null;
    return {
      repo,
      path: selected.path,
      absPath: selected.absPath,
      mode: selected.mode,
    };
  }, [repo, selected]);

  if (!open || !repo) return null;
  const repoName = baseName(repo);
  const branch = status?.detached ? `HEAD@${status.branch}` : status?.branch;

  return (
    <div
      className="absolute inset-0 z-30 flex flex-col bg-bg"
      data-testid="review-view"
      role="dialog"
      aria-label="审阅模式"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <UiIcon icon={EyeIcon} size={16} strokeWidth={1.6} className="shrink-0 text-accent" />
        <span className="shrink-0 text-[13px] font-medium text-ink">审阅模式</span>
        <span className="min-w-0 truncate text-[11px] text-muted">
          {repoName}
          {branch ? ` · ${branch}` : ""}
        </span>
        <span className="shrink-0 rounded bg-panel-2 px-1.5 py-0.5 text-[10px] text-muted">
          {files.length} 个修改文件
        </span>
        <span className="min-w-0 flex-1" />
        <button
          type="button"
          aria-label="关闭审阅模式"
          title="关闭审阅模式 (Esc)"
          onClick={closeReview}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={Cancel01Icon} size={16} strokeWidth={1.7} />
        </button>
      </div>
      <div
        data-testid="review-hint"
        className="flex h-7 shrink-0 items-center gap-2 border-b border-line bg-panel-2/40 px-3 text-[11px] text-muted"
      >
        <span className="min-w-0 truncate">
          逐块挑选要保留的 AI 修改：暂存、丢弃，或打开编辑器继续修改
        </span>
        {status && status.conflicted.length > 0 && (
          <span className="ml-auto flex shrink-0 items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-red-300">
            冲突 {status.conflicted.length} 个文件 · 右侧可按冲突块选择保留当前分支或传入版本
          </span>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
          <div className="flex h-7 shrink-0 items-center justify-between border-b border-line px-3 text-[10px] font-semibold tracking-wider text-muted uppercase">
            <span>工作区更改</span>
            <span>{files.length}</span>
          </div>
          {files.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
              工作区干净，没有可审阅的更改。
            </p>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto py-1" role="list">
              {files.map((file) => {
                const active = file.path === selectedPath;
                const shown = displayStatus(file.status);
                return (
                  <button
                    key={file.path}
                    type="button"
                    role="listitem"
                    aria-label={`审阅文件 ${file.path}`}
                    aria-pressed={active}
                    title={file.path}
                    onClick={() => setSelectedPath(file.path)}
                    className={`flex w-full items-start gap-2 px-2 py-1.5 text-left ${
                      active ? "bg-panel-2" : "hover:bg-panel-2/60"
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-4 shrink-0 text-center font-mono text-[11px] font-semibold ${
                        STATUS_COLOR[shown] ?? "text-muted"
                      }`}
                    >
                      {shown}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] text-ink">{file.name}</span>
                      {file.dir && (
                        <span className="block truncate text-[10px] text-muted">{file.dir}</span>
                      )}
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {file.tags.map((tag) => (
                          <span
                            key={tag}
                            className={`rounded px-1 text-[9px] leading-4 ${
                              tag === "冲突"
                                ? "bg-red-500/15 text-red-400"
                                : tag === "已暂存"
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-panel-2 text-muted"
                            }`}
                          >
                            {tag}
                          </span>
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
          {target ? (
            <DiffView
              embedded
              targetOverride={target}
              onClose={closeReview}
              showOpenEdit
            />
          ) : (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-muted">
              {files.length === 0
                ? "没有需要审阅的更改。"
                : "从左侧选择一个文件查看差异。"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
