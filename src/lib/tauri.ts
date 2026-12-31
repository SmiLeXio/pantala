/** Thin wrappers around Tauri commands, the dialog plugin and clipboard helpers. */

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import type { ListOptions } from "./settings";

export type { ListOptions };

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface FileContent {
  /** Text with `\n` line endings. */
  content: string;
  /** `utf-8`, `utf-8-bom`, `gbk`, `utf-16le` or `utf-16be`. */
  encoding: string;
  /** `\n` or `\r\n`. */
  eol: string;
}

export interface GitErrorAction {
  label: string;
  command: string;
}

export interface AppError {
  code: string;
  message: string;
  detail?: string | null;
  title?: string | null;
  actions?: GitErrorAction[];
  outlogId?: number | null;
}

export interface QuickOpenItem {
  path: string;
  name: string;
  root: string;
  relPath: string;
  score: number;
}

export const listDir = (path: string, options: ListOptions) =>
  invoke<DirEntry[]>("list_dir", { path, options });

export const readFile = (path: string) => invoke<FileContent>("read_file", { path });

export const readBinaryFile = (path: string) => invoke<number[]>("read_binary_file", { path });

export const writeBinaryFile = (path: string, data: number[]) =>
  invoke<void>("write_binary_file", { path, data });

export const writeFileAtomic = (
  path: string,
  content: string,
  encoding = "utf-8",
  eol = "\n",
) => invoke<void>("write_file_atomic", { path, content, encoding, eol });

export const settingsPath = () => invoke<string>("settings_path");

export const createFile = (parent: string, name: string) =>
  invoke<string>("create_file", { parent, name });

export const createDir = (parent: string, name: string) =>
  invoke<string>("create_dir", { parent, name });

export const renamePath = (path: string, newName: string) =>
  invoke<string>("rename_path", { path, newName });

export const deletePath = (path: string) => invoke<void>("delete_path", { path });

export const revealInExplorer = (path: string) => invoke<void>("reveal_in_explorer", { path });

export const openExternalUrl = (url: string) => invoke<void>("open_external_url", { url });

export const getAppVersion = () => invoke<string>("app_version");

export const downloadUpdate = (args: {
  url: string;
  fileName: string;
  expectedSha256: string;
  expectedSize: number | null;
}) => invoke<string>("download_update", args);

export const installUpdate = (path: string) => invoke<void>("install_update", { path });

export const setWatchRoots = (roots: string[]) => invoke<void>("set_watch_roots", { roots });

export const watchDir = (path: string) => invoke<void>("watch_dir", { path });

export const unwatchDir = (path: string) => invoke<void>("unwatch_dir", { path });

export const searchFiles = (
  query: string,
  roots: string[],
  options: ListOptions,
  id: number,
) => invoke<void>("search_files", { query, roots, options, id });

export interface ContentSearchMatch {
  /** 1-based line number. */
  line: number;
  /** 1-based character column. */
  column: number;
  /** Match length in characters. */
  length: number;
  /** Line preview text. */
  text: string;
}

export interface ContentSearchFile {
  path: string;
  name: string;
  root: string;
  relPath: string;
  matches: ContentSearchMatch[];
}

export const searchContent = (
  query: string,
  roots: string[],
  flags: { regex: boolean; caseSensitive: boolean; wholeWord: boolean },
  options: ListOptions,
  id: number,
) =>
  invoke<void>("search_content", {
    query,
    roots,
    regex: flags.regex,
    caseSensitive: flags.caseSensitive,
    wholeWord: flags.wholeWord,
    options,
    id,
  });

export const cancelSearch = (id: number) => invoke<void>("cancel_search", { id });

