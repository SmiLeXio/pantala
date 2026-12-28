import { create } from "zustand";

import {
  formatError,
  gitAbortOperation,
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
  gitPull,
  gitPush,
  gitRenameBranch,
  gitStage,
  gitStatus,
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
  type GitRepoStatus,
  type GitWorktree,
} from "../lib/tauri";
import { perfStat } from "../lib/perf";

export type SidebarMode = "explorer" | "git" | "search" | "db";
export type GitView = "changes" | "history";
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

export interface GitNotice {
  kind: "info" | "error";
  text: string;
}

export type WorktreeRemoveOutcome =
  | { ok: true; message: string }
  | { ok: false; code: string; text: string };

export interface GitToast {
  kind: "info" | "error";
  text: string;
}

export type MergeOutcome =
  | { ok: true; result: GitMergeResult }
  | { ok: false; code: string; text: string };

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
  busy: string | null;
  notice: GitNotice | null;
  toast: GitToast | null;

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
  /** Create a linked worktree; resolves with its absolute path, or null on failure. */
  createWorktree: (repo: string, name: string, base?: string | null) => Promise<string | null>;
  /** Remove a listed linked worktree; `force` is only sent after explicit user confirmation. */
  removeWorktree: (repo: string, path: string, force?: boolean) => Promise<WorktreeRemoveOutcome>;
  /** Prune stale worktree records and refresh the worktree list. */
  pruneWorktrees: (repo: string) => Promise<boolean>;
  /** Merge a local branch into the current branch and refresh status/log. */
  mergeBranch: (repo: string, branch: string) => Promise<MergeOutcome>;
  /** Show a transient floating toast notification. */
  showToast: (toast: GitToast) => void;
  clearToast: () => void;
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
  pull: (repo: string) => Promise<boolean>;
  push: (repo: string) => Promise<boolean>;
  abortOperation: (repo: string) => Promise<boolean>;
  clearNotice: () => void;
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

let noticeTimer: number | undefined;
function setNotice(set: (partial: Partial<GitState>) => void, notice: GitNotice) {
  set({ notice });
  if (noticeTimer) window.clearTimeout(noticeTimer);
  if (notice.kind === "info") {
    noticeTimer = window.setTimeout(() => set({ notice: null }), 4000);
  }
}

let toastTimer: number | undefined;
function pushToast(set: (partial: Partial<GitState>) => void, toast: GitToast) {
  set({ toast });
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => set({ toast: null }), toast.kind === "error" ? 6000 : 4000);
}

