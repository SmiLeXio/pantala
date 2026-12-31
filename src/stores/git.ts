import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";

import {
  formatError,
  gitApplyPatch,
  gitBranches,
  gitCheckout,
  gitCommit,
  gitCommitFiles,
  gitCreateBranch,
  gitDeleteBranch,
  gitDiscard,
  gitFetch,
  gitFindRepo,
  gitIgnorePath,
  gitLog,
  gitMerge,
  gitOperationAction,
  gitOutputClear,
  gitOutputList,
  gitPull,
  gitPush,
  gitReflog,
  gitReflogReset,
  gitRenameBranch,
  gitResolveConflict,
  gitStashApply,
  gitStashDrop,
  gitStashList,
  gitStashPush,
  gitStage,
  gitStatus,
  gitTagCreate,
  gitTagDelete,
  gitTags,
  gitUnstage,
  gitWorktreeAdd,
  gitWorktreePrune,
  gitWorktreeRemove,
  gitWorktrees,
  readFile,
  writeFileAtomic,
  type AppError,
  type GitBranch,
  type GitChange,
  type GitCommit,
  type GitDiffMode,
  type GitMergeResult,
  type GitOperationEvent,
  type GitOutputEntry,
  type GitProgress,
  type GitPullResult,
  type GitReflogEntry,
  type GitRepoStatus,
  type GitStashEntry,
  type GitTag,
  type GitWorktree,
} from "../lib/tauri";
import { useTerminals } from "./terminal";
import { useWorkspace } from "./workspace";
import { perfStat } from "../lib/perf";
import { notify, type NotifyAction } from "../lib/notify";

export type SidebarMode = "explorer" | "git" | "search" | "db" | "remote";
export type GitView = "changes" | "history" | "stashes" | "tags";
/** Which slice of uncommitted changes the Git panel shows / reviews. */
export type ReviewScope = "all" | "staged" | "unstaged";

export interface GitDiffTarget {
  repo: string;
  path: string;
  absPath: string;
  mode: GitDiffMode;
  rev?: string;
  /** Optional extra label shown in the diff header (e.g. commit subject). */
  title?: string;
}

export interface GitCommitDetailState {
  repo: string;
  commit: GitCommit;
  files: GitChange[];
  loading: boolean;
}

export type WorktreeRemoveOutcome =
  | { ok: true; message: string }
  | { ok: false; code: string; text: string };

export interface RunningGitOperation {
  id: string;
  repo: string;
  op: string;
  progress?: GitProgress | null;
  text?: string | null;
  queued?: number | null;
}

export type MergeOutcome =
  | { ok: true; result: GitMergeResult }
  | { ok: false; code: string; text: string };

/** User-facing conflict choices, independent of git's ours/theirs naming. */
export type ConflictChoice = "current" | "incoming" | "both" | "mark";

/**
 * Map a semantic choice to git's `--ours` / `--theirs`.
 *
 * During a rebase HEAD is the upstream branch being rebased onto, so git's
 * `ours` is the incoming upstream version and `theirs` is the local commit
 * being replayed (the current branch's version). Merge and cherry-pick keep
 * the intuitive mapping: ours = current branch, theirs = incoming.
 */
export function conflictModeFor(
  operation: string | null | undefined,
  choice: ConflictChoice,
): "ours" | "theirs" | "both" | "mark" {
  if (choice === "current") return operation === "rebase" ? "theirs" : "ours";
  if (choice === "incoming") return operation === "rebase" ? "ours" : "theirs";
  return choice;
}

interface GitState {
  repos: Record<string, GitRepoStatus>;
  rootRepos: Record<string, string>;
  activeRepo: string | null;
  sidebarMode: SidebarMode;
  gitView: GitView;
  branchPanelOpen: boolean;
  diffView: GitDiffTarget | null;
  /** Incremented whenever the working tree/index changes so open diffs reload. */
  diffVersion: number;
  reviewOpen: boolean;
  reviewRepo: string | null;
  commitDetail: GitCommitDetailState | null;
  logs: Record<string, GitCommit[]>;
  branches: GitBranch[];
  branchesRepo: string | null;
  worktrees: GitWorktree[];
  worktreesRepo: string | null;
  stashes: GitStashEntry[];
  stashesRepo: string | null;
  tags: GitTag[];
  tagsRepo: string | null;
  reflog: GitReflogEntry[];
  reflogRepo: string | null;
  busy: string | null;
  outputEntries: GitOutputEntry[];
  outputOpen: boolean;
  outputActive: boolean;
  outputFocusId: number | null;
  operation: RunningGitOperation | null;

