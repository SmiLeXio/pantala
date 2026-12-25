import { useEffect, useMemo, useState } from "react";

import { computeGraph, graphColor, type GraphRow } from "../../lib/gitGraph";
import { activeRootOf } from "../../lib/project";
import { repoForPath, useGit } from "../../stores/git";
import { useSearch } from "../../stores/search";
import { useWorkspace } from "../../stores/workspace";
import type { GitChange, GitRepoStatus } from "../../lib/tauri";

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

const STATUS_TEXT: Record<string, string> = {
  "?": "U",
  "!": "!",
};

function displayStatus(status: string): string {
  return STATUS_TEXT[status] ?? status.toUpperCase();
}

const OP_LABEL: Record<string, string> = {
  merge: "合并",
  rebase: "变基",
  "cherry-pick": "拣选",
};

function shortRepoName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = Date.now();
  const diff = now - d.getTime();
  const day = 24 * 60 * 60 * 1000;
  if (diff >= 0 && diff < day) {
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "刚刚";
    if (mins < 60) return `${mins} 分钟前`;
    return `${Math.floor(mins / 60)} 小时前`;
  }
  return d.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function refBadgeClass(ref: string): string {
  if (ref === "HEAD" || ref.startsWith("HEAD -> ")) return "bg-accent/20 text-accent-2";
  if (ref.startsWith("tag: ")) return "bg-panel text-muted";
  if (ref.includes("/")) return "bg-sky-500/20 text-sky-400";
  return "bg-emerald-500/15 text-emerald-400";
}

function refLabel(ref: string): string {
  if (ref.startsWith("HEAD -> ")) return ref.slice(8);
  if (ref.startsWith("tag: ")) return `🏷 ${ref.slice(5)}`;
  return ref;
}

function GraphCell({ row, maxLanes }: { row: GraphRow; maxLanes: number }) {
  const width = maxLanes * 12 + 14;
  const height = 36;
  const cy = height / 2;
  const x = (lane: number) => 7 + lane * 12;
  const lines: { key: string; d: string; color: string; width: number }[] = [];
  row.before.forEach((hash, col) => {
    if (col === row.lane || !hash) return;
    lines.push({
      key: `through-${col}`,
      d: `M ${x(col)} 0 L ${x(col)} ${height}`,
      color: graphColor(col),
      width: 1.4,
    });
  });
  if (row.continued) {
    lines.push({
      key: "above",
      d: `M ${x(row.lane)} 0 L ${x(row.lane)} ${cy}`,
      color: graphColor(row.lane),
      width: 1.6,
    });
  }
  row.parentLanes.forEach((parentLane, idx) => {
    const d =
      parentLane === row.lane
        ? `M ${x(row.lane)} ${cy} L ${x(row.lane)} ${height}`
        : `M ${x(row.lane)} ${cy} C ${x(row.lane)} ${cy + 8}, ${x(parentLane)} ${height - 8}, ${x(parentLane)} ${height}`;
    lines.push({
      key: `parent-${idx}`,
      d,
      color: graphColor(parentLane),
      width: 1.6,
    });
  });
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0"
      aria-hidden="true"
    >
      {lines.map((l) => (
        <path key={l.key} d={l.d} fill="none" stroke={l.color} strokeWidth={l.width} strokeLinecap="round" />
      ))}
      <circle
        cx={x(row.lane)}
        cy={cy}
        r={3.4}
        fill={graphColor(row.lane)}
        style={{ stroke: "var(--color-panel)" }}
        strokeWidth={1.4}
      />
    </svg>
  );
}

function SmallChevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`h-3 w-3 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="7" cy="7" r="4.2" />
      <path d="M10.2 10.2 14 14" />
    </svg>
  );
}

function IconEye() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z" />
      <circle cx="8" cy="8" r="1.8" />
    </svg>
  );
}

function IconRefresh() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 8a5 5 0 1 1-1.46-3.54" />
      <path d="M13 2.8v2.6h-2.6" />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.7l1.3 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z" />
    </svg>
  );
}

function IconBranch({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="6" r="1.5" />
      <path d="M4.5 5v6M6 6h2.5a3 3 0 0 0 3-3" />
    </svg>
  );
}

/** Cloud + down arrow: download remote refs without merging (fetch). */
function IconFetch() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.8 6.3A3 3 0 0 1 10.5 5a2.5 2.5 0 0 1 2.8 2.4 2.2 2.2 0 0 1-1.2 2" />
      <path d="M8 8.4v4.8M6.1 11.4 8 13.3l1.9-1.9" />
    </svg>
  );
}

/** Down arrow into a tray: download and integrate into the worktree (pull). */
function IconPull() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.4v7.2M5.2 6.8 8 9.6l2.8-2.8" />
      <path d="M3 11.4v1.2c0 .5.4.9.9.9h8.2c.5 0 .9-.4.9-.9v-1.2" />
    </svg>
  );
}

/** Up arrow out of a tray: upload local commits (push). */
function IconPush() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 9.8V2.6M5.2 5.4 8 2.6l2.8 2.8" />
      <path d="M3 11.4v1.2c0 .5.4.9.9.9h8.2c.5 0 .9-.4.9-.9v-1.2" />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.4l3.1 3.1L13 4.6" />
    </svg>
  );
}

function IconSparkle() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.2l1.1 3.2 3.2 1.1-3.2 1.1L8 10.8 6.9 7.6 3.7 6.5l3.2-1.1z" />
      <path d="M12.6 10.3l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z" />
    </svg>
  );
}

function IconStageAll() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.6v7.2M5.2 7 8 9.8 10.8 7" />
      <path d="M3 12.8h10" />
    </svg>
  );
}

function IconHistory() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="5" />
      <path d="M8 5v3.2l2.1 1.3" />
    </svg>
  );
}

interface ChangeGroup {
  key: "staged" | "conflicted" | "unstaged" | "untracked";
  title: string;
  items: GitChange[];
}

function GitChangeRow({
  repo,
  item,
  groupKey,
  busy,
  onOpen,
  onDiscard,
}: {
  repo: string;
  item: GitChange;
  groupKey: ChangeGroup["key"];
  busy: string | null;
  onOpen: () => void;
  onDiscard: (path: string) => void;
}) {
  const stage = useGit((s) => s.stage);
  const unstage = useGit((s) => s.unstage);
  const ignorePath = useGit((s) => s.ignorePath);
  const display = displayStatus(item.status);
  const canDiscard = groupKey === "unstaged" || groupKey === "untracked";
  const name = item.path.split("/").pop() ?? item.path;
  const dir = item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "";

  return (
    <div className="group flex items-center gap-1 rounded pr-1 hover:bg-panel">
      <button
        type="button"
        onClick={onOpen}
        title={item.path}
        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 text-left text-[12px]"
      >
        <span
          className={`w-4 shrink-0 text-center font-mono text-[11px] font-semibold ${
            STATUS_COLOR[display] ?? "text-muted"
          }`}
        >
          {display}
        </span>
        <span className="min-w-0 flex-1 truncate text-ink">
          {name}
          {dir && <span className="ml-1.5 text-[10px] text-muted">{dir}</span>}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5 opacity-60 group-hover:opacity-100">
        {groupKey === "staged" && (
          <button
            type="button"
            aria-label={`取消暂存 ${item.path}`}
            title="取消暂存"
            disabled={!!busy}
            onClick={() => void unstage(repo, [item.path])}
            className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M3.5 8h9" />
            </svg>
          </button>
        )}
        {(groupKey === "unstaged" || groupKey === "untracked" || groupKey === "conflicted") && (
          <button
            type="button"
            aria-label={`暂存 ${item.path}`}
            title="暂存"
            disabled={!!busy}
            onClick={() => void stage(repo, [item.path])}
            className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M8 3v10M3.5 8.5L8 13l4.5-4.5" />
            </svg>
          </button>
        )}
        {groupKey === "conflicted" && (
          <>
            <button
              type="button"
              aria-label={`编辑冲突文件 ${item.path}`}
              title="在编辑器中打开冲突文件"
              onClick={() => void useWorkspace.getState().openFile(item.absPath)}
              className="flex h-5 w-5 items-center justify-center rounded text-red-400 hover:bg-panel-2 disabled:opacity-40"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M11.3 2.3l2.4 2.4L5.2 13.2l-3.1.7.7-3.1z" />
              </svg>
            </button>
            <button
              type="button"
              aria-label={`标记已解决 ${item.path}`}
              title="标记为已解决（暂存）"
              disabled={!!busy}
              onClick={() => void stage(repo, [item.path])}
              className="flex h-5 w-5 items-center justify-center rounded text-emerald-400 hover:bg-panel-2 disabled:opacity-40"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M3 8.4l3.1 3.1L13 4.6" />
              </svg>
            </button>
          </>
        )}
        {canDiscard && (
          <button
            type="button"
            aria-label={`丢弃 ${item.path}`}
            title="丢弃更改"
            disabled={!!busy}
            onClick={() => onDiscard(item.path)}
            className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-red-400 disabled:opacity-40"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2" />
              <path d="M3.2 2.8v2.7h2.7" />
            </svg>
          </button>
        )}
        {(groupKey === "untracked" || groupKey === "unstaged") && (
          <button
            type="button"
            aria-label={`忽略 ${item.path}`}
            title="加入 .gitignore"
            disabled={!!busy}
            onClick={() => void ignorePath(repo, item.path)}
            className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="5" />
              <path d="M4.5 11.5l7-7" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}

export function GitSidebar() {
  const repos = useGit((s) => s.repos);
  const rootRepos = useGit((s) => s.rootRepos);
  const activeRepo = useGit((s) => s.activeRepo);
  const gitView = useGit((s) => s.gitView);
  const busy = useGit((s) => s.busy);
  const notice = useGit((s) => s.notice);
  const logs = useGit((s) => s.logs);
  const discover = useGit((s) => s.discover);
  const refresh = useGit((s) => s.refresh);
  const setActiveRepo = useGit((s) => s.setActiveRepo);
  const setSidebarMode = useGit((s) => s.setSidebarMode);
  const setGitView = useGit((s) => s.setGitView);
  const openBranchPanel = useGit((s) => s.openBranchPanel);
  const openDiff = useGit((s) => s.openDiff);
  const openReview = useGit((s) => s.openReview);
  const openCommitDetail = useGit((s) => s.openCommitDetail);
  const stage = useGit((s) => s.stage);
  const unstage = useGit((s) => s.unstage);
  const discard = useGit((s) => s.discard);
  const commit = useGit((s) => s.commit);
  const fetchRepo = useGit((s) => s.fetch);
  const pullRepo = useGit((s) => s.pull);
  const pushRepo = useGit((s) => s.push);
  const abortOperation = useGit((s) => s.abortOperation);
  const refreshLog = useGit((s) => s.refreshLog);

  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const activeRoot = activeRootOf(roots, activeRootPath);

  const [message, setMessage] = useState("");
  const [amend, setAmend] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState<{ repo: string; paths: string[] } | null>(null);
  const [pendingAbort, setPendingAbort] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [changesOpen, setChangesOpen] = useState(true);
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const repo = useMemo(() => {
    if (activeRepo && repos[activeRepo]) return activeRepo;
    const projectRepo = activeRoot
      ? (rootRepos[activeRoot.path] ?? repoForPath(repos, activeRoot.path))
      : null;
    if (projectRepo) return projectRepo;
    if (activeRoot) {
      // The active project is not a Git repository; don't borrow another project's repo.
      return null;
    }
    return Object.keys(repos)[0] ?? null;
  }, [repos, rootRepos, activeRepo, activeRoot]);

  useEffect(() => {
    if (roots.length > 0 && Object.keys(repos).length === 0) {
      void discover(roots.map((r) => r.path));
    }
  }, [roots, repos, discover]);

  useEffect(() => {
    if (repo && useGit.getState().logs[repo] === undefined) {
      void refreshLog(repo);
    }
  }, [repo, refreshLog]);

  useEffect(() => {
    setMessage("");
    setAmend(false);
    setLocalError(null);
    setPendingAbort(null);
  }, [repo]);

  useEffect(() => {
    if (gitView === "history") {
      setTimelineOpen(true);
      setChangesOpen(false);
    } else {
      setChangesOpen(true);
    }
  }, [gitView]);

  const status: GitRepoStatus | null = repo ? (repos[repo] ?? null) : null;
  const commits = repo ? (logs[repo] ?? null) : null;
  const graph = useMemo(() => computeGraph(commits ?? []), [commits]);

  const groups: ChangeGroup[] = status
    ? [
        { key: "staged", title: "暂存的更改", items: status.staged },
        { key: "conflicted", title: "合并冲突", items: status.conflicted },
        { key: "unstaged", title: "更改", items: status.unstaged },
        { key: "untracked", title: "未跟踪", items: status.untracked },
      ]
    : [];
  const nonEmpty = groups.filter((g) => g.items.length > 0);
  const totalChanges = status
    ? new Set([
        ...status.staged.map((c) => c.path),
        ...status.unstaged.map((c) => c.path),
        ...status.untracked.map((c) => c.path),
        ...status.conflicted.map((c) => c.path),
      ]).size
    : 0;
  const stagedCount = status?.staged.length ?? 0;
  const stageAllPaths = status
    ? [
        ...new Set([
          ...status.conflicted.map((c) => c.path),
          ...status.unstaged.map((c) => c.path),
          ...status.untracked.map((c) => c.path),
        ]),
      ]
    : [];

  const openChange = (item: GitChange, groupKey: ChangeGroup["key"]) => {
    if (!repo) return;
    const mode =
      groupKey === "staged"
        ? "staged"
        : groupKey === "untracked"
          ? "untracked"
          : groupKey === "conflicted"
            ? "conflict"
            : "unstaged";
    openDiff({ repo, path: item.path, absPath: item.absPath, mode });
  };

  const submitCommit = async () => {
    if (!repo) return;
    const text = message.trim();
    if (!text && !amend) {
      setLocalError("提交信息不能为空");
      return;
    }
    if (!amend && stagedCount === 0) {
      setLocalError("暂存区没有可提交的更改，请先暂存文件");
      return;
    }
    setLocalError(null);
    const ok = await commit(repo, text, amend);
    if (ok) {
      setMessage("");
      setAmend(false);
    }
  };

  const confirmDiscard = async () => {
    if (!pendingDiscard) return;
    const { repo: targetRepo, paths } = pendingDiscard;
    setPendingDiscard(null);
    await discard(targetRepo, paths);
  };

  const confirmAbort = async () => {
    if (!pendingAbort) return;
    const targetRepo = pendingAbort;
    setPendingAbort(null);
    await abortOperation(targetRepo);
  };

  const toggleChanges = () => {
    if (changesOpen) {
      setChangesOpen(false);
    } else {
      setChangesOpen(true);
      if (gitView !== "changes") setGitView("changes");
    }
  };

  const showChanges = () => {
    setChangesOpen(true);
    if (gitView !== "changes") setGitView("changes");
  };

  const showHistory = () => {
    setTimelineOpen(true);
    if (repo) void refreshLog(repo);
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const opLabel = status?.operation ? (OP_LABEL[status.operation] ?? "操作") : "合并";
  const firstConflict = status?.conflicted[0] ?? null;

  return (
    <aside className="relative flex h-full w-full min-w-0 flex-1 flex-col bg-panel" data-testid="git-sidebar">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">
          源代码管理
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="切换到搜索"
            title="搜索 (Ctrl+Shift+F)"
            onClick={() => {
              setSidebarMode("search");
              useSearch.getState().requestFocus();
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <IconSearch />
          </button>
          <button
            type="button"
            aria-label="审阅模式"
            title="审阅模式（逐块暂存 / 丢弃）"
            disabled={!repo || totalChanges === 0 || !!busy}
            onClick={() => {
              if (repo) openReview(repo);
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
          >
            <IconEye />
          </button>
          <button
            type="button"
            aria-label="刷新 Git 状态"
            title="刷新 Git 状态"
            onClick={() => {
              if (repo) {
                void refresh(repo);
                if (timelineOpen) void refreshLog(repo);
              } else if (roots.length > 0) {
                void discover(roots.map((r) => r.path));
              }
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <IconRefresh />
          </button>
          <button
            type="button"
            aria-label="切换到资源管理器"
            title="资源管理器"
            onClick={() => setSidebarMode("explorer")}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <IconFolder />
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`shrink-0 border-b border-line px-3 py-1.5 text-[11px] break-words ${
            notice.kind === "error" ? "bg-red-500/10 text-red-400" : "bg-accent/10 text-accent-2"
          }`}
          title={notice.text}
        >
          {notice.text}
        </div>
      )}

      {!repo || !status ? (
        <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
          <p className="text-xs leading-relaxed text-muted">
            当前项目不在 Git 仓库中。
            <br />
            打开一个 Git 仓库文件夹后即可管理分支、更改和历史。
          </p>
          {roots.length > 0 && (
            <button
              type="button"
              onClick={() => void discover(roots.map((r) => r.path))}
              className="rounded border border-line px-3 py-1 text-xs text-muted hover:bg-panel-2 hover:text-ink"
            >
              重新检测仓库
            </button>
          )}
        </div>
      ) : (
        <>
          {Object.keys(repos).length > 1 && (
            <div className="shrink-0 border-b border-line px-2 py-1.5">
              <select
                aria-label="选择仓库"
                value={repo}
                onChange={(e) => {
                  const value = e.target.value;
                  const entry = Object.entries(rootRepos).find(([, target]) => target === value);
                  if (entry) useWorkspace.getState().setActiveProject(entry[0]);
                  setActiveRepo(value);
                  void refresh(value);
                }}
                className="h-7 w-full rounded border border-line bg-bg px-1.5 text-xs text-ink outline-none focus:border-accent/70"
              >
                {Object.keys(repos).map((r) => (
                  <option key={r} value={r}>
                    {shortRepoName(r)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="shrink-0 space-y-1.5 border-b border-line px-2 py-2">
            <button
              type="button"
              aria-label="切换分支"
              title="切换 / 新建 / 管理分支"
              onClick={() => openBranchPanel(repo)}
              className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-bg px-2 text-left text-xs hover:border-accent/60"
            >
              <IconBranch className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate text-ink">
                {status.detached ? `分离 HEAD @ ${status.branch}` : status.branch}
              </span>
              {status.upstream && (
                <span className="shrink-0 rounded bg-panel-2 px-1 font-mono text-[10px] text-muted">
                  {status.behind > 0 ? `↓${status.behind}` : ""}
                  {status.ahead > 0 ? `↑${status.ahead}` : ""}
                  {status.behind === 0 && status.ahead === 0 ? "✓" : ""}
                </span>
              )}
            </button>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate px-0.5 text-[10px] text-muted" title={status.upstream ?? undefined}>
                {status.upstream ? `上游：${status.upstream}` : "未设置上游分支"}
                {busy ? ` · ${busy}…` : ""}
              </p>
              <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-line/70 bg-bg/40 p-0.5">
                <button
                  type="button"
                  aria-label="抓取"
                  title="抓取 (fetch)：只下载远程更新，不合并到本地"
                  disabled={!!busy}
                  onClick={() => void fetchRepo(repo)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-sky-400 hover:bg-sky-500/10 disabled:opacity-40"
                >
                  <IconFetch />
                </button>
                <button
                  type="button"
                  aria-label="拉取"
                  title="拉取 (pull)：下载远程更新并合并到当前分支"
                  disabled={!!busy}
                  onClick={() => void pullRepo(repo)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40"
                >
                  <IconPull />
                </button>
                <button
                  type="button"
                  aria-label="推送"
                  title="推送 (push)：上传本地提交到远程"
                  disabled={!!busy}
                  onClick={() => void pushRepo(repo)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-accent hover:bg-accent/10 disabled:opacity-40"
                >
                  <IconPush />
                </button>
              </div>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <section
              aria-label="更改"
              className={`flex min-h-0 flex-col ${changesOpen ? "flex-1 border-b border-line" : "shrink-0"}`}
            >
              <div className="flex h-7 shrink-0 items-center gap-1 px-1.5">
                <button
                  type="button"
                  aria-label={changesOpen ? "折叠更改" : "展开更改"}
                  title={changesOpen ? "折叠更改" : "展开更改"}
                  onClick={toggleChanges}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-panel-2"
                >
                  <SmallChevron open={changesOpen} />
                </button>
                <button
                  type="button"
                  aria-label="更改"
                  onClick={showChanges}
                  className="flex min-w-0 items-center gap-1 text-[11px] font-semibold tracking-wide text-muted hover:text-ink"
                >
                  <span>
                    更改 (<span className="font-normal">{totalChanges}</span>)
                  </span>
                </button>
                <span className="min-w-0 flex-1" />
                <button
                  type="button"
                  aria-label="全部暂存所有更改"
                  title="暂存所有未暂存的更改"
                  disabled={!!busy || stageAllPaths.length === 0}
                  onClick={() => void stage(repo, stageAllPaths)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
                >
                  <IconStageAll />
                </button>
              </div>

              {changesOpen && (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="shrink-0 border-b border-line/70 p-2">
                    <div className="relative">
                      <textarea
                        aria-label="提交信息"
                        value={message}
                        onChange={(e) => {
                          setMessage(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                            e.preventDefault();
                            void submitCommit();
                          }
                        }}
                        rows={2}
                        placeholder={
                          status.detached
                            ? "提交信息（Ctrl+Enter 提交）"
                            : `消息（Ctrl+Enter 在“${status.branch}”提交）`
                        }
                        className="w-full resize-none rounded-md border border-line bg-bg px-2 py-1.5 pr-7 text-xs leading-relaxed text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
                      />
                      <span aria-hidden className="pointer-events-none absolute right-2 bottom-2 text-muted/50">
                        <IconSparkle />
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted hover:text-ink">
                        <input
                          type="checkbox"
                          checked={amend}
                          onChange={(e) => setAmend(e.target.checked)}
                          className="accent-[#f0b429]"
                        />
                        修正上次提交
                      </label>
                      <span className="text-[10px] text-muted">{stagedCount} 个已暂存</span>
                    </div>
                    {(localError || (notice && notice.kind === "error")) && (
                      <p className="mt-1.5 text-[11px] text-red-400">{localError ?? notice?.text}</p>
                    )}
                    <button
                      type="button"
                      aria-label="提交"
                      disabled={!!busy || (!amend && (stagedCount === 0 || !message.trim()))}
                      onClick={() => void submitCommit()}
                      className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-accent text-xs font-semibold text-[#1a1405] hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <IconCheck />
                      {amend ? "修正提交" : "提交"}
                    </button>
                  </div>

                  {(status.conflicted.length > 0 || status.operation) && (
                    <div
                      data-testid="conflict-guide"
                      className="mx-2 mt-2 shrink-0 rounded border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-1 font-medium text-red-300">
                        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M8 2.2l6 10.8H2z" />
                          <path d="M8 6.2v3.2M8 11.5v.1" />
                        </svg>
                        {status.conflicted.length > 0
                          ? `检测到 ${status.conflicted.length} 个冲突文件`
                          : `正在进行${opLabel}`}
                      </div>
                      <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[10px] leading-relaxed text-muted">
                        <li>打开冲突文件，编辑并保留需要的内容</li>
                        <li>删除 &lt;&lt;&lt;&lt;&lt;&lt;&lt; / ======= / &gt;&gt;&gt;&gt;&gt;&gt;&gt; 标记</li>
                        <li>点击「标记已解决」或暂存该文件</li>
                      </ol>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {firstConflict && (
                          <button
                            type="button"
                            aria-label="打开冲突文件"
                            onClick={() => void useWorkspace.getState().openFile(firstConflict.absPath)}
                            className="rounded border border-red-500/35 px-2 py-0.5 text-[10px] text-red-200 hover:bg-red-500/15"
                          >
                            打开冲突文件
                          </button>
                        )}
                        {status.operation && (
                          <button
                            type="button"
                            aria-label={`放弃${opLabel}`}
                            onClick={() => setPendingAbort(repo)}
                            className="rounded border border-line px-2 py-0.5 text-[10px] text-muted hover:bg-panel hover:text-ink"
                          >
                            放弃{opLabel}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="min-h-0 flex-1 overflow-y-auto pb-2">
                    {totalChanges === 0 ? (
                      <p className="px-3 py-6 text-center text-xs text-muted">没有更改，工作区干净。</p>
                    ) : (
                      nonEmpty.map((group) => {
                        const collapsed = !!collapsedGroups[group.key];
                        return (
                          <div key={group.key} className="mt-0.5">
                            <div className="flex h-7 items-center gap-1 px-1.5">
                              <button
                                type="button"
                                aria-label={`${collapsed ? "展开" : "折叠"}分组 ${group.title}`}
                                title={collapsed ? "展开分组" : "折叠分组"}
                                onClick={() => toggleGroup(group.key)}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-panel-2"
                              >
                                <SmallChevron open={!collapsed} />
                              </button>
                              <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-muted">
                                {group.title} ({group.items.length})
                              </span>
                              {group.key === "staged" ? (
                                <button
                                  type="button"
                                  aria-label={`全部取消暂存 ${group.title}`}
                                  title="全部取消暂存"
                                  disabled={!!busy}
                                  onClick={() =>
                                    void unstage(
                                      repo,
                                      group.items.map((c) => c.path),
                                    )
                                  }
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-50"
                                >
                                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <path d="M2.5 4.5h8M2.5 8h8M2.5 11.5h8M13.5 4.5h.1M13.5 8h.1M13.5 11.5h.1" />
                                  </svg>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={`全部暂存 ${group.title}`}
                                  title="全部暂存"
                                  disabled={!!busy}
                                  onClick={() =>
                                    void stage(
                                      repo,
                                      group.items.map((c) => c.path),
                                    )
                                  }
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-50"
                                >
                                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <path d="M8 2.5v7M5.2 6.8L8 9.6l2.8-2.8M3 12.8h10" />
                                  </svg>
                                </button>
                              )}
                            </div>
                            {!collapsed && (
                              <div className="px-1">
                                {group.items.map((item) => (
                                  <GitChangeRow
                                    key={`${group.key}-${item.path}`}
                                    repo={repo}
                                    item={item}
                                    groupKey={group.key}
                                    busy={busy}
                                    onOpen={() => openChange(item, group.key)}
                                    onDiscard={(path) => setPendingDiscard({ repo, paths: [path] })}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </section>

            <section
              aria-label="时间线"
              className={`flex min-h-0 flex-col ${timelineOpen ? "flex-1" : "shrink-0"}`}
            >
              <div className="flex h-7 shrink-0 items-center gap-1 px-1.5">
                <button
                  type="button"
                  aria-label={timelineOpen ? "折叠时间线" : "展开时间线"}
                  title={timelineOpen ? "折叠时间线" : "展开时间线"}
                  onClick={() => setTimelineOpen((v) => !v)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-panel-2"
                >
                  <SmallChevron open={timelineOpen} />
                </button>
                <button
                  type="button"
                  aria-label="历史"
                  onClick={showHistory}
                  className="flex min-w-0 items-center gap-1 text-[11px] font-semibold tracking-wide text-muted hover:text-ink"
                >
                  <IconHistory />
                  <span>时间线</span>
                </button>
                <span className="min-w-0 flex-1" />
                <button
                  type="button"
                  aria-label="刷新历史"
                  title="刷新提交历史"
                  onClick={() => {
                    if (repo) {
                      void refreshLog(repo);
                      void refresh(repo);
                    }
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M13 8a5 5 0 1 1-1.46-3.54" />
                    <path d="M13 2.8v2.6h-2.6" />
                  </svg>
                </button>
              </div>
              {timelineOpen && (
                <div className="min-h-0 flex-1 overflow-y-auto pb-2">
                  {commits === null ? (
                    <p className="px-3 py-6 text-center text-xs text-muted">正在加载提交历史…</p>
                  ) : commits.length === 0 ? (
                    <p className="px-3 py-6 text-center text-xs text-muted">暂无提交记录。</p>
                  ) : (
                    graph.rows.map((row) => (
                      <button
                        key={row.commit.hash}
                        type="button"
                        aria-label={`提交 ${row.commit.shortHash}`}
                        title={`${row.commit.hash}\n${row.commit.author} · ${row.commit.date}\n${row.commit.subject}`}
                        onClick={() => void openCommitDetail(repo, row.commit)}
                        className="flex w-full items-center gap-1 pr-2 text-left hover:bg-panel-2"
                      >
                        <GraphCell row={row} maxLanes={graph.maxLanes} />
                        <span className="min-w-0 flex-1 py-1">
                          <span className="flex flex-wrap items-center gap-1">
                            {row.commit.refs.map((ref) => (
                              <span
                                key={ref}
                                className={`rounded px-1 text-[10px] leading-4 ${refBadgeClass(ref)}`}
                              >
                                {refLabel(ref)}
                              </span>
                            ))}
                            <span className="min-w-0 truncate text-[12px] text-ink">
                              {row.commit.subject}
                            </span>
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted">
                            <span className="font-mono">{row.commit.shortHash}</span>
                            <span className="min-w-0 truncate">{row.commit.author}</span>
                            <span className="ml-auto shrink-0">{shortTime(row.commit.date)}</span>
                          </span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {pendingAbort && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingAbort(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">放弃{opLabel}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定放弃当前{opLabel}吗？工作区会恢复到{opLabel}前的状态，冲突文件中的手动修改将丢失。此操作无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingAbort(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                aria-label={`确认放弃${opLabel}`}
                onClick={() => void confirmAbort()}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400"
              >
                放弃{opLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDiscard && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingDiscard(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">丢弃更改</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定丢弃对 {pendingDiscard.paths.length} 个文件的未暂存更改吗？
              已跟踪文件的更改无法恢复；未跟踪文件会移到回收站。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingDiscard(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                aria-label="确认丢弃"
                onClick={() => void confirmDiscard()}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400"
              >
                丢弃
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
