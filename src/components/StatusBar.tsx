import { languageLabel } from "../lib/languages";
import { activeRootOf } from "../lib/project";
import { repoForPath, useGit } from "../stores/git";
import { useWorkspace } from "../stores/workspace";

const ENCODING_LABELS: Record<string, string> = {
  "utf-8": "UTF-8",
  "utf-8-bom": "UTF-8 BOM",
  gbk: "GBK",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

export function StatusBar() {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const rootCount = roots.length;
  const cursor = useWorkspace((s) => s.cursor);
  const status = useWorkspace((s) => s.status);

  const repos = useGit((s) => s.repos);
  const rootRepos = useGit((s) => s.rootRepos);
  const activeRepo = useGit((s) => s.activeRepo);
  const gitBusy = useGit((s) => s.busy);

  const encoding = tab ? (ENCODING_LABELS[tab.encoding] ?? tab.encoding.toUpperCase()) : "";
  const eol = tab ? (tab.eol === "\r\n" ? "CRLF" : "LF") : "";

  const activeRoot = activeRootOf(roots, activeRootPath);
  const projectRepo = activeRoot
    ? (rootRepos[activeRoot.path] ?? repoForPath(repos, activeRoot.path))
    : null;
  const repoKey =
    projectRepo ??
    (activeRoot
      ? null
      : (repoForPath(repos, tab?.path) ??
        (activeRepo && repos[activeRepo] ? activeRepo : Object.keys(repos)[0] ?? null)));
  const repo = repoKey ? repos[repoKey] : null;
  const changeCount = repo
    ? new Set([
        ...repo.staged.map((c) => c.path),
        ...repo.unstaged.map((c) => c.path),
        ...repo.untracked.map((c) => c.path),
        ...repo.conflicted.map((c) => c.path),
      ]).size
    : 0;

  const openGit = () => {
    const ws = useWorkspace.getState();
    if (!ws.sidebarVisible) ws.toggleSidebar();
    const git = useGit.getState();
    git.setSidebarMode("git");
    if (repoKey) {
      git.setActiveRepo(repoKey);
      void git.refresh(repoKey);
    }
  };

  const openReview = () => {
    if (!repoKey) return;
    const git = useGit.getState();
    git.setActiveRepo(repoKey);
    git.openReview(repoKey);
    void git.refresh(repoKey);
  };

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-4 border-t border-line bg-bg px-2.5 text-[11px] text-muted">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {repo && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label="当前分支"
              title={`当前分支：${repo.branch}${repo.detached ? "（分离 HEAD）" : ""}`}
              onClick={() => {
                openGit();
                if (repoKey) useGit.getState().openBranchPanel(repoKey);
              }}
              className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2 hover:text-ink"
            >
              <svg
                viewBox="0 0 16 16"
                className="h-3 w-3 shrink-0 text-accent"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <circle cx="4.5" cy="3.5" r="1.5" />
                <circle cx="4.5" cy="12.5" r="1.5" />
                <circle cx="11.5" cy="6" r="1.5" />
                <path d="M4.5 5v6M6 6h2.5a3 3 0 0 0 3-3" />
              </svg>
              <span className="max-w-40 truncate">{repo.detached ? `HEAD@${repo.branch}` : repo.branch}</span>
              {repo.upstream && (
                <span className="font-mono text-[10px] text-muted">
                  {repo.behind > 0 ? `↓${repo.behind}` : ""}
                  {repo.ahead > 0 ? `↑${repo.ahead}` : ""}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-label="Git 变更"
              title={`${changeCount} 个更改${gitBusy ? ` · ${gitBusy}…` : ""}`}
              onClick={() => {
                openGit();
                useGit.getState().setGitView("changes");
              }}
              className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2 hover:text-ink"
            >
              <svg
                viewBox="0 0 16 16"
                className="h-3 w-3 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M3 4.5h10M3 8h10M3 11.5h6" />
              </svg>
              <span className={changeCount > 0 ? "text-accent-2" : ""}>
                {changeCount > 0 ? `${changeCount} 个更改` : "无更改"}
              </span>
            </button>
            {changeCount > 0 && (
              <button
                type="button"
                aria-label="审阅更改"
                title="审阅模式（逐块暂存 / 丢弃）"
                onClick={openReview}
                className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2 hover:text-ink"
              >
                <svg
                  viewBox="0 0 16 16"
                  className="h-3 w-3 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                >
                  <path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z" />
                  <circle cx="8" cy="8" r="1.8" />
                </svg>
                <span>审阅</span>
              </button>
            )}
          </div>
        )}
        <div className="min-w-0 flex-1 truncate">
          {status ? (
            <span className={status.kind === "error" ? "text-red-400" : "text-accent-2"}>
              {status.kind === "error" ? "错误：" : ""}
              {status.text}
            </span>
          ) : (
            <span className="truncate">{tab ? tab.path : `${rootCount} 个项目`}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {tab && (
          <>
            {tab.missing ? (
              <span className="text-red-400">文件已被删除</span>
            ) : tab.diskChanged ? (
              <span className="text-accent-2">磁盘已变更（保存将覆盖）</span>
            ) : null}
            <span>{tab.dirty ? "● 未保存" : "已保存"}</span>
            <span>{languageLabel(tab.path)}</span>
            <span title="编码">{encoding}</span>
            <span title="换行符">{eol}</span>
            <span>
              行 {cursor.line}，列 {cursor.col}
            </span>
          </>
        )}
      </div>
    </footer>
  );
}