  discover: (rootPaths: string[]) => Promise<void>;
  refresh: (repo?: string) => Promise<void>;
  refreshForPath: (path: string) => Promise<void>;
  refreshLog: (repo?: string) => Promise<void>;
  setActiveRepo: (repo: string | null) => void;
  setSidebarMode: (mode: SidebarMode) => void;
  setGitView: (view: GitView) => void;
  setBranchPanelOpen: (open: boolean) => void;
  openBranchPanel: (repo?: string) => void;
  openDiff: (target: GitDiffTarget) => void;
  closeDiff: () => void;
  openReview: (repo?: string, scope?: ReviewScope) => void;
  closeReview: () => void;
  reviewScope: ReviewScope;
  applyHunk: (
    target: GitDiffTarget,
    patch: string,
    cached: boolean,
    reverse: boolean,
    message: string,
  ) => Promise<boolean>;
  saveWorktreeFile: (target: GitDiffTarget, text: string) => Promise<boolean>;
  openCommitDetail: (repo: string, commit: GitCommit) => Promise<void>;
  closeCommitDetail: () => void;
  loadBranches: (repo: string) => Promise<void>;
  loadWorktrees: (repo: string) => Promise<void>;
  loadStashes: (repo: string) => Promise<void>;
  loadTags: (repo: string) => Promise<void>;
  loadReflog: (repo: string) => Promise<void>;
  /** Stash current changes (`git stash push -u`). */
  stashPush: (repo: string, message?: string | null, includeUntracked?: boolean) => Promise<boolean>;
  /** Apply (keep) or pop (drop on success) a stash entry by its numeric index. */
  stashApply: (repo: string, index: number, pop: boolean) => Promise<boolean>;
  stashDrop: (repo: string, index: number) => Promise<boolean>;
  tagCreate: (
    repo: string,
    name: string,
    message?: string | null,
    target?: string | null,
  ) => Promise<boolean>;
  tagDelete: (repo: string, name: string) => Promise<boolean>;
  reflogReset: (repo: string, hash: string, mode: "soft" | "mixed" | "hard") => Promise<boolean>;
  /** Create a linked worktree; resolves with its absolute path, or null on failure. */
  createWorktree: (repo: string, name: string, base?: string | null) => Promise<string | null>;
  /** Remove a listed linked worktree; `force` is only sent after explicit user confirmation. */
  removeWorktree: (repo: string, path: string, force?: boolean) => Promise<WorktreeRemoveOutcome>;
  /** Prune stale worktree records and refresh the worktree list. */
  pruneWorktrees: (repo: string) => Promise<boolean>;
  /** Merge a local branch into the current branch and refresh status/log. */
  mergeBranch: (repo: string, branch: string) => Promise<MergeOutcome>;
  stage: (repo: string, paths: string[]) => Promise<boolean>;
  unstage: (repo: string, paths: string[]) => Promise<boolean>;
  discard: (repo: string, paths: string[]) => Promise<boolean>;
  ignorePath: (repo: string, relPath: string) => Promise<boolean>;
  commit: (repo: string, message: string, amend: boolean) => Promise<boolean>;
  /** Stage pending tracked changes (and conflicts), then commit; untracked files stay out unless already staged. */
  commitTracked: (repo: string, message: string, amend: boolean) => Promise<boolean>;
  checkout: (repo: string, name: string, dirtyMode?: "carry" | "stash") => Promise<boolean>;
  createBranch: (repo: string, name: string) => Promise<boolean>;
  renameBranch: (repo: string, oldName: string, newName: string) => Promise<boolean>;
  deleteBranch: (repo: string, name: string, force: boolean) => Promise<boolean>;
  fetch: (repo: string) => Promise<boolean>;
  pull: (repo: string, strategy?: string) => Promise<GitPullResult | null>;
  push: (repo: string) => Promise<boolean>;
  /** Write worktree text produced by block-level conflict resolution (keeps encoding / EOL). */
  applyConflictText: (target: GitDiffTarget, text: string) => Promise<boolean>;
  resolveConflict: (repo: string, path: string, choice: ConflictChoice) => Promise<boolean>;
  operationAction: (repo: string, action: "continue" | "skip" | "abort") => Promise<boolean>;
  abortOperation: (repo: string) => Promise<boolean>;
  openOutput: (focusId?: number | null) => void;
  closeOutput: () => void;
  setOutputActive: (active: boolean) => void;
  loadOutput: () => Promise<void>;
  clearOutput: () => Promise<void>;
  /** Reset Git state and overlays when the Git module is turned off. */
  shutdown: () => void;
}

/** Normalise paths for prefix comparison (Windows case-insensitive). */
function normPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Find the repository containing `path` (longest matching root wins). */
export function repoForPath(repos: Record<string, GitRepoStatus>, path: string | null | undefined): string | null {
  if (!path) return null;
  const target = normPath(path);
  let best: string | null = null;
  let bestLen = -1;
  for (const root of Object.keys(repos)) {
    const r = normPath(root);
    if ((target === r || target.startsWith(r + "/")) && r.length > bestLen) {
      best = root;
      bestLen = r.length;
    }
  }
  return best;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function dirName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
}

/** Reload clean editor tabs under `repo` after a reset/stash rewrote the worktree. */
function syncRepoTabs(repo: string) {
  const base = normPath(repo);
  for (const tab of useWorkspace.getState().tabs) {
    const target = normPath(tab.path);
    if (target.startsWith(`${base}/`)) {
      void useWorkspace.getState().syncTabFromDisk(tab.id, tab.path);
    }
  }
}