export const useGit = create<GitState>((set, get) => {
  const op = async (label: string, fn: () => Promise<string | void>): Promise<boolean> => {
    set({ busy: label });
    try {
      const msg = await fn();
      if (typeof msg === "string" && msg) {
        setNotice(set, { kind: "info", text: msg });
      }
      return true;
    } catch (err) {
      setNotice(set, { kind: "error", text: formatError(err) });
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
      setNotice(set, { kind: "error", text: formatError(err) });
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
    busy: null,
    notice: null,
    toast: null,

    async discover(rootPaths) {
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
        setNotice(set, { kind: "info", text: message });
        return true;
      } catch (err) {
        setNotice(set, { kind: "error", text: formatError(err) });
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
        setNotice(set, { kind: "error", text: formatError(err) });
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
        setNotice(set, { kind: "error", text: formatError(err) });
      }
    },

    async loadWorktrees(repo) {
      try {
        const worktrees = await gitWorktrees(repo);
        set({ worktrees, worktreesRepo: repo });
      } catch (err) {
        set({ worktrees: [], worktreesRepo: repo });
        setNotice(set, { kind: "error", text: formatError(err) });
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
        setNotice(set, { kind: "info", text: `已创建工作树 ${name}` });
        return path;
      } catch (err) {
        setNotice(set, { kind: "error", text: formatError(err) });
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
        setNotice(set, { kind: "info", text: msg });
        return { ok: true, message: msg };
      } catch (err) {
        const appErr = err as Partial<AppError> | null;
        const code = appErr && typeof appErr.code === "string" ? appErr.code : "";
        const text = formatError(err);
        if (code === "git.worktree_dirty") {
          // The dialog turns this into the explicit force-removal prompt.
          set({ notice: null });
        } else {
          setNotice(set, { kind: "error", text });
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
        setNotice(set, { kind: "info", text: "已清理失效工作树记录" });
        return true;
      } catch (err) {
        setNotice(set, { kind: "error", text: formatError(err) });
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
      });
    },

    async unstage(repo, paths) {
      if (paths.length === 0) return true;
      return op("取消暂存", async () => {
        await gitUnstage(repo, paths);
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
      });
    },

    async discard(repo, paths) {
      if (paths.length === 0) return true;
      return op("丢弃更改", async () => {
        await gitDiscard(repo, paths);
        await refreshRepo(repo);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return "已丢弃更改";
      });
    },

    async ignorePath(repo, relPath) {
      return op("忽略文件", async () => {
        await gitIgnorePath(repo, relPath);
        await refreshRepo(repo);
        return `已加入 .gitignore：${relPath}`;
      });
    },

    async commit(repo, message, amend) {
      return op("提交", async () => {
        const out = await gitCommit(repo, message, amend);
        await Promise.all([refreshRepo(repo), get().refreshLog(repo)]);
        const first = out.split("\n").find((l) => l.trim().length > 0)?.trim();
        return first ? `已提交：${first}` : "提交成功";
      });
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
      });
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
      });
    },

    async createBranch(repo, name) {
      return op("新建分支", async () => {
        const msg = await gitCreateBranch(repo, name);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().loadWorktrees(repo)]);
        return msg;
      });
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
      });
    },

    async deleteBranch(repo, name, force) {
      return op("删除分支", async () => {
        const msg = await gitDeleteBranch(repo, name, force);
        await Promise.all([get().loadBranches(repo), get().loadWorktrees(repo), get().refreshLog(repo)]);
        return msg;
      });
    },

    async fetch(repo) {
      return op("获取中", async () => {
        const msg = await gitFetch(repo);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().refreshLog(repo)]);
        return msg;
      });
    },

    async pull(repo) {
      return op("拉取中", async () => {
        try {
          const msg = await gitPull(repo);
          await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadBranches(repo)]);
          return msg;
        } catch (err) {
          // Even a failed pull (e.g. merge conflicts) changes the worktree: refresh so conflicts are listed.
          await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadBranches(repo)]);
          throw err;
        }
      });
    },

    async push(repo) {
      return op("推送中", async () => {
        const msg = await gitPush(repo);
        await Promise.all([refreshRepo(repo), get().loadBranches(repo), get().refreshLog(repo)]);
        return msg;
      });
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
          setNotice(set, { kind: "info", text: result.message });
          pushToast(set, { kind: "info", text: result.message });
        } else if (result.status === "conflict") {
          const text =
            result.conflicted.length > 0
              ? `${result.message}：${result.conflicted.join("、")}`
              : result.message;
          setNotice(set, { kind: "error", text });
          pushToast(set, { kind: "error", text: result.message });
        } else {
          const text = result.detail ? `${result.message}（${result.detail}）` : result.message;
          setNotice(set, { kind: "error", text });
          pushToast(set, { kind: "error", text });
        }
        return { ok: true, result };
      } catch (err) {
        const appErr = err as Partial<AppError> | null;
        const code = appErr && typeof appErr.code === "string" ? appErr.code : "";
        const text = formatError(err);
        if (code === "git.merge_dirty") {
          set({ notice: null });
        } else {
          setNotice(set, { kind: "error", text });
          pushToast(set, { kind: "error", text });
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

    showToast(toast) {
      pushToast(set, toast);
    },

    clearToast() {
      if (toastTimer) window.clearTimeout(toastTimer);
      set({ toast: null });
    },

    async abortOperation(repo) {
      return op("放弃操作", async () => {
        const msg = await gitAbortOperation(repo);
        await Promise.all([refreshRepo(repo), get().refreshLog(repo), get().loadBranches(repo)]);
        set((s) => ({ diffVersion: s.diffVersion + 1 }));
        return msg;
      });
    },

    clearNotice() {
      set({ notice: null });
    },
  };
});
