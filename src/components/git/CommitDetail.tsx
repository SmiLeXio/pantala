import { useEffect } from "react";

import { useGit } from "../../stores/git";

const STATUS_LABEL: Record<string, string> = {
  A: "A",
  M: "M",
  D: "D",
  R: "R",
  C: "C",
  T: "T",
};

const STATUS_COLOR: Record<string, string> = {
  A: "text-emerald-400",
  M: "text-accent-2",
  D: "text-red-400",
  R: "text-sky-400",
  C: "text-sky-400",
  T: "text-muted",
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CommitDetail() {
  const detail = useGit((s) => s.commitDetail);
  const close = useGit((s) => s.closeCommitDetail);
  const openDiff = useGit((s) => s.openDiff);

  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, close]);

  if (!detail) return null;
  const { commit, files, loading, repo } = detail;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start justify-center bg-black/50 pt-[10vh]"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-label="提交详情"
        className="flex max-h-[72vh] w-[560px] flex-col rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{commit.subject}</p>
            <p className="mt-1 text-[11px] text-muted">
              <span className="font-mono">{commit.shortHash}</span> · {commit.author}
              {commit.email ? ` <${commit.email}>` : ""} · {formatDate(commit.date)}
            </p>
            {commit.parents.length > 0 && (
              <p className="mt-0.5 text-[11px] text-muted">
                父提交：{commit.parents.map((p) => p.slice(0, 7)).join("、")}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭提交详情"
            onClick={close}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
            更改的文件 ({files.length})
          </p>
          {loading && <p className="px-2 py-3 text-xs text-muted">正在加载…</p>}
          {!loading && files.length === 0 && (
            <p className="px-2 py-3 text-xs text-muted">没有文件变更</p>
          )}
          {files.map((file) => {
            const status = STATUS_LABEL[file.status] ?? file.status;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => {
                  openDiff({
                    repo,
                    path: file.path,
                    absPath: file.absPath,
                    mode: "commit",
                    rev: commit.hash,
                    title: commit.subject,
                  });
                  close();
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-panel"
              >
                <span className={`w-4 shrink-0 text-center font-mono text-[11px] ${STATUS_COLOR[status] ?? "text-muted"}`}>
                  {status}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink">{file.path}</span>
                <span className="shrink-0 text-[11px] text-muted">查看差异</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