const OPERATION_LABELS: Record<string, string> = {
  fetch: "获取中",
  pull: "拉取中",
  push: "推送中",
  checkout: "切换分支中",
  merge: "合并中",
  "worktree-add": "新建工作树中",
  "worktree-remove": "移除工作树中",
  "worktree-prune": "清理工作树中",
  "branch-create": "新建分支中",
  "branch-rename": "重命名分支中",
  "branch-delete": "删除分支中",
  "stash-push": "暂存更改中",
  "stash-apply": "应用暂存中",
  "stash-pop": "弹出暂存中",
  "stash-drop": "删除暂存中",
  "tag-create": "创建标签中",
  "tag-delete": "删除标签中",
  reset: "重置分支中",
  commit: "提交中",
  stage: "暂存中",
  unstage: "取消暂存中",
  discard: "丢弃更改中",
  abort: "放弃操作中",
  apply: "应用补丁中",
};

export function gitOperationLabel(op: string): string {
  return OPERATION_LABELS[op] ?? `${op}…`;
}

/** Short status-bar / button text for a running queue operation, e.g. 「拉取中 45%」. */
export function gitOperationStatus(
  op: RunningGitOperation | null,
  repo?: string | null,
): string | null {
  if (!op) return null;
  if (repo && normPath(op.repo) !== normPath(repo)) return null;
  const label = gitOperationLabel(op.op);
  if (op.progress?.percent != null) {
    return `${label} ${op.progress.percent}%`;
  }
  if (op.text) return `${label} · ${op.text}`;
  return label;
}

interface FailureContext {
  repo?: string | null;
  retry?: () => void;
}

function executeGitErrorAction(
  command: string,
  appErr: Partial<AppError>,
  context: FailureContext,
  label: string,
  navigate: () => void,
): boolean {
  const repo = context.repo ?? "";
  switch (command) {
    case "view-output":
      useGit.getState().openOutput(appErr.outlogId ?? null);
      return true;
    case "retry":
      if (!context.retry) return false;
      context.retry();
      return true;
    case "pull":
      if (!repo) return false;
      void useGit.getState().pull(repo, "auto");
      return true;
    case "pull-rebase":
      if (!repo) return false;
      void useGit.getState().pull(repo, "rebase");
      return true;
    case "pull-merge":
      if (!repo) return false;
      void useGit.getState().pull(repo, "merge");
      return true;
    case "view-conflict": {
      const first = repo ? useGit.getState().repos[repo]?.conflicted[0] : undefined;
      useGit.getState().setSidebarMode("git");
      useGit.getState().setGitView("changes");
      if (first) void useWorkspace.getState().openFile(first.absPath);
      return true;
    }
    case "commit":
    case "stage-all":
      navigate();
      return true;
    case "settings":
      useWorkspace.getState().setSettingsOpen(true);
      return true;
    case "credentials":
      notify.info("请在系统凭据管理器中更新 Git 凭据，然后重试", {
        description: `${label}需要访问远程仓库的登录凭据`,
      });
      return true;
    default:
      return false;
  }
}

function notifyFailure(label: string, err: unknown, key?: string, context: FailureContext = {}) {
  const appErr = err as Partial<AppError> | null;
  if (appErr && typeof appErr.code === "string" && typeof appErr.message === "string") {
    const isGit = appErr.code.startsWith("git.");
    const actions: NotifyAction[] = [];
    const seen = new Set<string>();
    const pushAction = (actionLabel: string, command: string, onClick: () => void) => {
      if (seen.has(command)) return;
      seen.add(command);
      actions.push({ label: actionLabel, onClick, testId: `toast-action-${command}` });
    };
    const navigateToChanges = () => {
      useGit.getState().setSidebarMode("git");
      useGit.getState().setGitView("changes");
    };
    for (const action of appErr.actions ?? []) {
      if (!action || typeof action.command !== "string") continue;
      const handler = () =>
        executeGitErrorAction(action.command, appErr, context, label, navigateToChanges);
      // Probe support cheaply by command name; unsupported backend actions stay hidden
      // so every rendered button actually does something.
      const supported = new Set([
        "view-output",
        "retry",
        "pull",
        "pull-rebase",
        "pull-merge",
        "view-conflict",
        "commit",
        "stage-all",
        "settings",
        "credentials",
      ]);
      if (!supported.has(action.command)) continue;
      if (action.command === "retry" && !context.retry) continue;
      if (
        (action.command === "pull" ||
          action.command === "pull-rebase" ||
          action.command === "pull-merge") &&
        !context.repo
      ) {
        continue;
      }
      pushAction(action.label || action.command, action.command, handler);
    }
    if (isGit) {
      pushAction("查看输出", "view-output", () =>
        useGit.getState().openOutput(appErr.outlogId ?? null),
      );
    }
    notify.error(appErr.message, {
      description:
        appErr.title && appErr.title !== appErr.message ? appErr.title : undefined,
      detail: typeof appErr.detail === "string" && appErr.detail ? appErr.detail : undefined,
      key: key ?? `git-${label}-${appErr.code}`,
      actions: actions.length > 0 ? actions : undefined,
      duration: isGit ? 12000 : undefined,
    });
    return;
  }
  notify.error(`${label}失败`, {
    description: formatError(err),
    key: key ?? `git-${label}`,
  });
}