export async function pickFolders(): Promise<string[]> {
  const selected = await open({
    directory: true,
    multiple: true,
    title: "选择文件夹",
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export function formatError(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as AppError;
    return e.detail ? `${e.message}（${e.detail}）` : e.message;
  }
  return String(err);
}

export async function copyText(text: string): Promise<void> {
  await invoke<void>("copy_to_clipboard", { text });
}

// ---------------------------------------------------------------------------
// Git (system git CLI through Rust)
// ---------------------------------------------------------------------------

export interface GitOutputEntry {
  id: number;
  time: number;
  repo: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface GitProgress {
  stage: string;
  percent: number | null;
  detail: string | null;
  text: string;
}

export interface GitOperationEvent {
  id: string;
  repo: string;
  op: string;
  phase: "started" | "progress" | "done" | "failed";
  progress?: GitProgress | null;
  text?: string | null;
  queued?: number | null;
  error?: AppError | null;
}

export interface GitPullResult {
  status: "up_to_date" | "fast_forward" | "merged" | "rebased" | "diverged" | "conflict";
  message: string;
  ahead: number;
  behind: number;
  operation: string | null;
  conflicted: string[];
  detail: string | null;
  preferred: string | null;
}

export interface GitConflictFile {
  path: string;
  hasBase: boolean;
  hasOurs: boolean;
  hasTheirs: boolean;
  binary: boolean;
}

export interface GitOperationStatus {
  operation: string | null;
  conflicted: string[];
  canContinue: boolean;
  canSkip: boolean;
  canAbort: boolean;
}

export interface GitOperationResult {
  status: "done" | "conflict";
  message: string;
  operation: string | null;
  conflicted: string[];
  detail: string | null;
}

export const gitConflictFiles = (repo: string) =>
  invoke<GitConflictFile[]>("git_conflict_files", { repo });

export const gitResolveConflict = (repo: string, path: string, mode: string) =>
  invoke<string>("git_resolve_conflict", { repo, path, mode });

export const gitOperationStatus = (repo: string) =>
  invoke<GitOperationStatus>("git_operation_status", { repo });

export const gitOperationAction = (repo: string, action: "continue" | "skip" | "abort") =>
  invoke<GitOperationResult>("git_operation_action", { repo, action });

export const gitOutputList = () => invoke<GitOutputEntry[]>("git_output_list");

export const gitOutputClear = () => invoke<void>("git_output_clear");

export interface GitChange {
  path: string;
  absPath: string;
  status: string;
}

export interface GitRepoStatus {
  root: string;
  branch: string;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: GitChange[];
  unstaged: GitChange[];
  untracked: GitChange[];
  conflicted: GitChange[];
  operation: string | null;
}

export interface GitBranch {
  name: string;
  shortHash: string;
  current: boolean;
  upstream: string | null;
  subject: string;
  remote: boolean;
  localName: string | null;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  date: string;
  parents: string[];
  refs: string[];
  subject: string;
}

export interface GitFilePair {
  old: string;
  new: string;
  oldLabel: string;
  newLabel: string;
}

export interface GitFileStat {
  path: string;
  additions: number;
  deletions: number;
}

export type GitDiffMode = "staged" | "unstaged" | "untracked" | "conflict" | "commit" | "stash";

export const gitFindRepo = (path: string) => invoke<string | null>("git_find_repo", { path });

type RawGitChange = Omit<GitChange, "absPath">;

function joinRepoPath(repo: string, path: string): string {
  const base = repo.replace(/[\\/]+$/, "");
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base}${sep}${sep === "\\" ? path.replace(/\//g, "\\") : path}`;
}

function withAbsPaths(changes: RawGitChange[], repo: string): GitChange[] {
  return changes.map((c) => ({ ...c, absPath: joinRepoPath(repo, c.path) }));
}

export const gitStatus = async (repo: string): Promise<GitRepoStatus> => {
  const s = await invoke<
    Omit<GitRepoStatus, "staged" | "unstaged" | "untracked" | "conflicted"> & {
      staged: RawGitChange[];
      unstaged: RawGitChange[];
      untracked: RawGitChange[];
      conflicted: RawGitChange[];
    }
  >("git_status", { repo });
  return {
    ...s,
    staged: withAbsPaths(s.staged, repo),
    unstaged: withAbsPaths(s.unstaged, repo),
    untracked: withAbsPaths(s.untracked, repo),
    conflicted: withAbsPaths(s.conflicted, repo),
  };
};

export const gitBranches = (repo: string) => invoke<GitBranch[]>("git_branches", { repo });

export interface GitWorktree {
  path: string;
  branch: string | null;
  head: string;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
  main: boolean;
  current: boolean;
}

export const gitWorktrees = (repo: string) => invoke<GitWorktree[]>("git_worktrees", { repo });

export const gitWorktreeAdd = (repo: string, name: string, base?: string | null) =>
  invoke<string>("git_worktree_add", { repo, name, base: base ?? null });

export const gitWorktreeRemove = (repo: string, path: string, force = false) =>
  invoke<string>("git_worktree_remove", { repo, path, force });

export const gitWorktreePrune = (repo: string) =>
  invoke<GitWorktree[]>("git_worktree_prune", { repo });

export interface GitMergeResult {
  status: "success" | "conflict" | "failed";
  message: string;
  branch: string;
  fastForward: boolean;
  upToDate: boolean;
  operation: string | null;
  conflicted: string[];
  detail: string | null;
}

export const gitMerge = (repo: string, branch: string) =>
  invoke<GitMergeResult>("git_merge", { repo, branch });

export const gitCheckout = (repo: string, name: string, dirtyMode?: "carry" | "stash") =>
  invoke<string>("git_checkout", { repo, name, dirtyMode: dirtyMode ?? null });

export const gitCreateBranch = (repo: string, name: string) =>
  invoke<string>("git_create_branch", { repo, name });

export const gitRenameBranch = (repo: string, oldName: string, newName: string) =>
  invoke<string>("git_rename_branch", { repo, oldName, newName });

export const gitDeleteBranch = (repo: string, name: string, force = false) =>
  invoke<string>("git_delete_branch", { repo, name, force });

export const gitStage = (repo: string, paths: string[]) => invoke<void>("git_stage", { repo, paths });

export const gitApplyPatch = (repo: string, patch: string, cached: boolean, reverse: boolean) =>
  invoke<void>("git_apply_patch", { repo, patch, cached, reverse });

export const gitAbortOperation = (repo: string) =>
  invoke<string>("git_abort_operation", { repo });

// Embedded terminal (PTY sessions bridged through events).
export const terminalOpen = (cwd: string, cols: number, rows: number) =>
  invoke<number>("terminal_open", { cwd, cols, rows });

export const terminalWrite = (id: number, data: string) =>
  invoke<void>("terminal_write", { id, data });

export const terminalResize = (id: number, cols: number, rows: number) =>
  invoke<void>("terminal_resize", { id, cols, rows });

export const terminalClose = (id: number) => invoke<void>("terminal_close", { id });

export const gitUnstage = (repo: string, paths: string[]) =>
  invoke<void>("git_unstage", { repo, paths });

export const gitDiscard = (repo: string, paths: string[]) =>
  invoke<void>("git_discard", { repo, paths });

export const gitIgnorePath = (repo: string, relPath: string) =>
  invoke<void>("git_ignore_path", { repo, relPath });

export const gitCommit = (repo: string, message: string, amend: boolean) =>
  invoke<string>("git_commit", { repo, message, amend });

export const gitChangeStats = (repo: string, untracked: string[]) =>
  invoke<GitFileStat[]>("git_change_stats", { repo, untracked });

export const gitCommitFiles = async (repo: string, hash: string) => {
  const files = await invoke<RawGitChange[]>("git_commit_files", { repo, hash });
  return withAbsPaths(files, repo);
};

export const gitLog = (repo: string, limit = 60) => invoke<GitCommit[]>("git_log", { repo, limit });

export const gitDiff = (repo: string, path: string, mode: GitDiffMode, rev?: string) =>
  invoke<string>("git_diff", { repo, path, mode, rev: rev ?? null });

export const gitFilePair = (repo: string, path: string, mode: GitDiffMode, rev?: string) =>
  invoke<GitFilePair>("git_file_pair", { repo, path, mode, rev: rev ?? null });

export const gitFetch = (repo: string) => invoke<string>("git_fetch", { repo });

export const gitPull = (repo: string, strategy?: string) =>
  invoke<GitPullResult>("git_pull", { repo, strategy: strategy ?? null });

export const gitPush = (repo: string) => invoke<string>("git_push", { repo });

export interface GitStashEntry {
  selector: string;
  index: number;
  hash: string;
  shortHash: string;
  message: string;
  date: string;
}

export interface GitStashApplyResult {
  status: "applied" | "conflict";
  message: string;
  operation: string | null;
  conflicted: string[];
  detail: string | null;
}

export interface GitTag {
  name: string;
  hash: string;
  shortHash: string;
  annotated: boolean;
  message: string;
  creator: string;
  date: string;
}

export interface GitReflogEntry {
  hash: string;
  shortHash: string;
  selector: string;
  subject: string;
  date: string;
}

export const gitStashPush = (repo: string, message?: string | null, includeUntracked = true) =>
  invoke<string>("git_stash_push", {
    repo,
    message: message ?? null,
    includeUntracked,
  });

export const gitStashList = (repo: string) => invoke<GitStashEntry[]>("git_stash_list", { repo });

export const gitStashFiles = async (repo: string, index: number) => {
  const files = await invoke<RawGitChange[]>("git_stash_files", { repo, index });
  return withAbsPaths(files, repo);
};

export const gitStashApply = (repo: string, index: number, pop: boolean) =>
  invoke<GitStashApplyResult>("git_stash_apply", { repo, index, pop });

export const gitStashDrop = (repo: string, index: number) =>
  invoke<string>("git_stash_drop", { repo, index });

export const gitTags = (repo: string) => invoke<GitTag[]>("git_tags", { repo });

export const gitTagCreate = (
  repo: string,
  name: string,
  message?: string | null,
  target?: string | null,
) =>
  invoke<string>("git_tag_create", {
    repo,
    name,
    message: message ?? null,
    target: target ?? null,
  });

export const gitTagDelete = (repo: string, name: string) =>
  invoke<string>("git_tag_delete", { repo, name });

export const gitReflog = (repo: string, limit = 100) =>
  invoke<GitReflogEntry[]>("git_reflog", { repo, limit });

export const gitReflogReset = (repo: string, hash: string, mode: "soft" | "mixed" | "hard") =>
  invoke<string>("git_reflog_reset", { repo, hash, mode });
