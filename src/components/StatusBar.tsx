import { useCallback, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EyeIcon, FileDiffIcon, FolderGit2Icon, GitBranchIcon } from "@hugeicons/core-free-icons";

import { BranchCopyMenu } from "./BranchCopyMenu";
import { UiIcon } from "./icons";
import { languageLabel } from "../lib/languages";
import { activeRootOf } from "../lib/project";
import { gitOperationStatus, repoForPath, useGit } from "../stores/git";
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
  const dbWorkspaceOpen = useWorkspace((s) => s.dbWorkspaceOpen);
  const dbStatus = useWorkspace((s) => s.dbStatus);
  const gitEnabled = useWorkspace((s) => s.settings.modules.git);

  const repos = useGit((s) => s.repos);
  const rootRepos = useGit((s) => s.rootRepos);
  const activeRepo = useGit((s) => s.activeRepo);
  const gitBusy = useGit((s) => s.busy);
  const gitOperation = useGit((s) => s.operation);

  const [copyMenu, setCopyMenu] = useState<{ x: number; y: number } | null>(null);
  const closeCopyMenu = useCallback(() => setCopyMenu(null), []);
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
  const changeCount = gitEnabled && repo
    ? new Set([
        ...repo.staged.map((c) => c.path),
        ...repo.unstaged.map((c) => c.path),
        ...repo.untracked.map((c) => c.path),
        ...repo.conflicted.map((c) => c.path),
      ]).size
    : 0;

  const operationStatus = gitOperationStatus(gitOperation, repoKey);
  const worktreeName = repo
    ? (repoKey ?? repo.root ?? "").split(/[\\/]/).filter(Boolean).pop() ?? ""
    : "";
  const openCopyMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setCopyMenu({ x: event.clientX, y: event.clientY });
  };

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

  const openBranchPicker = () => {
    if (!repoKey) return;
    const git = useGit.getState();
    git.setActiveRepo(repoKey);
    git.openBranchPanel(repoKey);
  };

  const openReview = () => {
    if (!repoKey) return;
    const git = useGit.getState();
    git.setActiveRepo(repoKey);
    git.openReview(repoKey);
    void git.refresh(repoKey);
  };

  if (dbWorkspaceOpen) {
    return (
      <footer
        className="flex h-6 shrink-0 items-center justify-between gap-4 border-t border-line bg-bg px-2.5 text-[11px] text-muted"
        data-testid="status-bar"
        data-mode="database"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="min-w-0 truncate" data-testid="db-status-left">
            {status ? (
              <span className={status.kind === "error" ? "text-red-400" : "text-accent-2"}>
                {status.kind === "error" ? "错误：" : ""}
                {status.text}
              </span>
            ) : (
              (dbStatus?.left ?? "数据库")
            )}
          </span>
        </div>
        <span className="shrink-0 whitespace-nowrap" data-testid="db-status-right">
          {dbStatus?.right ?? ""}
        </span>
      </footer>
    );
  }

  return (
    <>
    <footer
      className="flex h-6 shrink-0 items-center justify-between gap-4 border-t border-line bg-bg px-2.5 text-[11px] text-muted"
      data-testid="status-bar"
      data-mode="file"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {gitEnabled && repo && (
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="当前工作树"
                title={`工作树：${repoKey ?? repo.root}（点击切换工作树或分支，右键复制名称）`}
                onClick={openBranchPicker}
                onContextMenu={openCopyMenu}
                className="flex items-center gap-1 rounded-md bg-panel-2 px-1.5 py-0.5 text-ink hover:bg-line/60"
              >
                <UiIcon
                  icon={FolderGit2Icon}
                  size={12}
                  strokeWidth={1.7}
                  className="shrink-0 text-accent"
                />
                <span className="max-w-36 truncate">{worktreeName}</span>
              </button>
              <button
                type="button"
                aria-label="当前分支"
                title={`当前分支：${repo.branch}${repo.detached ? "（分离 HEAD）" : ""}（右键复制名称）`}
                onClick={openBranchPicker}
                onContextMenu={openCopyMenu}
                className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2 hover:text-ink"
              >
                <UiIcon icon={GitBranchIcon} size={13} strokeWidth={1.7} className="shrink-0 text-muted" />
                <span className="max-w-40 truncate">{repo.detached ? `HEAD@${repo.branch}` : repo.branch}</span>
                {repo.upstream && (
                  <span className="font-mono text-[10px] text-muted">
                    {repo.behind > 0 ? `↓${repo.behind}` : ""}
                    {repo.ahead > 0 ? `↑${repo.ahead}` : ""}
                  </span>
                )}
              </button>
            </div>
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
              <UiIcon icon={FileDiffIcon} size={13} strokeWidth={1.6} className="shrink-0" />
              <span className={changeCount > 0 ? "text-accent-2" : ""}>
                {changeCount > 0 ? `${changeCount} 个更改` : "无更改"}
              </span>
            </button>
            {operationStatus && (
              <span
                data-testid="git-operation-status"
                title={gitOperation?.progress?.text ?? operationStatus}
                className="flex max-w-48 items-center gap-1 truncate rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent-2"
              >
                <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border border-accent/30 border-t-accent" />
                <span className="truncate">{operationStatus}</span>
              </span>
            )}
            {changeCount > 0 && (
              <button
                type="button"
                aria-label="审阅更改"
                title="审阅模式（逐块暂存 / 丢弃）"
                onClick={openReview}
                className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2 hover:text-ink"
              >
                <UiIcon icon={EyeIcon} size={13} strokeWidth={1.6} className="shrink-0" />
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
    <BranchCopyMenu
      anchor={gitEnabled ? copyMenu : null}
      branchName={repo?.branch ?? ""}
      worktreeName={worktreeName}
      onClose={closeCopyMenu}
    />
    </>
  );
}
