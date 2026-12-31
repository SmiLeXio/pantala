import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  Alert02Icon,
  CancelCircleIcon,
  CheckIcon,
  CheckmarkSquare02Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudDownloadIcon,
  CommandLineIcon,
  EyeIcon,
  FileAddIcon,
  FileEditIcon,
  FileRemoveIcon,
  FileSyncIcon,
  GitBranchIcon,
  InboxDownloadIcon,
  InboxUploadIcon,
  MinusSignSquareIcon,
  PencilEdit02Icon,
  Refresh01Icon,
  Search01Icon,
  SquareIcon,
  Undo02Icon,
  UserIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon, type IconSvgElement } from "../icons";
import { BranchCopyMenu } from "../BranchCopyMenu";
import { activeRootOf } from "../../lib/project";
import { gitChangeStats, gitConflictFiles } from "../../lib/tauri";
import { baseName, dirName, gitOperationStatus, repoForPath, useGit, type ConflictChoice, type ReviewScope } from "../../stores/git";
import { useSearch } from "../../stores/search";
import { useWorkspace } from "../../stores/workspace";
import type { GitConflictFile, GitDiffMode, GitPullResult, GitRepoStatus } from "../../lib/tauri";
import { relativeTime } from "./relativeTime";
import { StashView } from "./StashView";
import { TagView } from "./TagView";
import { ReflogView } from "./ReflogView";

type ChangeScope = ReviewScope;
type CommitMode = "tracked" | "staged";

const SCOPE_LABEL: Record<ChangeScope, string> = {
  all: "全部",
  staged: "已暂存",
  unstaged: "未暂存",
};

const SCOPE_ORDER: ChangeScope[] = ["all", "staged", "unstaged"];

const OP_LABEL: Record<string, string> = {
  merge: "合并",
  rebase: "变基",
  "cherry-pick": "拣选",
};

interface FileStat {
  additions: number;
  deletions: number;
}

type StatMap = Record<string, FileStat>;

const EMPTY_STATS: StatMap = {};
/**
 * Eager `git diff --numstat` over a huge changeset (e.g. 5000 files) can take
 * seconds, so per-row stats are only computed for ordinary-sized change sets.
 */
const STATS_FILE_LIMIT = 200;

interface TrackedRow {
  group: "tracked";
  path: string;
  absPath: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
}

interface UntrackedRow {
  group: "untracked";
  path: string;
  absPath: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
}

type ChangeRowData = TrackedRow | UntrackedRow;

function uniquePaths(items: { path: string }[]): string[] {
  return [...new Set(items.map((c) => c.path))];
}

function refBadgeClass(ref: string): string {
  if (ref === "HEAD" || ref.startsWith("HEAD -> ")) return "bg-accent/20 text-accent-2";
  if (ref.startsWith("tag: ")) return "bg-panel-2 text-muted";
  if (ref.includes("/")) return "bg-sky-500/20 text-sky-400";
  return "bg-emerald-500/15 text-emerald-400";
}

function refLabel(ref: string): string {
  if (ref.startsWith("HEAD -> ")) return ref.slice(8);
  if (ref.startsWith("tag: ")) return `标签 ${ref.slice(5)}`;
  return ref;
}

function SmallChevron({ open }: { open: boolean }) {
  return (
    <UiIcon
      icon={ChevronRightIcon}
      size={12}
      strokeWidth={1.9}
      className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
    />
  );
}

function StatusIcon({ status }: { status: string }) {
  const code = status === "?" ? "U" : status === "!" ? "!" : status.toUpperCase();
  let icon: IconSvgElement = FileEditIcon;
  let color = "text-[#e8a33d]";
  let label = "已修改";
  if (code === "A") {
    icon = FileAddIcon;
    color = "text-emerald-400";
    label = "新增";
  } else if (code === "D") {
    icon = FileRemoveIcon;
    color = "text-red-400";
    label = "已删除";
  } else if (code === "R" || code === "C") {
    icon = FileSyncIcon;
    color = "text-sky-400";
    label = code === "R" ? "已重命名" : "已复制";
  } else if (code === "T") {
    icon = FileSyncIcon;
    color = "text-muted";
    label = "类型变更";
  } else if (code === "U") {
    icon = FileAddIcon;
    color = "text-emerald-400";
    label = "未跟踪";
  } else if (code === "!") {
    icon = Alert02Icon;
    color = "text-red-400";
    label = "合并冲突";
  }
  return (
    <span title={label} aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center ${color}`}>
      <UiIcon icon={icon} size={15} strokeWidth={1.7} />
    </span>
  );
}

function StageCheckbox({
  checked,
  mixed = false,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  const icon = mixed ? MinusSignSquareIcon : checked ? CheckmarkSquare02Icon : SquareIcon;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? "mixed" : checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors disabled:opacity-40 ${
        checked || mixed ? "text-accent-2 hover:bg-accent/10" : "text-muted/70 hover:bg-panel-2 hover:text-ink"
      }`}
    >
      <UiIcon icon={icon} size={15} strokeWidth={1.7} />
    </button>
  );
}