let gitEventsInitialized = false;

/** Listen for Git output log and write-operation progress events from Rust. */
export async function initGitEvents(): Promise<void> {
  if (gitEventsInitialized) return;
  gitEventsInitialized = true;
  try {
    await listen<GitOutputEntry>("git://output", (event) => {
      const entry = event.payload;
      useGit.setState((state) => {
        const index = state.outputEntries.findIndex((item) => item.id === entry.id);
        if (index === -1) {
          return { outputEntries: [...state.outputEntries, entry] };
        }
        const next = state.outputEntries.slice();
        next[index] = entry;
        return { outputEntries: next };
      });
    });
    await listen<GitOperationEvent>("git://operation", (event) => {
      const payload = event.payload;
      useGit.setState((state) => {
        if (payload.phase === "done" || payload.phase === "failed") {
          if (state.operation?.id === payload.id) return { operation: null };
          return {};
        }
        const next: RunningGitOperation = {
          id: payload.id,
          repo: payload.repo,
          op: payload.op,
          progress: payload.progress ?? state.operation?.progress ?? null,
          text: payload.text ?? null,
          queued: payload.queued ?? 0,
        };
        return { operation: next };
      });
    });
  } catch {
    gitEventsInitialized = false;
  }
}

export const useGit = create<GitState>((set, get) => {
  const op = async (
    label: string,
    fn: () => Promise<string | void>,
    context?: FailureContext,
  ): Promise<boolean> => {
    set({ busy: label });
    try {
      const msg = await fn();
      if (typeof msg === "string" && msg) {
        notify.success(msg);
      }
      return true;
    } catch (err) {
      notifyFailure(label, err, undefined, context);
      return false;
    } finally {
      set({ busy: null });
    }
  };

  const refreshRepo = async (repo: string) => {
    try {
      const startedAt = performance.now();
      const status = await gitStatus(repo);
      perfStat("git-status", performance.now() - startedAt);
      // Don't fall back to another repo here: a non-Git active project intentionally
      // leaves activeRepo null, and background refreshes must not undo that choice.
      set((s) => ({
        repos: { ...s.repos, [repo]: status },
      }));
    } catch (err) {
      notifyFailure("刷新仓库状态", err, `git-refresh-${repo}`, { repo });
    }
  };

  return {
    repos: {},
    rootRepos: {},
    activeRepo: null,
    sidebarMode: "explorer",
    gitView: "changes",
    branchPanelOpen: false,
    diffView: null,
    diffVersion: 0,
    reviewOpen: false,
    reviewRepo: null,
    reviewScope: "all",
    commitDetail: null,
    logs: {},
    branches: [],
    branchesRepo: null,
    worktrees: [],
    worktreesRepo: null,
    stashes: [],
    stashesRepo: null,
    tags: [],
    tagsRepo: null,
    reflog: [],
    reflogRepo: null,
    busy: null,
    outputEntries: [],
    outputOpen: false,
    outputActive: false,
    outputFocusId: null,
    operation: null,

    async discover(rootPaths) {
      if (!useWorkspace.getState().settings.modules.git) return;
      const pairs: [string, string][] = [];
      await Promise.all(
        rootPaths.map(async (root) => {
          try {
            const repo = await gitFindRepo(root);
            if (repo) pairs.push([root, repo]);
          } catch {
            // Not a repository or git unavailable: silently skip.
          }
        }),
      );
      const rootRepos: Record<string, string> = {};
      for (const [root, repo] of pairs) rootRepos[root] = repo;
      const uniqueRepos = [...new Set(pairs.map(([, repo]) => repo))];
      const repos: Record<string, GitRepoStatus> = {};
      await Promise.all(
        uniqueRepos.map(async (repo) => {
          try {
            repos[repo] = await gitStatus(repo);
          } catch {
            // Repository vanished or git failed; leave it out.
          }
        }),
      );
      const prev = get();
      const activeRepo =
        prev.activeRepo && repos[prev.activeRepo]
          ? prev.activeRepo
          : (uniqueRepos.find((r) => repos[r]) ?? null);
      set({ rootRepos, repos, activeRepo });
      if (activeRepo) void get().refreshLog(activeRepo);
    },

    async refresh(repo) {
      const state = get();
      const targets = repo ? [repo] : Object.keys(state.repos);
      await Promise.all(targets.map((r) => refreshRepo(r)));
      set((s) => ({ diffVersion: s.diffVersion + 1 }));
    },

    async refreshForPath(path) {
      const state = get();
      let repo = repoForPath(state.repos, path);
      if (!repo) {
        // The file may belong to a root that became a repo after discovery.
        try {
          repo = await gitFindRepo(path);
        } catch {
          repo = null;
        }
        if (!repo) return;
        set({ activeRepo: repo });
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return;
      }
      set((s) => ({ activeRepo: repo ?? s.activeRepo }));
      await refreshRepo(repo);
      set((s) => ({ diffVersion: s.diffVersion + 1 }));
    },

    async refreshLog(repo) {
      const target = repo ?? get().activeRepo;
      if (!target) return;
      try {
        const commits = await gitLog(target);
        set((s) => ({ logs: { ...s.logs, [target]: commits } }));
      } catch {
        // History unavailable (unborn branch, etc.).
        set((s) => ({ logs: { ...s.logs, [target]: [] } }));
      }
    },

    setActiveRepo(repo) {
      set({ activeRepo: repo });
      if (repo && !get().logs[repo]) void get().refreshLog(repo);
    },

    setSidebarMode(mode) {
      set({ sidebarMode: mode });
    },

    setGitView(view) {
      set({ gitView: view });
      if (view === "history") {
        const repo = get().activeRepo;
        if (repo) void get().refreshLog(repo);
      }
    },

    setBranchPanelOpen(open) {
      set({ branchPanelOpen: open });
    },

    openBranchPanel(repo) {
      const target = repo ?? get().activeRepo;
      set({ branchPanelOpen: true, activeRepo: target ?? get().activeRepo });
      if (target) {
        void get().loadBranches(target);
        void get().loadWorktrees(target);
      }
    },

    openDiff(target) {
      set({ diffView: target, reviewOpen: false });
    },

    closeDiff() {
      set({ diffView: null });
    },

    openReview(repo, scope) {
      const target = repo ?? get().activeRepo ?? Object.keys(get().repos)[0] ?? null;
      if (!target) return;
      set({
        reviewOpen: true,
        reviewRepo: target,
        reviewScope: scope ?? "all",
        activeRepo: target,
        diffView: null,
      });
    },

    closeReview() {
      set({ reviewOpen: false });
    },

    async applyHunk(target, patch, cached, reverse, message) {
      set({ busy: "应用补丁" });
      try {
        await gitApplyPatch(target.repo, patch, cached, reverse);
        await refreshRepo(target.repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        notify.success(message);
        return true;
      } catch (err) {
        notifyFailure("应用补丁", err, undefined, { repo: target.repo });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async saveWorktreeFile(target, text) {
      return op("保存工作区文件", async () => {
        const info = await readFile(target.absPath);
        await writeFileAtomic(target.absPath, text, info.encoding, info.eol);
        await refreshRepo(target.repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return "已保存工作区文件";
      });
    },

    async openCommitDetail(repo, commit) {
      set({ commitDetail: { repo, commit, files: [], loading: true } });
      try {
        const files = await gitCommitFiles(repo, commit.hash);
        const current = get().commitDetail;
        if (current && current.commit.hash === commit.hash && current.repo === repo) {
          set({ commitDetail: { ...current, files, loading: false } });
        }
      } catch (err) {
        notifyFailure("读取提交文件", err, undefined, { repo });
        const current = get().commitDetail;
        if (current && current.commit.hash === commit.hash) {
          set({ commitDetail: { ...current, loading: false } });
        }
      }
    },

    closeCommitDetail() {
      set({ commitDetail: null });
    },

    async loadBranches(repo) {
      try {
        const branches = await gitBranches(repo);
        set({ branches, branchesRepo: repo });
      } catch (err) {
        set({ branches: [], branchesRepo: repo });
        notifyFailure("读取分支", err, undefined, { repo });
      }
    },

    async loadWorktrees(repo) {
      try {
        const worktrees = await gitWorktrees(repo);
        set({ worktrees, worktreesRepo: repo });
      } catch (err) {
        set({ worktrees: [], worktreesRepo: repo });
        notifyFailure("读取工作树", err, undefined, { repo });
      }
    },

    async loadStashes(repo) {
      try {
        const stashes = await gitStashList(repo);
        set({ stashes, stashesRepo: repo });
      } catch (err) {
        set({ stashes: [], stashesRepo: repo });
        notifyFailure("读取暂存列表", err, undefined, { repo });
      }
    },

    async loadTags(repo) {
      try {
        const tags = await gitTags(repo);
        set({ tags, tagsRepo: repo });
      } catch (err) {
        set({ tags: [], tagsRepo: repo });
        notifyFailure("读取标签", err, undefined, { repo });
      }
    },

    async loadReflog(repo) {
      try {
        const reflog = await gitReflog(repo);
        set({ reflog, reflogRepo: repo });
      } catch (err) {
        set({ reflog: [], reflogRepo: repo });
        notifyFailure("读取 Reflog", err, undefined, { repo });
      }
    },

    async stashPush(repo, message, includeUntracked = true) {
      return op("暂存更改", async () => {
        const msg = await gitStashPush(repo, message, includeUntracked);
        await Promise.all([refreshRepo(repo), get().loadStashes(repo)]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return msg;
      }, { repo });
    },

    async stashApply(repo, index, pop) {
      const label = pop ? "弹出暂存" : "应用暂存";
      set({ busy: label });
      try {
        const result = await gitStashApply(repo, index, pop);
        await Promise.all([refreshRepo(repo), get().loadStashes(repo), get().refreshLog(repo)]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        syncRepoTabs(repo);
        if (result.status === "conflict") {
          notify.error(result.message, {
            description:
              result.conflicted.length > 0
                ? `冲突文件：${result.conflicted.join("、")}`
                : undefined,
            detail: result.detail || undefined,
            key: `git-stash-conflict-${repo}`,
            actions: [
              {
                label: "查看冲突",
                testId: "toast-action-view-conflict",
                onClick: () => {
                  const first = useGit.getState().repos[repo]?.conflicted[0];
                  useGit.getState().setSidebarMode("git");
                  useGit.getState().setGitView("changes");
                  if (first) void useWorkspace.getState().openFile(first.absPath);
                },
              },
              {
                label: "查看输出",
                testId: "toast-action-view-output",
                onClick: () => useGit.getState().openOutput(null),
              },
            ],
          });
          return false;
        }
        notify.success(result.message);
        return true;
      } catch (err) {
        await Promise.all([refreshRepo(repo), get().loadStashes(repo)]);
        notifyFailure(label, err, undefined, { repo });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async stashDrop(repo, index) {
      return op("删除暂存", async () => {
        const msg = await gitStashDrop(repo, index);
        await get().loadStashes(repo);
        return msg;
      }, { repo });
    },

    async tagCreate(repo, name, message, target) {
      return op("创建标签", async () => {
        const msg = await gitTagCreate(repo, name, message, target);
        await Promise.all([get().loadTags(repo), get().refreshLog(repo)]);
        return msg;
      }, { repo });
    },

    async tagDelete(repo, name) {
      return op("删除标签", async () => {
        const msg = await gitTagDelete(repo, name);
        await Promise.all([get().loadTags(repo), get().refreshLog(repo)]);
        return msg;
      }, { repo });
    },

    async reflogReset(repo, hash, mode) {
      set({ busy: "重置分支" });
      try {
        const msg = await gitReflogReset(repo, hash, mode);
        await Promise.all([
          refreshRepo(repo),
          get().refreshLog(repo),
          get().loadBranches(repo),
          get().loadWorktrees(repo),
          get().loadReflog(repo),
        ]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        syncRepoTabs(repo);
        notify.success(msg);
        return true;
      } catch (err) {
        await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadReflog(repo)]);
        notifyFailure("重置分支", err, undefined, { repo });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async createWorktree(repo, name, base) {
      set({ busy: "新建工作树" });
      try {
        const path = await gitWorktreeAdd(repo, name, base ?? null);
        await Promise.all([
          get().loadBranches(repo),
          get().loadWorktrees(repo),
          refreshRepo(repo),
        ]);
        notify.success(`已创建工作树 ${name}`);
        return path;
      } catch (err) {
        notifyFailure("新建工作树", err, undefined, { repo });
        return null;
      } finally {
        set({ busy: null });
      }
    },

    async removeWorktree(repo, path, force = false) {
      set({ busy: force ? "强制移除工作树" : "移除工作树" });
      try {
        const msg = await gitWorktreeRemove(repo, path, force);
        const repoPath = normPath(repo);
        const removedRepo = repoPath === normPath(path) || repoPath.startsWith(`${normPath(path)}/`);
        if (removedRepo) {
          // The active repository directory itself was removed; the workspace
          // closes that project and discovery re-selects a surviving repo.
          set({ branches: [], branchesRepo: null, worktrees: [], worktreesRepo: null });
        } else {
          await Promise.all([
            get().loadBranches(repo),
            get().loadWorktrees(repo),
            refreshRepo(repo),
            get().refreshLog(repo),
          ]);
        }
        notify.success(msg);
        return { ok: true, message: msg };
      } catch (err) {
        const appErr = err as Partial<AppError> | null;
        const code = appErr && typeof appErr.code === "string" ? appErr.code : "";
        const text = formatError(err);
        if (code !== "git.worktree_dirty") {
          notifyFailure("移除工作树", err, undefined, { repo });
        }
        return { ok: false, code, text };
      } finally {
        set({ busy: null });
      }
    },

    async pruneWorktrees(repo) {
      set({ busy: "清理失效工作树" });
      try {
        const worktrees = await gitWorktreePrune(repo);
        set({ worktrees, worktreesRepo: repo });
        await Promise.all([get().loadBranches(repo), refreshRepo(repo)]);
        notify.success("已清理失效工作树记录");
        return true;
      } catch (err) {
        notifyFailure("清理失效工作树", err, undefined, { repo, retry: () => void get().pruneWorktrees(repo) });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async stage(repo, paths) {
      if (paths.length === 0) return true;
      return op("暂存", async () => {
        await gitStage(repo, paths);
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
      }, { repo });
    },

    async unstage(repo, paths) {
      if (paths.length === 0) return true;
      return op("取消暂存", async () => {
        await gitUnstage(repo, paths);
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
      }, { repo });
    },

    async discard(repo, paths) {
      if (paths.length === 0) return true;
      return op("丢弃更改", async () => {
        await gitDiscard(repo, paths);
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return "已丢弃更改";
      }, { repo });
    },

    async ignorePath(repo, relPath) {
      return op("忽略文件", async () => {
        await gitIgnorePath(repo, relPath);
        await refreshRepo(repo);
        return `已加入 .gitignore：${relPath}`;
      }, { repo });
    },

    async commit(repo, message, amend) {
      return op("提交", async () => {
        const out = await gitCommit(repo, message, amend);
        await Promise.all([refreshRepo(repo), get().refreshLog(repo)]);
        const first = out.split("\n").find((l) => l.trim().length > 0)?.trim();
        return first ? `已提交：${first}` : "提交成功";
      }, { repo });
    },

    async commitTracked(repo, message, amend) {
      return op("提交", async () => {
        const status = get().repos[repo] ?? (await gitStatus(repo));
        const trackedPending = [
          ...new Set([...status.conflicted, ...status.unstaged].map((c) => c.path)),
        ];
        try {
          if (trackedPending.length > 0) await gitStage(repo, trackedPending);
          const out = await gitCommit(repo, message, amend);
          await Promise.all([refreshRepo(repo), get().refreshLog(repo)]);
          const first = out.split("\n").find((l) => l.trim().length > 0)?.trim();
          return first ? `已提交：${first}` : "提交成功";
        } catch (err) {
          // A failed stage/commit can still leave the index or worktree changed.
          await refreshRepo(repo);
          throw err;
        }
      }, { repo });
    },

    async checkout(repo, name, dirtyMode) {
      return op("切换分支", async () => {
        const msg = await gitCheckout(repo, name, dirtyMode);
        await Promise.all([
          refreshRepo(repo),
          get().loadBranches(repo),
          get().loadWorktrees(repo),
          get().refreshLog(repo),
        ]);
        return msg;
      }, { repo });
    },

    async createBranch(repo, name) {
      return op("新建分支", async () => {
        const msg = await gitCreateBranch(repo, name);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().loadWorktrees(repo)]);
        return msg;
      }, { repo });
    },

    async renameBranch(repo, oldName, newName) {
      return op("重命名分支", async () => {
        const msg = await gitRenameBranch(repo, oldName, newName);
        await Promise.all([
          refreshRepo(repo),
          get().loadBranches(repo),
          get().loadWorktrees(repo),
          get().refreshLog(repo),
        ]);
        return msg;
      }, { repo });
    },

    async deleteBranch(repo, name, force) {
      return op("删除分支", async () => {
        const msg = await gitDeleteBranch(repo, name, force);
        await Promise.all([get().loadBranches(repo), get().loadWorktrees(repo), get().refreshLog(repo)]);
        return msg;
      }, { repo });
    },

    async fetch(repo) {
      return op("获取中", async () => {
        const msg = await gitFetch(repo);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().refreshLog(repo)]);
        return msg;
      }, { repo, retry: () => void get().fetch(repo) });
    },

    async pull(repo, strategy = "auto") {
      set({ busy: gitOperationLabel("pull") });
      try {
        const result = await gitPull(repo, strategy);
        await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadBranches(repo)]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        if (result.status === "up_to_date") {
          notify.info(result.message);
        } else if (result.status === "conflict") {
          notify.error(result.message, {
            description:
              result.conflicted.length > 0
                ? `冲突文件：${result.conflicted.join("、")}`
                : undefined,
            detail: result.detail || undefined,
            key: `git-pull-conflict-${repo}`,
            actions: [
              {
                label: "查看输出",
                testId: "toast-action-view-output",
                onClick: () => useGit.getState().openOutput(null),
              },
            ],
          });
        } else if (result.status !== "diverged") {
          notify.success(result.message);
        }
        return result;
      } catch (err) {
        // Even a failed pull (e.g. fetch/network error) may leave refs or worktree changed.
        await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadBranches(repo)]);
        notifyFailure("拉取", err, undefined, { repo, retry: () => void get().pull(repo, strategy) });
        return null;
      } finally {
        set({ busy: null });
      }
    },

    async push(repo) {
      return op("推送中", async () => {
        const msg = await gitPush(repo);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().refreshLog(repo)]);
        return msg;
      }, { repo, retry: () => void get().push(repo) });
    },

    async mergeBranch(repo, branch) {
      set({ busy: "合并分支" });
      try {
        const result = await gitMerge(repo, branch);
        await Promise.all([
          refreshRepo(repo),
          get().loadBranches(repo),
          get().loadWorktrees(repo),
          get().refreshLog(repo),
        ]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        if (result.status === "success") {
          notify.success(result.message);
        } else if (result.status === "conflict") {
          notify.error(result.message, {
            description:
              result.conflicted.length > 0
                ? `冲突文件：${result.conflicted.join("、")}`
                : undefined,
            detail: result.detail || undefined,
            key: `git-merge-conflict-${repo}`,
            actions: [
              {
                label: "查看输出",
                testId: "toast-action-view-output",
                onClick: () => useGit.getState().openOutput(null),
              },
            ],
          });
        } else {
          notify.error(result.message, {
            detail: result.detail || undefined,
            key: `git-merge-failed-${repo}`,
            actions: [
              {
                label: "查看输出",
                testId: "toast-action-view-output",
                onClick: () => useGit.getState().openOutput(null),
              },
            ],
          });
        }
        return { ok: true, result };
      } catch (err) {
        const appErr = err as Partial<AppError> | null;
        const code = appErr && typeof appErr.code === "string" ? appErr.code : "";
        const text = formatError(err);
        if (code !== "git.merge_dirty") {
          notifyFailure("合并分支", err, undefined, { repo });
        }
        await Promise.all([
          refreshRepo(repo),
          get().loadBranches(repo),
          get().refreshLog(repo),
        ]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return { ok: false, code, text };
      } finally {
        set({ busy: null });
      }
    },

    async abortOperation(repo) {
      return get().operationAction(repo, "abort");
    },

    async applyConflictText(target, text) {
      set({ busy: "解决冲突" });
      try {
        const info = await readFile(target.absPath);
        await writeFileAtomic(target.absPath, text, info.encoding, info.eol);
        await refreshRepo(target.repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        const tabTarget = normPath(target.absPath);
        for (const tab of useWorkspace.getState().tabs) {
          if (normPath(tab.path) === tabTarget) {
            void useWorkspace.getState().syncTabFromDisk(tab.id, tab.path);
          }
        }
        return true;
      } catch (err) {
        notifyFailure("保存冲突解决结果", err, undefined, { repo: target.repo });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async resolveConflict(repo, path, choice) {
      const operation = get().repos[repo]?.operation ?? null;
      const mode = conflictModeFor(operation, choice);
      const labels: Record<ConflictChoice, string> = {
        current: "采用当前分支的版本",
        incoming: "采用传入的版本",
        both: "保留双方内容",
        mark: "标记已解决",
      };
      return op(labels[choice], async () => {
        const msg = await gitResolveConflict(repo, path, mode);
        await Promise.all([
          refreshRepo(repo),
          get().loadBranches(repo),
          get().refreshLog(repo),
        ]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        const target = normPath(`${repo.replace(/\\/g, "/")}/${path}`);
        for (const tab of useWorkspace.getState().tabs) {
          if (normPath(tab.path) === target) {
            void useWorkspace.getState().syncTabFromDisk(tab.id, tab.path);
          }
        }
        return msg;
      }, { repo });
    },

    async operationAction(repo, action) {
      const labels = {
        continue: "继续操作",
        skip: "跳过提交",
        abort: "放弃操作",
      } as const;
      const label = labels[action];
      set({ busy: label });
      try {
        const result = await gitOperationAction(repo, action);
        await Promise.all([
          refreshRepo(repo),
          get().refreshLog(repo),
          get().loadBranches(repo),
        ]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        if (result.status === "done") {
          notify.success(result.message);
        } else {
          notify.error(result.message, {
            description:
              result.conflicted.length > 0
                ? `冲突文件：${result.conflicted.join("、")}`
                : undefined,
            detail: result.detail ?? undefined,
            key: `git-operation-${action}-${repo}`,
            actions: [
              {
                label: "查看输出",
                testId: "toast-action-view-output",
                onClick: () => useGit.getState().openOutput(null),
              },
            ],
          });
        }
        return true;
      } catch (err) {
        await Promise.all([
          refreshRepo(repo),
          get().refreshLog(repo),
          get().loadBranches(repo),
        ]);
        notifyFailure(label, err, undefined, {
          repo,
          retry: () => void get().operationAction(repo, action),
        });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    openOutput(focusId) {
      if (!useWorkspace.getState().settings.modules.terminal) {
        notify.info("终端模块已关闭，无法打开 Git 输出", {
          description: "Git 输出与终端共用底部面板，可在设置 → 模块中开启终端模块",
          key: "git-output-terminal-off",
        });
        return;
      }
      set({ outputOpen: true, outputActive: true, outputFocusId: focusId ?? null });
      useTerminals.getState().setVisible(true);
    },

    shutdown() {
      set((s) => ({
        repos: {},
        rootRepos: {},
        activeRepo: null,
        sidebarMode: s.sidebarMode === "git" ? "explorer" : s.sidebarMode,
        branchPanelOpen: false,
        diffView: null,
        reviewOpen: false,
        reviewRepo: null,
        commitDetail: null,
        logs: {},
        branches: [],
        branchesRepo: null,
        worktrees: [],
        worktreesRepo: null,
        stashes: [],
        stashesRepo: null,
        tags: [],
        tagsRepo: null,
        reflog: [],
        reflogRepo: null,
        busy: null,
        outputEntries: [],
        outputOpen: false,
        outputActive: false,
        outputFocusId: null,
        operation: null,
      }));
    },

    closeOutput() {
      set({ outputOpen: false, outputActive: false, outputFocusId: null });
    },

    setOutputActive(active) {
      set({ outputActive: active, outputFocusId: active ? get().outputFocusId : null });
    },

    async loadOutput() {
      try {
        const entries = await gitOutputList();
        set({ outputEntries: entries });
      } catch {
        // Output list is best-effort; keep whatever events already delivered.
      }
    },

    async clearOutput() {
      try {
        await gitOutputClear();
        set({ outputEntries: [], outputFocusId: null });
      } catch (err) {
        notifyFailure("清空 Git 输出", err, "git-output-clear");
      }
    },
  };
});
