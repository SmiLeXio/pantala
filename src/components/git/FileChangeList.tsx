import { baseName, dirName, useGit } from "../../stores/git";
import type { GitChange, GitDiffMode } from "../../lib/tauri";

function statusTone(status: string): string {
  switch (status) {
    case "A":
      return "text-emerald-400";
    case "D":
      return "text-red-400";
    case "M":
    case "T":
      return "text-amber-400";
    case "R":
    case "C":
      return "text-sky-400";
    default:
      return "text-muted";
  }
}

export function FileChangeList({
  repo,
  files,
  loading,
  error,
  mode,
  rev,
  title,
}: {
  repo: string;
  files: GitChange[];
  loading: boolean;
  error: string | null;
  mode: GitDiffMode;
  rev: string;
  title?: string;
}) {
  const openDiff = useGit((s) => s.openDiff);
  if (loading) {
    return <p className="border-t border-line/50 px-2.5 py-1.5 text-[11px] text-muted">正在加载改动…</p>;
  }
  if (error) {
    return <p className="border-t border-line/50 px-2.5 py-1.5 text-[11px] text-red-400">{error}</p>;
  }
  if (files.length === 0) {
    return <p className="border-t border-line/50 px-2.5 py-1.5 text-[11px] text-muted">没有文件改动。</p>;
  }
  return (
    <div
      className="border-t border-line/50 bg-bg/30 px-1.5 py-1"
      data-testid="git-extra-files"
    >
      {files.map((file) => (
        <button
          key={file.path}
          type="button"
          aria-label={`查看文件 ${file.path}`}
          title={file.path}
          onClick={() =>
            openDiff({
              repo,
              path: file.path,
              absPath: file.absPath,
              mode,
              rev,
              title,
            })
          }
          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11.5px] hover:bg-panel-2"
        >
          <span
            className={`w-3 shrink-0 text-center font-mono text-[10px] font-semibold ${statusTone(file.status)}`}
          >
            {file.status}
          </span>
          <span className="max-w-[55%] shrink-0 truncate text-ink">{baseName(file.path)}</span>
          <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted/80">
            {dirName(file.path)}
          </span>
          <span className="shrink-0 text-[10px] text-muted">查看</span>
        </button>
      ))}
    </div>
  );
}