function RowAction({
  label,
  title,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  title: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex h-5 w-5 items-center justify-center rounded ${
        danger ? "text-muted hover:bg-panel hover:text-red-400" : "text-muted hover:bg-panel hover:text-ink"
      } disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

function ChangeRow({
  row,
  stat,
  selected,
  busy,
  onOpen,
  onToggleStage,
  onDiscard,
  onIgnore,
  onOpenConflict,
  conflictFile,
  onResolveConflict,
}: {
  row: ChangeRowData;
  stat: FileStat | undefined;
  selected: boolean;
  busy: string | null;
  onOpen: () => void;
  onToggleStage: () => void;
  onDiscard: () => void;
  onIgnore: () => void;
  onOpenConflict: () => void;
  conflictFile?: GitConflictFile;
  onResolveConflict: (choice: ConflictChoice) => void;
}) {
  const name = baseName(row.path);
  const dir = dirName(row.path);
  const checked = row.staged && !row.conflicted;
  const stageLabel = row.conflicted
    ? `标记已解决 ${row.path}`
    : checked
      ? `取消暂存 ${row.path}`
      : `暂存 ${row.path}`;

  return (
    <>
    <div
      data-testid="git-change-row"
      data-path={row.path}
      data-group={row.group}
      data-selected={selected ? "true" : "false"}
      className={`group relative flex h-7 items-center gap-1 rounded-[3px] pr-1 ${
        selected ? "bg-accent/10" : "hover:bg-panel-2/70"
      }`}
    >
      <button
        type="button"
        title={row.path}
        onClick={onOpen}
        className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-2 text-left text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
      >
        <StatusIcon status={row.status} />
        <span className="max-w-[60%] shrink-0 truncate text-ink">{name}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted/80">{dir}</span>
        {stat && (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums" data-testid="git-row-stats">
            <span className="text-emerald-400">+{stat.additions}</span>
            <span className="text-red-400">-{stat.deletions}</span>
          </span>
        )}
      </button>
      <div className="absolute right-7 top-1/2 z-10 hidden -translate-y-1/2 items-center gap-0.5 rounded bg-panel-2 px-0.5 shadow-sm group-hover:flex">
        {row.conflicted && (
          <>
            <RowAction
              label={`编辑冲突文件 ${row.path}`}
              title="在编辑器中打开冲突文件"
              onClick={onOpenConflict}
            >
              <UiIcon icon={PencilEdit02Icon} size={13} strokeWidth={1.6} />
            </RowAction>
            <RowAction
              label={`标记已解决 ${row.path}`}
              title="标记为已解决（暂存）"
              disabled={!!busy}
              onClick={onToggleStage}
            >
              <UiIcon icon={CheckIcon} size={13} strokeWidth={2} className="text-emerald-400" />
            </RowAction>
          </>
        )}
        {row.group === "tracked" && !row.conflicted && (row.unstaged || row.staged) && (
          <RowAction
            label={`丢弃 ${row.path}`}
            title="丢弃更改"
            danger
            disabled={!!busy}
            onClick={onDiscard}
          >
            <UiIcon icon={Undo02Icon} size={13} strokeWidth={1.7} />
          </RowAction>
        )}
        {row.group === "untracked" && (
          <RowAction
            label={`丢弃 ${row.path}`}
            title="丢弃更改"
            danger
            disabled={!!busy}
            onClick={onDiscard}
          >
            <UiIcon icon={Undo02Icon} size={13} strokeWidth={1.7} />
          </RowAction>
        )}
        {(row.group === "untracked" || (row.group === "tracked" && row.unstaged && !row.conflicted)) && (
          <RowAction
            label={`忽略 ${row.path}`}
            title="加入 .gitignore"
            disabled={!!busy}
            onClick={onIgnore}
          >
            <UiIcon icon={CancelCircleIcon} size={13} strokeWidth={1.6} />
          </RowAction>
        )}
      </div>
      <StageCheckbox
        checked={checked}
        disabled={!!busy}
        label={stageLabel}
        onToggle={onToggleStage}
      />
    </div>
    {row.conflicted && (
      <div
        className="mb-1 flex flex-wrap items-center gap-1 rounded-b-[3px] bg-red-500/5 px-2 pt-1 pb-1.5 pl-7"
        data-testid="git-conflict-actions"
        data-path={row.path}
      >
        <button
          type="button"
          data-testid="git-resolve-current"
          aria-label={`采用当前分支的版本 ${row.path}`}
          title="采用当前分支的版本（合并/拣选时为 git --ours；变基时为正在重放的本地提交，即 git --theirs）"
          disabled={!!busy}
          onClick={() => onResolveConflict("current")}
          className="rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/20 disabled:opacity-40"
        >
          当前分支
        </button>
        <button
          type="button"
          data-testid="git-resolve-incoming"
          aria-label={`采用传入的版本 ${row.path}`}
          title="采用传入的版本（合并/拣选时为 git --theirs；变基时为上游分支，即 git --ours）"
          disabled={!!busy}
          onClick={() => onResolveConflict("incoming")}
          className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
        >
          传入
        </button>
        <button
          type="button"
          data-testid="git-resolve-both"
          aria-label={`两者都保留 ${row.path}`}
          title={
            conflictFile?.binary
              ? "二进制文件无法自动合并双方内容，请选择当前分支或传入版本"
              : "保留双方内容并移除冲突标记"
          }
          disabled={!!busy || !!conflictFile?.binary}
          onClick={() => onResolveConflict("both")}
          className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
        >
          两者
        </button>
        <button
          type="button"
          data-testid="git-resolve-mark"
          aria-label={`标记已解决 ${row.path}`}
          title="标记为已解决（暂存当前文件内容）"
          disabled={!!busy}
          onClick={() => onResolveConflict("mark")}
          className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
        >
          已解决
        </button>
      </div>
    )}
    </>
  );
}

function ChangeSectionHeader({
  label,
  count,
  collapsed,
  onToggleCollapse,
  checkbox,
  testId,
  tone = "default",
}: {
  label: string;
  count: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  testId?: string;
  tone?: "default" | "danger" | "accent";
  checkbox?: {
    checked: boolean;
    label: string;
    disabled?: boolean;
    onToggle: () => void;
  };
}) {
  const labelTone =
    tone === "danger"
      ? "text-red-300"
      : tone === "accent"
        ? "text-emerald-300"
        : "text-muted";
  const pillTone =
    tone === "danger"
      ? "bg-red-500/15 text-red-300"
      : tone === "accent"
        ? "bg-emerald-500/15 text-emerald-300"
        : "bg-panel-2 text-muted";
  return (
    <div
      className="flex h-7 items-center gap-1 px-1"
      data-testid={testId}
    >
      <button
        type="button"
        aria-label={`${collapsed ? "展开" : "折叠"}分组 ${label}`}
        title={collapsed ? "展开分组" : "折叠分组"}
        onClick={onToggleCollapse}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-panel-2"
      >
        <SmallChevron open={!collapsed} />
      </button>
      <span className={`min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide ${labelTone}`}>
        {label}
      </span>
      <span className={`shrink-0 rounded px-1.5 text-[10px] font-medium leading-4 tabular-nums ${pillTone}`}>
        {count}
      </span>
      {checkbox && (
        <StageCheckbox
          checked={checkbox.checked}
          disabled={checkbox.disabled}
          label={checkbox.label}
          onToggle={checkbox.onToggle}
        />
      )}
    </div>
  );
}

export function GitSidebar() {
  const repos = useGit((s) => s.repos);
  const rootRepos = useGit((s) => s.rootRepos);
  const activeRepo = useGit((s) => s.activeRepo);
  const gitView = useGit((s) => s.gitView);
  const busy = useGit((s) => s.busy);
  const logs = useGit((s) => s.logs);
  const commitDetail = useGit((s) => s.commitDetail);
  const discover = useGit((s) => s.discover);
  const refresh = useGit((s) => s.refresh);
  const setSidebarMode = useGit((s) => s.setSidebarMode);
  const setGitView = useGit((s) => s.setGitView);
  const openBranchPanel = useGit((s) => s.openBranchPanel);
  const openDiff = useGit((s) => s.openDiff);
  const openReview = useGit((s) => s.openReview);
  const openCommitDetail = useGit((s) => s.openCommitDetail);
  const closeCommitDetail = useGit((s) => s.closeCommitDetail);
  const stage = useGit((s) => s.stage);
  const unstage = useGit((s) => s.unstage);
  const discard = useGit((s) => s.discard);
  const ignorePath = useGit((s) => s.ignorePath);
  const commit = useGit((s) => s.commit);
  const commitTracked = useGit((s) => s.commitTracked);
  const fetchRepo = useGit((s) => s.fetch);
  const pullRepo = useGit((s) => s.pull);
  const pushRepo = useGit((s) => s.push);
  const abortOperation = useGit((s) => s.abortOperation);
  const resolveConflict = useGit((s) => s.resolveConflict);
  const operationAction = useGit((s) => s.operationAction);
  const refreshLog = useGit((s) => s.refreshLog);
  const loadStashes = useGit((s) => s.loadStashes);
  const loadTags = useGit((s) => s.loadTags);
  const loadReflog = useGit((s) => s.loadReflog);
  const openOutput = useGit((s) => s.openOutput);
  const operation = useGit((s) => s.operation);
  const pullMode = useWorkspace((s) => s.settings.gitPullMode);

  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const activeRoot = activeRootOf(roots, activeRootPath);

  const [message, setMessage] = useState("");
  const [amend, setAmend] = useState(false);
  const [scope, setScope] = useState<ChangeScope>("all");
  const [commitMode, setCommitMode] = useState<CommitMode>("tracked");
  const [copyMenu, setCopyMenu] = useState<{ x: number; y: number } | null>(null);
  const closeCopyMenu = useCallback(() => setCopyMenu(null), []);
  const openCopyMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setCopyMenu({ x: event.clientX, y: event.clientY });
  };
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [pendingDiscard, setPendingDiscard] = useState<{ repo: string; paths: string[] } | null>(null);
  const [pendingAbort, setPendingAbort] = useState<string | null>(null);
  const [pullChoice, setPullChoice] = useState<{ repo: string; result: GitPullResult } | null>(null);
  const [conflictFiles, setConflictFiles] = useState<GitConflictFile[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyTab, setHistoryTab] = useState<"commits" | "reflog">("commits");
  const [localError, setLocalError] = useState<string | null>(null);
  const [stats, setStats] = useState<{ repo: string; map: StatMap; limited: boolean }>({
    repo: "",
    map: {},
    limited: false,
  });

  // The Git panel strictly follows the active project tab; no independent repo picker.
  const repo = useMemo(() => {
    if (activeRoot) {
      return rootRepos[activeRoot.path] ?? repoForPath(repos, activeRoot.path);
    }
    if (activeRepo && repos[activeRepo]) return activeRepo;
    return Object.keys(repos)[0] ?? null;
  }, [rootRepos, repos, activeRepo, activeRoot]);

  useEffect(() => {
    if (roots.length > 0 && Object.keys(repos).length === 0) {
      void discover(roots.map((r) => r.path));
    }
  }, [roots, repos, discover]);

  // Refresh both working-tree status and history whenever the active project's repo changes.
  useEffect(() => {
    if (!repo) return;
    void refresh(repo);
    void refreshLog(repo);
  }, [repo, refresh, refreshLog]);

  useEffect(() => {
    setMessage("");
    setAmend(false);
    setLocalError(null);
    setPendingAbort(null);
    setScope("all");
    setCommitMode("tracked");
    setSelectedPath(null);
    setCollapsedGroups({});
    setHistoryQuery("");
    setHistoryTab("commits");
    setCopyMenu(null);
    closeCommitDetail();
  }, [repo, closeCommitDetail]);

  const status: GitRepoStatus | null = repo ? (repos[repo] ?? null) : null;
  const commits = repo ? (logs[repo] ?? null) : null;
  const conflictKey = status?.conflicted.map((c) => c.path).join("|") ?? "";

  useEffect(() => {
    if (!repo || !conflictKey) {
      setConflictFiles([]);
      return;
    }
    let cancelled = false;
    void gitConflictFiles(repo)
      .then((files) => {
        if (!cancelled) setConflictFiles(files);
      })
      .catch(() => {
        if (!cancelled) setConflictFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [repo, conflictKey]);

  const conflictFileByPath = useMemo(() => {
    const map = new Map<string, GitConflictFile>();
    for (const file of conflictFiles) map.set(file.path, file);
    return map;
  }, [conflictFiles]);

  // Per-file line stats are fetched separately from the fast libgit2 status call.
  useEffect(() => {
    if (!repo || !status) {
      setStats((prev) =>
        prev.repo === "" && !prev.limited && Object.keys(prev.map).length === 0
          ? prev
          : { repo: "", map: {}, limited: false },
      );
      return;
    }
    const changedCount = new Set([
      ...status.staged.map((c) => c.path),
      ...status.unstaged.map((c) => c.path),
      ...status.untracked.map((c) => c.path),
      ...status.conflicted.map((c) => c.path),
    ]).size;
    if (changedCount > STATS_FILE_LIMIT) {
      setStats((prev) =>
        prev.repo === repo && prev.limited && Object.keys(prev.map).length === 0
          ? prev
          : { repo, map: {}, limited: true },
      );
      return;
    }
    let cancelled = false;
    void gitChangeStats(repo, status.untracked.map((c) => c.path))
      .then((list) => {
        if (cancelled) return;
        const map: StatMap = {};
        for (const entry of list) {
          map[entry.path] = { additions: entry.additions, deletions: entry.deletions };
        }
        setStats({ repo, map, limited: false });
      })
      .catch(() => {
        if (!cancelled) {
          setStats((prev) => (prev.repo === repo ? prev : { repo, map: {}, limited: false }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [repo, status]);
  const statsMap = stats.repo === repo ? stats.map : EMPTY_STATS;
  const statsLimited = stats.repo === repo && stats.limited;

  const trackedRows = useMemo<TrackedRow[]>(() => {
    if (!status) return [];
    const map = new Map<string, TrackedRow>();
    for (const c of status.conflicted) {
      map.set(c.path, {
        group: "tracked",
        path: c.path,
        absPath: c.absPath,
        status: "!",
        staged: false,
        unstaged: true,
        conflicted: true,
      });
    }
    for (const c of status.staged) {
      const existing = map.get(c.path);
      if (existing) {
        existing.staged = true;
      } else {
        map.set(c.path, {
          group: "tracked",
          path: c.path,
          absPath: c.absPath,
          status: c.status,
          staged: true,
          unstaged: false,
          conflicted: false,
        });
      }
    }
    for (const c of status.unstaged) {
      const existing = map.get(c.path);
      if (existing) {
        existing.unstaged = true;
        if (!existing.conflicted) existing.status = c.status;
      } else {
        map.set(c.path, {
          group: "tracked",
          path: c.path,
          absPath: c.absPath,
          status: c.status,
          staged: false,
          unstaged: true,
          conflicted: false,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
  }, [status]);

  const conflictRows = useMemo(() => trackedRows.filter((r) => r.conflicted), [trackedRows]);

  const stagedRows = useMemo<TrackedRow[]>(() => {
    if (scope === "unstaged") return [];
    return trackedRows
      .filter((r) => r.staged && !r.conflicted)
      .map((r) => ({ ...r, staged: true, unstaged: false }));
  }, [trackedRows, scope]);

  const unstagedRows = useMemo<TrackedRow[]>(() => {
    if (scope === "staged") return [];
    return trackedRows
      .filter((r) => r.unstaged && !r.conflicted)
      .map((r) => ({ ...r, staged: false, unstaged: true }));
  }, [trackedRows, scope]);

  const visibleUntracked = useMemo<UntrackedRow[]>(() => {
    if (!status || scope === "staged") return [];
    return [...status.untracked]
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((c) => ({
        group: "untracked" as const,
        path: c.path,
        absPath: c.absPath,
        status: c.status,
        staged: false,
        unstaged: true,
        conflicted: false,
      }));
  }, [status, scope]);

  const changeRows = useMemo<ChangeRowData[]>(
    () => [...unstagedRows, ...visibleUntracked],
    [unstagedRows, visibleUntracked],
  );
  const visibleConflicts = scope === "staged" ? [] : conflictRows;

  const totals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const row of [...visibleConflicts, ...stagedRows, ...changeRows]) {
      const stat = statsMap[row.path];
      if (stat) {
        additions += stat.additions;
        deletions += stat.deletions;
      }
    }
    return { additions, deletions };
  }, [visibleConflicts, stagedRows, changeRows, statsMap]);

  const totalChanges = status
    ? new Set([
        ...status.staged.map((c) => c.path),
        ...status.unstaged.map((c) => c.path),
        ...status.untracked.map((c) => c.path),
        ...status.conflicted.map((c) => c.path),
      ]).size
    : 0;
  const stagedCount = status?.staged.length ?? 0;
  const unstagedCount = status
    ? uniquePaths([...status.conflicted, ...status.unstaged, ...status.untracked]).length
    : 0;
  const scopeCounts: Record<ChangeScope, number> = {
    all: totalChanges,
    staged: stagedCount,
    unstaged: unstagedCount,
  };
  const changeStagePaths = status
    ? uniquePaths([...status.unstaged, ...status.untracked])
    : [];
  const hasTrackedChanges = trackedRows.length > 0;
  const hasVisibleChanges =
    visibleConflicts.length > 0 || stagedRows.length > 0 || changeRows.length > 0;

  const stageChanges = () => {
    if (!repo || busy || changeStagePaths.length === 0) return;
    void stage(repo, changeStagePaths);
  };

  const unstageStaged = () => {
    if (!repo || !status || busy || status.staged.length === 0) return;
    void unstage(repo, status.staged.map((c) => c.path));
  };

  const openChange = (row: ChangeRowData) => {
    if (!repo) return;
    const mode: GitDiffMode =
      row.group === "untracked"
        ? "untracked"
        : row.conflicted
          ? "conflict"
          : row.unstaged
            ? "unstaged"
            : "staged";
    setSelectedPath(row.path);
    if (gitView !== "changes") setGitView("changes");
    openDiff({ repo, path: row.path, absPath: row.absPath, mode });
  };

  const toggleRowStage = (row: ChangeRowData) => {
    if (!repo) return;
    if (row.staged && !row.conflicted) void unstage(repo, [row.path]);
    else void stage(repo, [row.path]);
  };

  const submitCommit = async (mode: CommitMode) => {
    if (!repo) return;
    const text = message.trim();
    if (!text && !amend) {
      setLocalError("提交信息不能为空");
      return;
    }
    if (!amend && status && status.conflicted.length > 0) {
      setLocalError(`仍有 ${status.conflicted.length} 个冲突文件未解决，请先解决后再提交`);
      return;
    }
    if (!amend && mode === "staged" && stagedCount === 0) {
      setLocalError("暂存区没有可提交的更改，请先勾选要提交的文件");
      return;
    }
    if (!amend && mode === "tracked" && !hasTrackedChanges) {
      setLocalError("没有可提交的已跟踪更改");
      return;
    }
    setLocalError(null);
    const ok = mode === "tracked" ? await commitTracked(repo, text, amend) : await commit(repo, text, amend);
    if (ok) {
      setMessage("");
      setAmend(false);
      setSelectedPath(null);
    }
  };

  const confirmDiscard = async () => {
    if (!pendingDiscard) return;
    const { repo: targetRepo, paths } = pendingDiscard;
    setPendingDiscard(null);
    await discard(targetRepo, paths);
  };

  const handlePull = async (targetRepo: string) => {
    const result = await pullRepo(targetRepo, pullMode);
    if (result?.status === "diverged") {
      setPullChoice({ repo: targetRepo, result });
    }
  };

  const resolvePullChoice = async (strategy: "rebase" | "merge") => {
    if (!pullChoice) return;
    const targetRepo = pullChoice.repo;
    setPullChoice(null);
    await pullRepo(targetRepo, strategy);
  };

  const confirmAbort = async () => {
    if (!pendingAbort) return;
    const targetRepo = pendingAbort;
    setPendingAbort(null);
    await abortOperation(targetRepo);
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const showHistory = () => {
    setGitView("history");
    if (repo) void refreshLog(repo);
  };

  const openScopeReview = () => {
    if (!repo) return;
    openReview(repo, scope);
  };

  const commitLabel = amend ? "修正提交" : commitMode === "tracked" ? "提交已跟踪" : "提交已暂存";
  const commitDisabled =
    !!busy ||
    (!amend &&
      (!message.trim() ||
        (commitMode === "tracked" ? trackedRows.length === 0 : stagedCount === 0)));

  const opLabel = status?.operation ? (OP_LABEL[status.operation] ?? "操作") : "合并";
  const firstConflict = status?.conflicted[0] ?? null;
  const activeCommitDetail =
    repo && commitDetail && commitDetail.repo === repo ? commitDetail : null;
  const conflictsCollapsed = !!collapsedGroups.conflicts;
  const stagedCollapsed = !!collapsedGroups.staged;
  const changesCollapsed = !!collapsedGroups.changes;
  const filteredCommits = useMemo(() => {
    if (!commits) return commits;
    const q = historyQuery.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.shortHash.toLowerCase().includes(q),
    );
  }, [commits, historyQuery]);

  return (
    <aside
      aria-label="源代码管理"
      className="relative flex h-full w-full min-w-0 flex-1 flex-col bg-panel"
      data-testid="git-sidebar"
    >
      <span className="sr-only">源代码管理</span>
      <div
        role="tablist"
        aria-label="Git 面板视图"
        className="flex h-9 shrink-0 items-stretch border-b border-line"
      >
        <button
          type="button"
          role="tab"
          aria-label={`修改 (${totalChanges})`}
          title={`修改（${totalChanges} 处更改）`}
          aria-selected={gitView === "changes"}
          onClick={() => setGitView("changes")}
          className={`relative flex min-w-0 flex-1 items-center justify-center gap-1 px-0.5 text-[11px] whitespace-nowrap transition-colors ${
            gitView === "changes"
              ? "bg-panel-2/50 font-medium text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-accent"
              : "text-muted hover:bg-panel-2/30 hover:text-ink"
          }`}
        >
          <span>修改</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-label="历史"
          aria-selected={gitView === "history"}
          onClick={showHistory}
          className={`relative flex min-w-0 flex-1 items-center justify-center px-0.5 text-[11px] whitespace-nowrap transition-colors ${
            gitView === "history"
              ? "bg-panel-2/50 font-medium text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-accent"
              : "text-muted hover:bg-panel-2/30 hover:text-ink"
          }`}
        >
          历史
        </button>
        <button
          type="button"
          role="tab"
          aria-label="暂存"
          aria-selected={gitView === "stashes"}
          onClick={() => setGitView("stashes")}
          className={`relative flex min-w-0 flex-1 items-center justify-center px-0.5 text-[11px] whitespace-nowrap transition-colors ${
            gitView === "stashes"
              ? "bg-panel-2/50 font-medium text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-accent"
              : "text-muted hover:bg-panel-2/30 hover:text-ink"
          }`}
        >
          暂存
        </button>
        <button
          type="button"
          role="tab"
          aria-label="标签"
          aria-selected={gitView === "tags"}
          onClick={() => setGitView("tags")}
          className={`relative flex min-w-0 flex-1 items-center justify-center px-0.5 text-[11px] whitespace-nowrap transition-colors ${
            gitView === "tags"
              ? "bg-panel-2/50 font-medium text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-accent"
              : "text-muted hover:bg-panel-2/30 hover:text-ink"
          }`}
        >
          标签
        </button>
        <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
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
            <UiIcon icon={Search01Icon} size={14} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            aria-label="刷新 Git 状态"
            title="刷新 Git 状态"
            onClick={() => {
              if (repo) {
                void refresh(repo);
                void refreshLog(repo);
                if (gitView === "stashes") void loadStashes(repo);
                else if (gitView === "tags") void loadTags(repo);
                else if (gitView === "history" && historyTab === "reflog") void loadReflog(repo);
              } else if (roots.length > 0) {
                void discover(roots.map((r) => r.path));
              }
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Refresh01Icon} size={14} strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {repo && status && (
        <div
          className="shrink-0 border-b border-line px-2 py-1.5"
          data-testid="git-sync-bar"
        >
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              data-testid="git-branch-button"
              aria-label="切换分支"
              title={`分支 / 工作树：${baseName(repo)} · ${status.branch}（点击切换，右键复制名称）`}
              onClick={() => openBranchPanel(repo)}
              onContextMenu={openCopyMenu}
              className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-panel-2"
            >
              <UiIcon
                icon={GitBranchIcon}
                size={14}
                strokeWidth={1.7}
                className="shrink-0 text-muted"
              />
              <span className="min-w-0 truncate text-[12px] font-medium text-ink">
                {status.detached ? `HEAD @ ${status.branch}` : status.branch}
              </span>
              {status.upstream && (
                <span
                  className="flex shrink-0 items-center gap-0.5 rounded bg-bg/60 px-1 font-mono text-[10px] text-muted"
                  title={`上游：${status.upstream}（落后 ${status.behind}，领先 ${status.ahead}）`}
                >
                  {status.behind > 0 && <span className="text-amber-400">↓{status.behind}</span>}
                  {status.ahead > 0 && <span className="text-sky-400">↑{status.ahead}</span>}
                  {status.behind === 0 && status.ahead === 0 && <span>同步</span>}
                </span>
              )}
              <UiIcon
                icon={ChevronDownIcon}
                size={12}
                strokeWidth={1.8}
                className="shrink-0 text-muted"
              />
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-label="获取"
                title="获取：下载远程更新，不自动合并到本地"
                disabled={!!busy}
                onClick={() => void fetchRepo(repo)}
                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-sky-400 hover:bg-sky-500/10 disabled:opacity-40"
              >
                <UiIcon icon={CloudDownloadIcon} size={12} strokeWidth={1.7} />
                <span>获取</span>
              </button>
              <button
                type="button"
                aria-label="拉取"
                title="拉取：获取远端更新并按策略整合到当前分支"
                disabled={!!busy}
                onClick={() => void handlePull(repo)}
                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40"
              >
                <UiIcon icon={InboxDownloadIcon} size={12} strokeWidth={1.7} />
                <span>拉取</span>
              </button>
              <button
                type="button"
                aria-label="推送"
                title="推送：把本地提交上传到远端（首次自动设置上游）"
                disabled={!!busy}
                onClick={() => void pushRepo(repo)}
                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-accent-2 hover:bg-accent/10 disabled:opacity-40"
              >
                <UiIcon icon={InboxUploadIcon} size={12} strokeWidth={1.7} />
                <span>推送</span>
              </button>
            </div>
            <button
              type="button"
              aria-label="查看 Git 输出"
              title="查看 Git 命令与原始输出"
              onClick={() => openOutput(null)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
            >
              <UiIcon icon={CommandLineIcon} size={14} strokeWidth={1.7} />
            </button>
          </div>
          {(() => {
            const progressText =
              gitOperationStatus(operation, repo) ??
              (busy ? (busy.endsWith("中") ? busy : `${busy}…`) : null);
            if (!progressText) return null;
            return (
              <div
                className="mt-1 truncate px-1.5 text-[10px] text-accent-2"
                data-testid="git-operation-progress"
                title={
                  operation?.progress?.text ??
                  (operation?.queued ? `排队中（前方 ${operation.queued} 个操作）` : progressText)
                }
              >
                {progressText}
              </div>
            );
          })()}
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
      ) : gitView === "changes" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1.5 px-2 pt-2 pb-1.5">
            <div
              role="tablist"
              aria-label="更改范围"
              className="flex min-w-0 flex-1 items-center gap-0.5"
            >
              {SCOPE_ORDER.map((key) => {
                const active = scope === key;
                const count = scopeCounts[key];
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`更改范围 ${SCOPE_LABEL[key]} (${count})`}
                    title={`查看${SCOPE_LABEL[key]}的更改`}
                    onClick={() => {
                      setScope(key);
                      setSelectedPath(null);
                    }}
                    className={`flex h-6 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 text-[11px] whitespace-nowrap transition-colors ${
                      active
                        ? "bg-accent/15 font-medium text-accent-2"
                        : "text-muted hover:bg-panel-2 hover:text-ink"
                    }`}
                  >
                    <span className="shrink-0">{SCOPE_LABEL[key]}</span>
                    <span className="shrink-0 text-[10px] tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="审阅更改"
              title="审阅当前范围：逐块查看差异与解决冲突"
              disabled={!hasVisibleChanges || !!busy}
              onClick={openScopeReview}
              className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
            >
              <UiIcon icon={EyeIcon} size={13} strokeWidth={1.7} />
              <span>审阅</span>
            </button>
            <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums" data-testid="git-total-stats">
              {statsLimited ? (
                <span className="text-muted" title="更改文件较多，已省略行数统计">
                  —
                </span>
              ) : (
                <>
                  <span className="text-emerald-400" data-testid="git-total-add">
                    +{totals.additions}
                  </span>
                  <span className="text-red-400" data-testid="git-total-del">
                    -{totals.deletions}
                  </span>
                </>
              )}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pb-2">
            {(status.conflicted.length > 0 || status.operation) && (
              <div
                data-testid="conflict-guide"
                className="mx-2 mb-1.5 rounded-md border border-red-500/30 bg-red-500/[0.07] px-2 py-1.5 text-[11px]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <UiIcon icon={Alert02Icon} size={14} strokeWidth={1.7} className="shrink-0 text-red-400" />
                  <span className="min-w-0 flex-1 truncate font-medium text-red-300">
                    {status.conflicted.length > 0
                      ? status.operation
                        ? `正在${opLabel} · ${status.conflicted.length} 个冲突文件`
                        : `${status.conflicted.length} 个冲突文件待解决`
                      : `正在进行${opLabel}`}
                  </span>
                  {firstConflict && (
                    <button
                      type="button"
                      aria-label="打开冲突文件"
                      title="在编辑器中打开冲突文件"
                      onClick={() => void useWorkspace.getState().openFile(firstConflict.absPath)}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-red-200 hover:bg-red-500/15"
                    >
                      <UiIcon icon={PencilEdit02Icon} size={12} strokeWidth={1.7} />
                    </button>
                  )}
                  {status.operation && (
                    <>
                      <button
                        type="button"
                        data-testid="git-operation-continue"
                        aria-label={`继续${opLabel}`}
                        title={
                          status.conflicted.length > 0
                            ? "请先解决所有冲突文件并标记为已解决"
                            : `继续${opLabel}`
                        }
                        disabled={!!busy || status.conflicted.length > 0}
                        onClick={() => void operationAction(repo, "continue")}
                        className="h-6 shrink-0 rounded bg-emerald-500/20 px-2 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        继续{opLabel}
                      </button>
                      {status.operation === "rebase" && (
                        <button
                          type="button"
                          data-testid="git-operation-skip"
                          aria-label="跳过当前提交"
                          title="跳过正在重放的提交（git rebase --skip）"
                          disabled={!!busy}
                          onClick={() => void operationAction(repo, "skip")}
                          className="h-6 shrink-0 rounded border border-line px-2 text-[10px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
                        >
                          跳过
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="git-operation-abort"
                        aria-label={`放弃${opLabel}`}
                        title={`放弃${opLabel}`}
                        onClick={() => setPendingAbort(repo)}
                        className="h-6 shrink-0 rounded border border-line px-2 text-[10px] text-muted hover:bg-panel hover:text-ink"
                      >
                        放弃
                      </button>
                    </>
                  )}
                </div>
                <div className="mt-0.5 flex min-w-0 items-center gap-2 pl-[20px] text-[10px] leading-relaxed text-muted">
                  <span className="min-w-0 flex-1 truncate">
                    {status.conflicted.length > 0
                      ? "打开文件可逐块合并，或直接选一侧；标记已解决会暂存该文件"
                      : "冲突已全部解决，请继续当前操作"}
                  </span>
                  {status.conflicted.length > 0 && (
                    <button
                      type="button"
                      data-testid="git-conflict-badge"
                      aria-label={`解决冲突 ${status.conflicted.length} 个文件`}
                      title="打开审阅模式解决冲突"
                      onClick={() => openReview(repo, "all")}
                      className="shrink-0 font-medium text-red-300 hover:underline"
                    >
                      审阅解决
                    </button>
                  )}
                </div>
                {status.operation === "rebase" && (
                  <p
                    className="mt-0.5 pl-[20px] text-[10px] leading-relaxed text-amber-300/90"
                    data-testid="conflict-rebase-note"
                  >
                    变基时按钮已按「当前分支 / 传入」语义对应，直接选择即可。
                  </p>
                )}
              </div>
            )}


            {!hasVisibleChanges ? (
              <p className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
                {scope === "staged"
                  ? "暂存区为空，勾选或暂存更改后会显示在这里。"
                  : scope === "unstaged"
                    ? "没有未暂存的更改，工作区干净。"
                    : "没有更改，工作区干净。"}
              </p>
            ) : (
              <div className="px-1.5">
                {visibleConflicts.length > 0 && (
                  <section data-testid="git-section-conflicts">
                    <ChangeSectionHeader
                      label="冲突"
                      count={visibleConflicts.length}
                      tone="danger"
                      collapsed={conflictsCollapsed}
                      onToggleCollapse={() => toggleGroup("conflicts")}
                    />
                    {!conflictsCollapsed &&
                      visibleConflicts.map((row) => (
                        <ChangeRow
                          key={`conflict-${row.path}`}
                          row={row}
                          stat={statsMap[row.path]}
                          selected={selectedPath === row.path}
                          busy={busy}
                          onOpen={() => openChange(row)}
                          onToggleStage={() => toggleRowStage(row)}
                          onDiscard={() => setPendingDiscard({ repo, paths: [row.path] })}
                          onIgnore={() => void ignorePath(repo, row.path)}
                          onOpenConflict={() => void useWorkspace.getState().openFile(row.absPath)}
                          conflictFile={conflictFileByPath.get(row.path)}
                          onResolveConflict={(choice) => void resolveConflict(repo, row.path, choice)}
                        />
                      ))}
                  </section>
                )}

                {stagedRows.length > 0 && (
                  <section data-testid="git-section-staged" className="mt-1">
                    <ChangeSectionHeader
                      label="已暂存"
                      count={stagedRows.length}
                      tone="accent"
                      collapsed={stagedCollapsed}
                      onToggleCollapse={() => toggleGroup("staged")}
                      checkbox={{
                        checked: true,
                        label: "取消暂存全部 已暂存",
                        disabled: !!busy,
                        onToggle: unstageStaged,
                      }}
                    />
                    {!stagedCollapsed &&
                      stagedRows.map((row) => (
                        <ChangeRow
                          key={`staged-${row.path}`}
                          row={row}
                          stat={statsMap[row.path]}
                          selected={selectedPath === row.path}
                          busy={busy}
                          onOpen={() => openChange(row)}
                          onToggleStage={() => toggleRowStage(row)}
                          onDiscard={() => setPendingDiscard({ repo, paths: [row.path] })}
                          onIgnore={() => void ignorePath(repo, row.path)}
                          onOpenConflict={() => void useWorkspace.getState().openFile(row.absPath)}
                          conflictFile={conflictFileByPath.get(row.path)}
                          onResolveConflict={(choice) => void resolveConflict(repo, row.path, choice)}
                        />
                      ))}
                  </section>
                )}

                {changeRows.length > 0 && (
                  <section data-testid="git-section-changes" className="mt-1">
                    <ChangeSectionHeader
                      label="更改"
                      count={changeRows.length}
                      collapsed={changesCollapsed}
                      onToggleCollapse={() => toggleGroup("changes")}
                      checkbox={{
                        checked: false,
                        label: "暂存全部 更改",
                        disabled: !!busy || changeStagePaths.length === 0,
                        onToggle: stageChanges,
                      }}
                    />
                    {!changesCollapsed &&
                      changeRows.map((row) => (
                        <ChangeRow
                          key={`${row.group}-${row.path}`}
                          row={row}
                          stat={statsMap[row.path]}
                          selected={selectedPath === row.path}
                          busy={busy}
                          onOpen={() => openChange(row)}
                          onToggleStage={() => toggleRowStage(row)}
                          onDiscard={() => setPendingDiscard({ repo, paths: [row.path] })}
                          onIgnore={() => void ignorePath(repo, row.path)}
                          onOpenConflict={() => void useWorkspace.getState().openFile(row.absPath)}
                          conflictFile={conflictFileByPath.get(row.path)}
                          onResolveConflict={(choice) => void resolveConflict(repo, row.path, choice)}
                        />
                      ))}
                  </section>
                )}
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-line bg-panel px-2 pt-1.5 pb-2">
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
                  void submitCommit(commitMode);
                }
              }}
              rows={2}
              placeholder={
                status.detached
                  ? "输入提交信息（Ctrl+Enter 提交）"
                  : `提交到 ${status.branch}（Ctrl+Enter 提交）`
              }
              className="w-full resize-none rounded-lg border border-line bg-bg px-2 py-1.5 text-[12px] leading-relaxed text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
            />

            {localError && (
              <p className="px-1 pt-1 text-[11px] text-red-400">{localError}</p>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="提交方式"
                className="flex min-w-0 flex-1 items-center rounded-md border border-line/60 bg-bg/40 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={commitMode === "tracked"}
                  title="提交所有已跟踪的改动（未跟踪文件不包含，除非已暂存）"
                  onClick={() => setCommitMode("tracked")}
                  className={`flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded px-1.5 text-[10.5px] whitespace-nowrap transition-colors ${
                    commitMode === "tracked"
                      ? "bg-panel-2 font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span>全部已跟踪</span>
                  <span className="shrink-0 text-[9.5px] tabular-nums opacity-70">
                    {trackedRows.length}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={commitMode === "staged"}
                  title="只提交暂存区中已有的更改"
                  onClick={() => setCommitMode("staged")}
                  className={`flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded px-1.5 text-[10.5px] whitespace-nowrap transition-colors ${
                    commitMode === "staged"
                      ? "bg-panel-2 font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span>仅暂存</span>
                  <span className="shrink-0 text-[9.5px] tabular-nums opacity-70">
                    {stagedCount}
                  </span>
                </button>
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] whitespace-nowrap text-muted hover:text-ink">
                <input
                  type="checkbox"
                  checked={amend}
                  onChange={(e) => setAmend(e.target.checked)}
                  className="accent-[#f0b429]"
                />
                修正上次
              </label>
            </div>
            <button
              type="button"
              aria-label={commitLabel}
              title={amend ? "改写上一次提交" : commitDisabled ? "填写提交信息并选择要提交的更改" : `Ctrl+Enter 提交`}
              disabled={commitDisabled}
              onClick={() => void submitCommit(commitMode)}
              className="mt-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-semibold text-[#1a1405] hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UiIcon icon={CheckIcon} size={13} strokeWidth={2.1} />
              <span>{commitLabel}</span>
              {!amend && commitMode === "staged" && (
                <span className="rounded bg-black/10 px-1.5 text-[10px] font-medium">
                  {stagedCount} 个文件
                </span>
              )}
              {!amend && commitMode === "tracked" && trackedRows.length > 0 && (
                <span className="rounded bg-black/10 px-1.5 text-[10px] font-medium">
                  {trackedRows.length} 个文件
                </span>
              )}
            </button>
          </div>
        </div>
      ) : gitView === "history" ? (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="git-history">
          <div
            role="tablist"
            aria-label="历史视图"
            className="flex shrink-0 items-center gap-0.5 border-b border-line px-2 py-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-label="提交历史"
              aria-selected={historyTab === "commits"}
              onClick={() => setHistoryTab("commits")}
              className={`h-6 min-w-0 flex-1 rounded-md px-2 text-[11px] transition-colors ${
                historyTab === "commits"
                  ? "bg-accent/15 font-medium text-accent-2"
                  : "text-muted hover:bg-panel-2 hover:text-ink"
              }`}
            >
              提交
            </button>
            <button
              type="button"
              role="tab"
              aria-label="引用日志"
              aria-selected={historyTab === "reflog"}
              onClick={() => {
                setHistoryTab("reflog");
                if (repo) void loadReflog(repo);
              }}
              className={`h-6 min-w-0 flex-1 rounded-md px-2 text-[11px] transition-colors ${
                historyTab === "reflog"
                  ? "bg-accent/15 font-medium text-accent-2"
                  : "text-muted hover:bg-panel-2 hover:text-ink"
              }`}
            >
              Reflog
            </button>
          </div>
          {historyTab === "commits" ? (
            <div
              className="min-h-0 flex-1 overflow-y-auto pb-2"
              data-testid="git-history-commits"
            >
              <div className="sticky top-0 z-10 border-b border-line bg-panel/95 px-2 py-1.5 backdrop-blur">
            <div className="relative">
              <UiIcon
                icon={Search01Icon}
                size={12}
                strokeWidth={1.8}
                className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted"
              />
              <input
                type="text"
                data-testid="git-history-filter"
                aria-label="筛选提交历史"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="筛选提交（主题 / 作者 / 哈希）"
                className="h-6 w-full rounded-md border border-line/80 bg-bg pr-6 pl-7 text-[11px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
              />
              {historyQuery && (
                <button
                  type="button"
                  aria-label="清除提交筛选"
                  title="清除筛选"
                  onClick={() => setHistoryQuery("")}
                  className="absolute top-1/2 right-1 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
                >
                  <UiIcon icon={CancelCircleIcon} size={12} strokeWidth={1.8} />
                </button>
              )}
            </div>
          </div>
          {filteredCommits === null ? (
            <p className="px-3 py-6 text-center text-xs text-muted">正在加载提交历史…</p>
          ) : filteredCommits.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted">
              {historyQuery.trim() ? "没有匹配的提交记录。" : "暂无提交记录。"}
            </p>
          ) : (
            filteredCommits.map((commitItem) => {
              const expanded =
                activeCommitDetail?.commit.hash === commitItem.hash && activeCommitDetail.repo === repo;
              return (
                <div
                  key={commitItem.hash}
                  className={`border-b border-line/50 ${expanded ? "bg-bg/20" : ""}`}
                  data-testid="git-history-item"
                  data-hash={commitItem.shortHash}
                >
                  <button
                    type="button"
                    aria-label={`提交 ${commitItem.shortHash}`}
                    aria-expanded={expanded}
                    title={`${commitItem.hash}\n${commitItem.author} · ${commitItem.date}\n${commitItem.subject}`}
                    onClick={() => {
                      if (!repo) return;
                      if (expanded) closeCommitDetail();
                      else void openCommitDetail(repo, commitItem);
                    }}
                    className="flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-panel-2/60"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {commitItem.refs.map((ref) => (
                        <span
                          key={ref}
                          className={`rounded px-1 text-[10px] leading-4 ${refBadgeClass(ref)}`}
                        >
                          {refLabel(ref)}
                        </span>
                      ))}
                      <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-ink">
                        {commitItem.subject}
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                      <UiIcon icon={UserIcon} size={12} strokeWidth={1.6} className="shrink-0" />
                      <span className="min-w-0 max-w-[45%] truncate">{commitItem.author}</span>
                      <span className="shrink-0">·</span>
                      <span className="shrink-0">{relativeTime(commitItem.date)}</span>
                      <span className="shrink-0">·</span>
                      <span className="shrink-0 font-mono text-[10.5px]">{commitItem.shortHash}</span>
                    </span>
                  </button>
                  {expanded && activeCommitDetail && (
                    <div className="border-t border-line/50 bg-bg/30 px-2 py-1.5" data-testid="git-commit-files">
                      {activeCommitDetail.loading ? (
                        <p className="px-1 py-1.5 text-[11px] text-muted">正在加载改动…</p>
                      ) : activeCommitDetail.files.length === 0 ? (
                        <p className="px-1 py-1.5 text-[11px] text-muted">没有文件改动。</p>
                      ) : (
                        activeCommitDetail.files.map((file) => (
                          <button
                            key={file.path}
                            type="button"
                            aria-label={`查看提交文件 ${file.path}`}
                            onClick={() => {
                              if (!repo) return;
                              openDiff({
                                repo,
                                path: file.path,
                                absPath: file.absPath,
                                mode: "commit",
                                rev: commitItem.hash,
                                title: commitItem.subject,
                              });
                            }}
                            className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11.5px] hover:bg-panel-2"
                          >
                            <StatusIcon status={file.status} />
                            <span className="max-w-[55%] shrink-0 truncate text-ink">
                              {baseName(file.path)}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted/80">
                              {dirName(file.path)}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted">查看</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
            </div>
          ) : (
            <ReflogView repo={repo} />
          )}
        </div>
      ) : gitView === "stashes" ? (
        <StashView repo={repo} status={status} />
      ) : (
        <TagView repo={repo} />
      )}

      {pullChoice && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPullChoice(null)}
        >
          <div
            className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            data-testid="pull-diverged-dialog"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">本地与远端已分叉</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">{pullChoice.result.message}。请选择整合远端提交的方式：</p>
            <div className="mt-4 flex flex-col gap-2 text-[12px]">
              <button
                type="button"
                data-testid="pull-choice-rebase"
                onClick={() => void resolvePullChoice("rebase")}
                className="rounded bg-accent px-3 py-1.5 font-medium text-[#1a1405] hover:bg-accent-2"
              >
                变基到远端（rebase）
              </button>
              <button
                type="button"
                data-testid="pull-choice-merge"
                onClick={() => void resolvePullChoice("merge")}
                className="rounded border border-line px-3 py-1.5 text-ink hover:bg-panel"
              >
                合并远端生成合并提交（merge）
              </button>
              <button
                type="button"
                data-testid="pull-choice-cancel"
                onClick={() => setPullChoice(null)}
                className="rounded px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
            </div>
          </div>
        </div>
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
      <BranchCopyMenu
        anchor={copyMenu}
        branchName={status?.branch ?? ""}
        worktreeName={repo ? baseName(repo) : ""}
        onClose={closeCopyMenu}
      />
    </aside>
  );
}
