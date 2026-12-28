import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  Cancel01Icon,
  CheckIcon,
  Delete02Icon,
  FolderGit2Icon,
  GitBranchIcon,
  GitMergeIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { fuzzyMatch } from "../../lib/fuzzy";
import { useGit } from "../../stores/git";
import type { GitBranch, GitWorktree } from "../../lib/tauri";
import { useWorkspace } from "../../stores/workspace";
import { useTerminals } from "../../stores/terminal";

type CreateMode = { kind: "worktree"; base: string } | { kind: "branch" } | null;

type ItemKind =
  | "create-worktree"
  | "create-branch"
  | "prompt-worktree"
  | "prompt-branch"
  | "worktree"
  | "branch";

interface PaletteItem {
  key: string;
  kind: ItemKind;
  section: "create" | "worktree" | "branch" | "remote";
  label: string;
  name?: string;
  base?: string | null;
  disabled?: boolean;
  wt?: GitWorktree;
  branch?: GitBranch;
  usedBy?: GitWorktree;
}

interface WorktreeMenuState {
  x: number;
  y: number;
  wt: GitWorktree;
  name: string;
}

interface PendingWorktreeRemove {
  path: string;
  name: string;
  /** True when dirty working-tree changes or unsaved tabs need explicit force. */
  requiresForce: boolean;
  warning: string | null;
  openRootCount: number;
  openTabCount: number;
  dirtyTabCount: number;
  error: string | null;
}

interface BranchMenuState {
  x: number;
  y: number;
  name: string;
}

interface PendingMerge {
  source: string;
  target: string;
}

interface MergeBlocked {
  source: string;
  target: string;
  count: number;
}

function normPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function worktreeName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function isSameOrInside(child: string, parent: string): boolean {
  const c = normPath(child);
  const p = normPath(parent);
  return c === p || c.startsWith(`${p}/`);
}

function SectionHeader({ children }: { children: ReactNode }) {
  return (
    <p className="px-2 pt-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted uppercase">
      {children}
    </p>
  );
}

/**
 * Zed-style worktree / branch switcher. Opens as a floating palette above the
 * bottom bar: lists worktrees and branches, filters as you type, and creates a
 * new worktree or branch from the typed name.
 */
export function BranchPanel() {
  const open = useGit((s) => s.branchPanelOpen);
  const repo = useGit((s) => s.activeRepo);
  const repos = useGit((s) => s.repos);
  const branches = useGit((s) => s.branches);
  const branchesRepo = useGit((s) => s.branchesRepo);
  const worktrees = useGit((s) => s.worktrees);
  const worktreesRepo = useGit((s) => s.worktreesRepo);
  const busy = useGit((s) => s.busy);
  const notice = useGit((s) => s.notice);
  const loadBranches = useGit((s) => s.loadBranches);
  const loadWorktrees = useGit((s) => s.loadWorktrees);
  const clearNotice = useGit((s) => s.clearNotice);
  const setBranchPanelOpen = useGit((s) => s.setBranchPanelOpen);
  const checkout = useGit((s) => s.checkout);
  const createBranch = useGit((s) => s.createBranch);
  const renameBranch = useGit((s) => s.renameBranch);
  const deleteBranch = useGit((s) => s.deleteBranch);
  const createWorktree = useGit((s) => s.createWorktree);
  const removeWorktree = useGit((s) => s.removeWorktree);
  const pruneWorktrees = useGit((s) => s.pruneWorktrees);
  const mergeBranch = useGit((s) => s.mergeBranch);

  const [filter, setFilter] = useState("");
  const [createMode, setCreateMode] = useState<CreateMode>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [renaming, setRenaming] = useState<{ oldName: string; value: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ name: string } | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<{ name: string } | null>(null);
  const [wtMenu, setWtMenu] = useState<WorktreeMenuState | null>(null);
  const [pendingRemove, setPendingRemove] = useState<PendingWorktreeRemove | null>(null);
  const [branchMenu, setBranchMenu] = useState<BranchMenuState | null>(null);
  const [pendingMerge, setPendingMerge] = useState<PendingMerge | null>(null);
  const [mergeBlocked, setMergeBlocked] = useState<MergeBlocked | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setFilter("");
    setCreateMode(null);
    setSelectedIndex(0);
    setRenaming(null);
    setPendingDelete(null);
    setPendingCheckout(null);
    setWtMenu(null);
    setPendingRemove(null);
    setBranchMenu(null);
    setPendingMerge(null);
    setMergeBlocked(null);
    setLocalError(null);
    clearNotice();
    if (repo) {
      void loadBranches(repo);
      void loadWorktrees(repo);
    }
    const el = inputRef.current;
    if (el) el.focus();
  }, [open, repo, loadBranches, loadWorktrees, clearNotice]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (branchMenu) setBranchMenu(null);
      else if (mergeBlocked) setMergeBlocked(null);
      else if (pendingMerge) setPendingMerge(null);
      else if (wtMenu) setWtMenu(null);
      else if (pendingRemove) setPendingRemove(null);
      else if (pendingCheckout) setPendingCheckout(null);
      else if (pendingDelete) setPendingDelete(null);
      else if (renaming) setRenaming(null);
      else if (createMode) {
        setCreateMode(null);
        setFilter("");
      } else setBranchPanelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    open,
    createMode,
    branchMenu,
    mergeBlocked,
    pendingMerge,
    wtMenu,
    pendingRemove,
    pendingCheckout,
    pendingDelete,
    renaming,
    setBranchPanelOpen,
  ]);

  useEffect(() => {
    if (!wtMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target && typeof target.closest === "function" && target.closest('[data-testid="worktree-menu"]')) {
        return;
      }
      setWtMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setWtMenu(null);
      }
    };
    const onClose = () => setWtMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [wtMenu]);

  useEffect(() => {
    if (!branchMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target && typeof target.closest === "function" && target.closest('[data-testid="branch-menu"]')) {
        return;
      }
      setBranchMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setBranchMenu(null);
      }
    };
    const onClose = () => setBranchMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [branchMenu]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [filter, createMode]);

  const status = repo ? repos[repo] : undefined;
  const dirtyCount = status
    ? new Set([
        ...status.staged.map((c) => c.path),
        ...status.unstaged.map((c) => c.path),
        ...status.untracked.map((c) => c.path),
        ...status.conflicted.map((c) => c.path),
      ]).size
    : 0;

  const loadedBranches = branchesRepo === repo;
  const loadedWorktrees = worktreesRepo === repo;

  const worktreesReady = useMemo(
    () => (loadedWorktrees ? worktrees : []),
    [loadedWorktrees, worktrees],
  );

  const branchWorktree = useMemo(() => {
    const map = new Map<string, GitWorktree>();
    for (const wt of worktreesReady) {
      if (wt.branch) map.set(wt.branch, wt);
    }
    return map;
  }, [worktreesReady]);

  const currentBranch = status?.branch ?? "";
  const isDetached = status?.detached ?? false;
  const currentBase = isDetached || !currentBranch ? "HEAD" : currentBranch;

  const defaultRemoteBase = useMemo(() => {
    if (!loadedBranches) return null;
    const remotes = branches.filter((b) => b.remote);
    const preferred =
      remotes.find((b) => /^(origin|upstream)\/(main|master)$/.test(b.name)) ??
      remotes.find((b) => /\/(main|master)$/.test(b.name));
    return preferred?.name ?? null;
  }, [branches, loadedBranches]);

  const doCheckout = async (name: string, mode?: "carry" | "stash") => {
    if (!repo) return;
    const ok = await checkout(repo, name, mode);
    if (ok) {
      setPendingCheckout(null);
      setBranchPanelOpen(false);
    }
  };

  const requestCheckout = (name: string) => {
    setLocalError(null);
    if (dirtyCount > 0) setPendingCheckout({ name });
    else void doCheckout(name);
  };

  const submitRename = async () => {
    if (!repo || !renaming) return;
    const next = renaming.value.trim();
    if (!next) {
      setLocalError("分支名称不能为空");
      return;
    }
    if (next === renaming.oldName) {
      setRenaming(null);
      return;
    }
    setLocalError(null);
    const ok = await renameBranch(repo, renaming.oldName, next);
    if (ok) setRenaming(null);
  };

  const confirmDelete = async (name: string, force: boolean) => {
    if (!repo) return;
    const ok = await deleteBranch(repo, name, force);
    if (ok) setPendingDelete(null);
  };

  const openWorktree = async (path: string) => {
    const ws = useWorkspace.getState();
    const existing = ws.roots.find((root) => normPath(root.path) === normPath(path));
    if (existing) ws.setActiveProject(existing.path);
    else await ws.addRoots([path]);
  };

  const createWorktreeInPanel = async (name: string, base: string | null) => {
    if (!repo) return;
    const path = await createWorktree(repo, name, base);
    if (path) {
      await openWorktree(path);
      setBranchPanelOpen(false);
    }
  };

  const submitCreateBranch = async (name: string) => {
    if (!repo) return;
    const ok = await createBranch(repo, name);
    if (ok) setBranchPanelOpen(false);
  };

  const requestRemoveWorktree = (wt: GitWorktree, name?: string) => {
    if (wt.main) return;
    const ws = useWorkspace.getState();
    const openRoots = ws.roots.filter((r) => isSameOrInside(r.path, wt.path));
    const tabs = ws.tabs.filter((t) => isSameOrInside(t.path, wt.path));
    const dirtyTabCount = tabs.filter((t) => t.dirty).length;
    setWtMenu(null);
    setLocalError(null);
    setPendingRemove({
      path: wt.path,
      name: name ?? worktreeName(wt.path),
      requiresForce: dirtyTabCount > 0,
      warning:
        dirtyTabCount > 0
          ? `该目录在 Pantala 中还有 ${dirtyTabCount} 个未保存的标签页，强制移除工作树会丢失这些未保存的编辑。`
          : null,
      openRootCount: openRoots.length,
      openTabCount: tabs.length,
      dirtyTabCount,
      error: null,
    });
  };

  const closeTerminalsForPath = async (path: string) => {
    const tabs = useTerminals.getState().tabs.filter((tab) => isSameOrInside(tab.cwd, path));
    for (const tab of tabs) {
      await useTerminals.getState().closeTab(tab.id);
    }
  };

  const closeWorkspaceForPath = async (path: string) => {
    let closedTabs = 0;
    let closedRoots = 0;
    for (const tab of useWorkspace
      .getState()
      .tabs.filter((t) => isSameOrInside(t.path, path))) {
      useWorkspace.getState().closeTab(tab.id);
      closedTabs += 1;
    }
    const roots = useWorkspace
      .getState()
      .roots.filter((r) => isSameOrInside(r.path, path));
    for (const root of roots) {
      await useWorkspace.getState().removeRoot(root.path);
      closedRoots += 1;
    }
    return { closedTabs, closedRoots };
  };

  const attemptRemoveWorktree = async (force: boolean) => {
    if (!repo || !pendingRemove) return;
    const target = pendingRemove;
    if (!force && target.dirtyTabCount > 0) {
      setPendingRemove({
        ...target,
        requiresForce: true,
        warning: `该目录在 Pantala 中还有 ${target.dirtyTabCount} 个未保存的标签页，强制移除工作树会丢失这些未保存的编辑。`,
        error: null,
      });
      return;
    }
    await closeTerminalsForPath(target.path);
    const result = await removeWorktree(repo, target.path, force);
    if (!result.ok) {
      if (result.code === "git.worktree_dirty") {
        setPendingRemove({
          ...target,
          requiresForce: true,
          warning:
            result.text || "强制移除会永久丢失该工作树中未提交的改动。",
          error: null,
        });
        return;
      }
      setPendingRemove({ ...target, error: result.text });
      return;
    }
    const closed = await closeWorkspaceForPath(target.path);
    setPendingRemove(null);
    setWtMenu(null);
    const parts: string[] = [];
    if (closed.closedRoots > 0) parts.push(`${closed.closedRoots} 个项目`);
    if (closed.closedTabs > 0) parts.push(`${closed.closedTabs} 个标签页`);
    const suffix = parts.length > 0 ? `，并关闭了 ${parts.join("、")}` : "";
    useWorkspace.getState().setStatus({
      kind: "info",
      text: `${result.message}${suffix}`,
    });
  };

  const requestMergeBranch = (source: string, target: string) => {
    setBranchMenu(null);
    setLocalError(null);
    if (!repo || !target || isDetached || source === target) return;
    if (status?.operation) {
      setLocalError("当前有进行中的合并、变基或挑选操作，请先完成或放弃后再合并。");
      return;
    }
    if (dirtyCount > 0) {
      setMergeBlocked({ source, target, count: dirtyCount });
      return;
    }
    setPendingMerge({ source, target });
  };

  const confirmMerge = async () => {
    if (!repo || !pendingMerge) return;
    const { source, target } = pendingMerge;
    const outcome = await mergeBranch(repo, source);
    if (!outcome.ok) {
      setPendingMerge(null);
      if (outcome.code === "git.merge_dirty") {
        setMergeBlocked({ source, target, count: dirtyCount || 1 });
      } else {
        setLocalError(outcome.text);
      }
      return;
    }
    const result = outcome.result;
    setPendingMerge(null);
    setLocalError(null);
    const ws = useWorkspace.getState();
    if (result.status === "success") {
      setBranchPanelOpen(false);
      ws.setStatus({ kind: "info", text: result.message });
      return;
    }
    if (result.status === "conflict") {
      setBranchPanelOpen(false);
      if (!useWorkspace.getState().sidebarVisible) useWorkspace.getState().toggleSidebar();
      const git = useGit.getState();
      git.setSidebarMode("git");
      git.setGitView("changes");
      useWorkspace.getState().setStatus({ kind: "error", text: result.message });
      return;
    }
    setLocalError(result.detail ? `${result.message}（${result.detail}）` : result.message);
  };

  // -----------------------------------------------------------------------
  // Flat command list (create rows → worktrees → local branches → remotes)
  // -----------------------------------------------------------------------
  const trimmed = filter.trim();
  const flatItems: PaletteItem[] = [];
  if (open && repo) {
    const q = trimmed;
    const branchNames = new Set(
      loadedBranches ? branches.filter((b) => !b.remote).map((b) => b.name) : [],
    );
    const wtNames = new Set(
      worktreesReady.map((w) => worktreeName(w.path).toLowerCase()),
    );
    const exact =
      !!q &&
      (branches.some((b) => b.name === q) || wtNames.has(q.toLowerCase()));

    if (createMode?.kind === "branch") {
      flatItems.push({
        key: "create-branch",
        kind: "create-branch",
        section: "create",
        name: q,
        label: q ? `新建分支「${q}」并切换` : "新建分支…（继续输入名称）",
        disabled: !q || branchNames.has(q),
      });
    } else if (createMode?.kind === "worktree") {
      const exists = q ? branchNames.has(q) : false;
      flatItems.push({
        key: "create-worktree",
        kind: "create-worktree",
        section: "create",
        name: q,
        base: exists ? null : createMode.base,
        label: !q
          ? "新建工作树…（继续输入名称）"
          : exists
            ? `使用分支「${q}」新建工作树`
            : `基于 ${createMode.base} 新建工作树「${q}」`,
        disabled: !q,
      });
    } else if (q) {
      if (!exact) {
        if (branchNames.has(q)) {
          flatItems.push({
            key: "create-worktree-existing",
            kind: "create-worktree",
            section: "create",
            name: q,
            base: null,
            label: `使用分支「${q}」新建工作树`,
          });
        } else {
          const bases: string[] = [];
          const primary = defaultRemoteBase ?? currentBase;
          bases.push(primary);
          if (!bases.includes(currentBase)) bases.push(currentBase);
          for (const base of bases) {
            flatItems.push({
              key: `create-worktree-${base}`,
              kind: "create-worktree",
              section: "create",
              name: q,
              base,
              label: `基于 ${base} 新建工作树「${q}」`,
            });
          }
          flatItems.push({
            key: "create-branch",
            kind: "create-branch",
            section: "create",
            name: q,
            label: `新建分支「${q}」并切换`,
          });
        }
      }
    } else {
      const primary = defaultRemoteBase ?? currentBase;
      flatItems.push({
        key: "prompt-worktree-primary",
        kind: "prompt-worktree",
        section: "create",
        base: primary,
        label: `新建工作树（基于 ${primary}）`,
      });
      if (primary !== currentBase) {
        flatItems.push({
          key: "prompt-worktree-current",
          kind: "prompt-worktree",
          section: "create",
          base: currentBase,
          label: `新建工作树（基于 ${currentBase}）`,
        });
      }
      flatItems.push({
        key: "prompt-branch",
        kind: "prompt-branch",
        section: "create",
        label: "新建分支",
      });
    }

    const pathQuery = q.includes("/") || q.includes("\\");
    for (const wt of worktreesReady) {
      const name = worktreeName(wt.path);
      if (
        q &&
        !(
          fuzzyMatch(q, name) ||
          (wt.branch && fuzzyMatch(q, wt.branch)) ||
          (pathQuery && fuzzyMatch(q, wt.path))
        )
      ) {
        continue;
      }
      flatItems.push({
        key: `wt-${wt.path}`,
        kind: "worktree",
        section: "worktree",
        wt,
        name,
        label: name,
      });
    }

    // Show branch rows only once the worktree list is in too, so branches
    // checked out elsewhere are always annotated with their worktree.
    const listed = loadedBranches && loadedWorktrees;
    const local = listed
      ? branches.filter(
          (b) =>
            !b.remote &&
            (!q || fuzzyMatch(q, b.name) || fuzzyMatch(q, b.subject)),
        )
      : [];
    local.sort((a, b) => {
      if (q) {
        const rank = (name: string) =>
          name === q ? 0 : name.toLowerCase().startsWith(q.toLowerCase()) ? 1 : 2;
        const byQuery = rank(a.name) - rank(b.name);
        if (byQuery !== 0) return byQuery;
      }
      return (
        Number(b.current) - Number(a.current) ||
        Number(b.name === q) - Number(a.name === q) ||
        a.name.localeCompare(b.name)
      );
    });
    for (const b of local) {
      const wt = branchWorktree.get(b.name);
      const usedBy = wt && !wt.current && normPath(wt.path) !== normPath(repo) ? wt : undefined;
      flatItems.push({
        key: `br-${b.name}`,
        kind: "branch",
        section: "branch",
        branch: b,
        usedBy,
        label: b.name,
      });
    }

    const remote = loadedBranches
      ? branches
          .filter(
            (b) =>
              b.remote && (!q || fuzzyMatch(q, b.name) || fuzzyMatch(q, b.subject)),
          )
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
    for (const b of remote) {
      flatItems.push({
        key: `rb-${b.name}`,
        kind: "branch",
        section: "remote",
        branch: b,
        label: b.name,
      });
    }
  }

  const indexOf = new Map(flatItems.map((item, index) => [item.key, index]));
  const selected =
    flatItems.length === 0
      ? 0
      : Math.min(Math.max(selectedIndex, 0), flatItems.length - 1);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${selected}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (!open || !repo) return null;

  const repoName = repo.split(/[\\/]/).filter(Boolean).pop() ?? repo;
  const currentWorktree =
    worktreesReady.find((wt) => wt.current) ?? worktreesReady[0] ?? null;
  const currentWorktreeLabel = currentWorktree ? worktreeName(currentWorktree.path) : repoName;
  const prunableCount = worktreesReady.filter((wt) => wt.prunable).length;

  const createItems = flatItems.filter((item) => item.section === "create");
  const worktreeItems = flatItems.filter((item) => item.section === "worktree");
  const branchItems = flatItems.filter((item) => item.section === "branch");
  const remoteItems = flatItems.filter((item) => item.section === "remote");

  const rowTone = (index: number) =>
    index === selected
      ? "bg-ink/10 shadow-[inset_0_0_0_1px_var(--color-line)]"
      : "hover:bg-ink/5";

  const runItem = async (item: PaletteItem) => {
    if (item.disabled) return;
    setLocalError(null);
    switch (item.kind) {
      case "prompt-worktree":
        setCreateMode({ kind: "worktree", base: item.base ?? currentBase });
        setFilter("");
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      case "prompt-branch":
        setCreateMode({ kind: "branch" });
        setFilter("");
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      case "create-branch": {
        const name = (item.name ?? "").trim();
        if (!name) return;
        await submitCreateBranch(name);
        return;
      }
      case "create-worktree": {
        const name = (item.name ?? "").trim();
        if (!name) return;
        await createWorktreeInPanel(name, item.base ?? null);
        return;
      }
      case "worktree": {
        if (!item.wt) return;
        if (!item.wt.current) await openWorktree(item.wt.path);
        setBranchPanelOpen(false);
        return;
      }
      case "branch": {
        const b = item.branch;
        if (!b) return;
        if (b.current) {
          setBranchPanelOpen(false);
          return;
        }
        // The worktree list loads alongside branches; if the user picks a
        // branch before it arrives, wait for it so a branch checked out in
        // another worktree switches projects instead of failing checkout.
        let usedBy = item.usedBy;
        if (!usedBy && useGit.getState().worktreesRepo !== repo) {
          await loadWorktrees(repo);
        }
        if (!usedBy) {
          const gs = useGit.getState();
          if (gs.worktreesRepo === repo) {
            usedBy = gs.worktrees.find(
              (w) => w.branch === b.name && !w.current && normPath(w.path) !== normPath(repo),
            );
          }
        }
        if (usedBy) {
          await openWorktree(usedBy.path);
          setBranchPanelOpen(false);
          return;
        }
        requestCheckout(b.name);
        return;
      }
    }
  };

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setSelectedIndex((selected + 1) % flatItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setSelectedIndex((selected - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = flatItems[selected];
      if (item && !item.disabled) void runItem(item);
    }
  };

  const placeholder =
    createMode?.kind === "branch"
      ? "输入新分支名称并按 Enter 创建…"
      : createMode?.kind === "worktree"
        ? `输入新工作树名称并按 Enter 创建（基于 ${createMode.base}）…`
        : "查找工作树或分支，或输入名称以创建…";

  const errorText = localError || (notice && notice.kind === "error" ? notice.text : null);

  return (
    <div className="fixed inset-0 z-[70]" onMouseDown={() => setBranchPanelOpen(false)}>
      <div
        role="dialog"
        aria-label="分支面板"
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-8 left-11 flex max-h-[78vh] w-[min(620px,calc(100vw-3.5rem))] flex-col overflow-hidden rounded-xl border border-line bg-panel-2 shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
          <UiIcon icon={Search01Icon} size={15} strokeWidth={1.7} className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              if (localError) setLocalError(null);
            }}
            onKeyDown={onInputKeyDown}
            aria-label="查找工作树或分支"
            placeholder={placeholder}
            spellCheck={false}
            className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/70"
          />
          <button
            type="button"
            aria-label="新建分支"
            title="新建分支"
            onClick={() => {
              setCreateMode({ kind: "branch" });
              setFilter("");
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-ink"
          >
            <UiIcon icon={PlusSignIcon} size={15} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            aria-label="关闭分支面板"
            title="关闭 (Esc)"
            onClick={() => setBranchPanelOpen(false)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={15} strokeWidth={1.7} />
          </button>
        </div>

        {errorText && (
          <div className="shrink-0 border-b border-line bg-red-500/10 px-3 py-1.5 text-[11px] text-red-400">
            {errorText}
          </div>
        )}
        {busy && (
          <div className="shrink-0 border-b border-line px-3 py-1.5 text-[11px] text-accent-2">
            {busy}…
          </div>
        )}

        <div
          ref={listRef}
          role="listbox"
          aria-label="工作树与分支"
          className="min-h-0 flex-1 overflow-y-auto p-1.5 text-[13px]"
        >
          {createItems.map((item) => {
            const index = indexOf.get(item.key) ?? 0;
            const isSelected = index === selected;
            const disabled = !!item.disabled;
            return (
              <button
                key={item.key}
                type="button"
                data-palette-index={index}
                disabled={disabled}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => void runItem(item)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors ${
                  isSelected ? "bg-ink/10 shadow-[inset_0_0_0_1px_var(--color-line)]" : "hover:bg-ink/5"
                } disabled:cursor-default disabled:opacity-50`}
              >
                <UiIcon
                  icon={PlusSignIcon}
                  size={15}
                  strokeWidth={1.7}
                  className="shrink-0 text-accent"
                />
                <span className="min-w-0 truncate text-ink">{item.label}</span>
              </button>
            );
          })}

          {(!loadedWorktrees || worktreeItems.length > 0) && (
            <div>
              <div className="flex items-center justify-between gap-2 pr-1">
                <SectionHeader>
                  工作树{loadedWorktrees ? ` (${worktreeItems.length})` : ""}
                </SectionHeader>
                {loadedWorktrees && prunableCount > 0 && (
                  <button
                    type="button"
                    data-testid="worktree-prune"
                    disabled={!!busy}
                    aria-label="清理失效工作树记录"
                    title="清理目录已不存在的失效工作树记录"
                    onClick={() => {
                      setLocalError(null);
                      void pruneWorktrees(repo);
                    }}
                    className="rounded px-1.5 py-0.5 text-[10.5px] text-accent-2 hover:bg-ink/5 disabled:opacity-50"
                  >
                    清理失效 ({prunableCount})
                  </button>
                )}
              </div>
              {!loadedWorktrees ? (
                <p className="px-2 py-2 text-[12px] text-muted">正在加载工作树…</p>
              ) : (
                worktreeItems.map((item) => {
                  const wt = item.wt!;
                  const index = indexOf.get(item.key) ?? 0;
                  const isSelected = index === selected;
                  const name = item.name ?? worktreeName(wt.path);
                  const branchText =
                    wt.branch ?? (wt.detached ? "分离 HEAD" : wt.bare ? "裸仓库" : "未知");
                  return (
                    <div
                      key={item.key}
                      data-palette-index={index}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (wt.main) return;
                        e.stopPropagation();
                        setWtMenu({
                          x: Math.max(8, Math.min(e.clientX, window.innerWidth - 184)),
                          y: Math.max(8, Math.min(e.clientY, window.innerHeight - 48)),
                          wt,
                          name,
                        });
                        setLocalError(null);
                      }}
                      className={`group flex items-start gap-1 rounded-md transition-colors ${rowTone(index)}`}
                    >
                      <button
                        type="button"
                        data-testid="worktree-item"
                        aria-label={wt.current ? `当前工作树 ${name}` : `切换到工作树 ${name}`}
                        title={wt.path}
                        onMouseEnter={() => setSelectedIndex(index)}
                        onClick={() => void runItem(item)}
                        className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left"
                      >
                        <UiIcon
                          icon={wt.current ? CheckIcon : FolderGit2Icon}
                          size={15}
                          strokeWidth={1.7}
                          className={`mt-0.5 shrink-0 ${wt.current ? "text-accent" : "text-muted"}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-[13px] ${
                              wt.current || isSelected ? "font-medium text-ink" : "text-ink"
                            }`}
                          >
                            {name}
                          </span>
                          <span className="block truncate text-[11px] text-muted">
                            {branchText}
                            {" · "}
                            {wt.head || "—"}
                            {" · "}
                            {wt.path}
                          </span>
                        </span>
                      </button>
                      {!wt.main && (
                        <button
                          type="button"
                          data-testid="worktree-remove"
                          aria-label={`移除工作树 ${name}`}
                          title="移除工作树"
                          onMouseEnter={() => setSelectedIndex(index)}
                          onClick={(e) => {
                            e.stopPropagation();
                            requestRemoveWorktree(wt, name);
                          }}
                          className="mr-1 mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-red-400 opacity-0 hover:bg-panel hover:text-red-300 focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <UiIcon icon={Delete02Icon} size={14} strokeWidth={1.6} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {(!loadedBranches || branchItems.length > 0 || !trimmed) && (
            <div>
              <SectionHeader>
                本地分支{loadedBranches ? ` (${branchItems.length})` : ""}
              </SectionHeader>
              {!loadedBranches ? (
                <p className="px-2 py-2 text-[12px] text-muted">正在加载分支…</p>
              ) : branchItems.length === 0 ? (
                <p className="px-2 py-2 text-[12px] text-muted">
                  {trimmed ? "没有匹配的本地分支" : "没有本地分支"}
                </p>
              ) : (
                branchItems.map((item) => {
                  const b = item.branch!;
                  const index = indexOf.get(item.key) ?? 0;
                  if (renaming?.oldName === b.name) {
                    return (
                      <div
                        key={item.key}
                        className="flex items-center gap-1.5 rounded-md bg-ink/5 px-2 py-1.5"
                      >
                        <UiIcon
                          icon={GitBranchIcon}
                          size={15}
                          strokeWidth={1.7}
                          className="shrink-0 text-muted"
                        />
                        <input
                          autoFocus
                          value={renaming.value}
                          onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void submitRename();
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setRenaming(null);
                            }
                          }}
                          aria-label="重命名后的分支名称"
                          className="h-7 min-w-0 flex-1 rounded border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent/70"
                        />
                        <button
                          type="button"
                          onClick={() => void submitRename()}
                          className="shrink-0 rounded bg-accent px-2 py-1 text-[11px] font-medium text-[#1a1405]"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenaming(null)}
                          className="shrink-0 rounded border border-line px-2 py-1 text-[11px] text-muted hover:text-ink"
                        >
                          取消
                        </button>
                      </div>
                    );
                  }
                  const usedByName = item.usedBy ? worktreeName(item.usedBy.path) : null;
                  return (
                    <div
                      key={item.key}
                      data-palette-index={index}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (b.remote || b.current || isDetached || !currentBranch) return;
                        e.stopPropagation();
                        setWtMenu(null);
                        setBranchMenu({
                          x: Math.max(8, Math.min(e.clientX, window.innerWidth - 184)),
                          y: Math.max(8, Math.min(e.clientY, window.innerHeight - 48)),
                          name: b.name,
                        });
                        setLocalError(null);
                      }}
                      className={`group flex items-center gap-1 rounded-md transition-colors ${rowTone(index)}`}
                    >
                      <button
                        type="button"
                        data-testid="branch-item"
                        aria-label={`切换到分支 ${b.name}`}
                        title={
                          usedByName
                            ? `分支已在工作树 ${usedByName} 中检出，点击切换`
                            : b.upstream
                              ? `上游：${b.upstream}`
                              : b.name
                        }
                        onMouseEnter={() => setSelectedIndex(index)}
                        onClick={() => void runItem(item)}
                        className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left"
                      >
                        <UiIcon
                          icon={b.current ? CheckIcon : GitBranchIcon}
                          size={15}
                          strokeWidth={1.7}
                          className={`mt-0.5 shrink-0 ${b.current ? "text-accent" : "text-muted"}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={`truncate text-[13px] ${
                                b.current ? "font-medium text-accent-2" : "text-ink"
                              }`}
                            >
                              {b.name}
                            </span>
                            {b.current && (
                              <span className="shrink-0 rounded bg-accent/15 px-1.5 py-px text-[10px] text-accent-2">
                                当前
                              </span>
                            )}
                            {usedByName && (
                              <span className="shrink-0 rounded bg-sky-500/10 px-1.5 py-px text-[10px] text-sky-400">
                                工作树 {usedByName}
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-[11px] text-muted">
                            {b.subject || "（无提交说明）"}
                            {b.upstream ? ` · → ${b.upstream}` : ""}
                            {b.shortHash ? ` · ${b.shortHash}` : ""}
                          </span>
                        </span>
                      </button>
                      {!b.remote && !b.current && !isDetached && !!currentBranch && (
                        <button
                          type="button"
                          data-testid="branch-merge"
                          aria-label={`合并分支 ${b.name} 到当前分支`}
                          title={`合并到当前分支 ${currentBranch}`}
                          onClick={() => requestMergeBranch(b.name, currentBranch)}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-panel hover:text-ink focus-visible:opacity-100"
                        >
                          <UiIcon icon={GitMergeIcon} size={14} strokeWidth={1.6} />
                        </button>
                      )}
                      {!b.remote && !usedByName && (
                        <button
                          type="button"
                          aria-label={`重命名分支 ${b.name}`}
                          title="重命名"
                          onClick={() => {
                            setRenaming({ oldName: b.name, value: b.name });
                            setLocalError(null);
                          }}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-panel hover:text-ink focus-visible:opacity-100"
                        >
                          <UiIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.6} />
                        </button>
                      )}
                      {!b.remote && !usedByName && !b.current && (
                        <button
                          type="button"
                          aria-label={`删除分支 ${b.name}`}
                          title="删除"
                          onClick={() => {
                            setPendingDelete({ name: b.name });
                            setLocalError(null);
                          }}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-red-400 opacity-0 group-hover:opacity-100 hover:bg-panel focus-visible:opacity-100"
                        >
                          <UiIcon icon={Delete02Icon} size={14} strokeWidth={1.6} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {remoteItems.length > 0 && (
            <div>
              <SectionHeader>远程分支 ({remoteItems.length})</SectionHeader>
              {remoteItems.map((item) => {
                const b = item.branch!;
                const index = indexOf.get(item.key) ?? 0;
                const isSelected = index === selected;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid="remote-branch-item"
                    data-palette-index={index}
                    aria-label={`切换到远程分支 ${b.name}`}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => void runItem(item)}
                    className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${rowTone(index)}`}
                  >
                    <UiIcon
                      icon={GitBranchIcon}
                      size={15}
                      strokeWidth={1.7}
                      className="mt-0.5 shrink-0 text-muted/70"
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-[13px] ${
                          isSelected ? "text-ink" : "text-muted"
                        }`}
                      >
                        {b.name}
                      </span>
                      <span className="block truncate text-[11px] text-muted/80">
                        {b.subject || "（无提交说明）"}
                        {b.shortHash ? ` · ${b.shortHash}` : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {flatItems.length === 0 && (
            <p className="px-3 py-6 text-center text-[12px] text-muted">
              没有匹配的工作树或分支
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-[10.5px] text-muted">
          <span className="truncate">
            {currentWorktreeLabel} · {isDetached ? `HEAD@${currentBranch}` : currentBranch || "—"}
          </span>
          <span className="shrink-0">↑↓ 选择 · Enter 确认 · Esc 关闭</span>
        </div>
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={(e) => {
            e.stopPropagation();
            setPendingDelete(null);
          }}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">删除分支</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定删除本地分支「{pendingDelete.name}」吗？未合并的分支需要强制删除。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!!busy}
                aria-label="强制删除分支"
                onClick={() => void confirmDelete(pendingDelete.name, true)}
                className="rounded border border-red-500/50 px-3 py-1 text-red-400 hover:bg-red-500/10 disabled:opacity-60"
              >
                强制删除
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void confirmDelete(pendingDelete.name, false)}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400 disabled:opacity-60"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingCheckout && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={(e) => {
            e.stopPropagation();
            setPendingCheckout(null);
          }}
        >
          <div
            className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">工作区有未提交的更改</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              切换到「{pendingCheckout.name}」前，请选择如何处理当前 {dirtyCount} 个文件上的未提交更改。
            </p>
            {notice && notice.kind === "error" && (
              <p className="mt-2 text-xs text-red-400">{notice.text}</p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingCheckout(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void doCheckout(pendingCheckout.name, "stash")}
                className="rounded border border-line px-3 py-1 text-ink hover:bg-panel disabled:opacity-60"
              >
                暂存改动并切换
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void doCheckout(pendingCheckout.name, "carry")}
                className="rounded bg-accent px-3 py-1 font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-60"
              >
                携带改动切换
              </button>
            </div>
          </div>
        </div>
      )}

      {branchMenu && (
        <div
          role="menu"
          aria-label="分支菜单"
          data-testid="branch-menu"
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: branchMenu.x, top: branchMenu.y }}
          className="fixed z-[85] w-44 overflow-hidden rounded-lg border border-line bg-panel-2 p-1 shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="branch-menu-merge"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => requestMergeBranch(branchMenu.name, currentBranch)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-ink hover:bg-ink/5"
          >
            <UiIcon icon={GitMergeIcon} size={14} strokeWidth={1.6} />
            <span>合并到当前分支</span>
          </button>
        </div>
      )}

      {pendingMerge && (
        <div
          data-testid="merge-confirm-dialog"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={(e) => {
            e.stopPropagation();
            if (!busy) setPendingMerge(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="合并分支"
            className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">合并分支</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定从分支
              <span data-testid="merge-source" className="mx-1 font-medium text-accent-2">
                {pendingMerge.source}
              </span>
              合并到当前分支
              <span data-testid="merge-target" className="mx-1 font-medium text-accent-2">
                {pendingMerge.target}
              </span>
              吗？
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              将执行 git merge --no-edit；若产生冲突会进入合并状态，你可以解决冲突后提交，或放弃合并。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => setPendingMerge(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="merge-confirm"
                disabled={!!busy}
                onClick={() => void confirmMerge()}
                className="rounded bg-accent px-3 py-1 font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-60"
              >
                合并
              </button>
            </div>
          </div>
        </div>
      )}

      {mergeBlocked && (
        <div
          data-testid="merge-dirty-dialog"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={(e) => {
            e.stopPropagation();
            setMergeBlocked(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="工作区有未提交的更改"
            className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">工作区有未提交的更改</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              合并分支「{mergeBlocked.source}」到「{mergeBlocked.target}」前，请先提交或 stash 当前{" "}
              {mergeBlocked.count} 个文件的未提交更改，以免合并覆盖或混杂你的改动。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                data-testid="merge-dirty-dismiss"
                onClick={() => setMergeBlocked(null)}
                className="rounded bg-accent px-3 py-1 font-medium text-[#1a1405] hover:bg-accent-2"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {wtMenu && (
        <div
          role="menu"
          aria-label="工作树菜单"
          data-testid="worktree-menu"
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: wtMenu.x, top: wtMenu.y }}
          className="fixed z-[85] w-44 overflow-hidden rounded-lg border border-line bg-panel-2 p-1 shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="worktree-menu-remove"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => requestRemoveWorktree(wtMenu.wt, wtMenu.name)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-red-400 hover:bg-red-500/10"
          >
            <UiIcon icon={Delete02Icon} size={14} strokeWidth={1.6} />
            <span>移除工作树</span>
          </button>
        </div>
      )}

      {pendingRemove && (
        <div
          data-testid="remove-worktree-dialog"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={(e) => {
            e.stopPropagation();
            if (!busy) setPendingRemove(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="移除工作树"
            className="w-[22rem] rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">移除工作树</p>
            <div className="mt-2 space-y-1 text-xs">
              <p className="text-muted">
                名称：
                <span data-testid="remove-worktree-name" className="text-ink">
                  {pendingRemove.name}
                </span>
              </p>
              <p className="break-all text-muted">
                路径：
                <span data-testid="remove-worktree-path" className="text-ink">
                  {pendingRemove.path}
                </span>
              </p>
            </div>
            {pendingRemove.requiresForce ? (
              <div
                data-testid="remove-worktree-warning"
                className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs leading-relaxed text-red-400"
              >
                <p className="font-medium">该工作树有未提交的改动或未保存的编辑</p>
                <p className="mt-1">
                  {pendingRemove.warning ?? "强制移除会永久丢失这些未提交的改动。"}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-muted">
                确定移除该工作树吗？对应的目录会从磁盘上删除，已检出的分支会保留。
              </p>
            )}
            {(pendingRemove.openRootCount > 0 || pendingRemove.openTabCount > 0) && (
              <p
                data-testid="remove-worktree-open-note"
                className="mt-2 rounded-md border border-line bg-panel px-2.5 py-2 text-[11px] leading-relaxed text-muted"
              >
                该目录当前在 Pantala 中打开
                {pendingRemove.openRootCount > 0 || pendingRemove.openTabCount > 0
                  ? `（${[
                      pendingRemove.openRootCount > 0
                        ? `${pendingRemove.openRootCount} 个项目`
                        : "",
                      pendingRemove.openTabCount > 0
                        ? `${pendingRemove.openTabCount} 个标签页`
                        : "",
                    ]
                      .filter(Boolean)
                      .join("、")}）`
                  : ""}
                ，移除后将自动关闭。
              </p>
            )}
            {pendingRemove.error && (
              <p data-testid="remove-worktree-error" className="mt-2 text-xs text-red-400">
                {pendingRemove.error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => setPendingRemove(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink disabled:opacity-60"
              >
                取消
              </button>
              {pendingRemove.requiresForce ? (
                <button
                  type="button"
                  data-testid="worktree-force-remove"
                  disabled={!!busy}
                  onClick={() => void attemptRemoveWorktree(true)}
                  className="rounded border border-red-500/50 px-3 py-1 text-red-400 hover:bg-red-500/10 disabled:opacity-60"
                >
                  强制移除
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="worktree-confirm-remove"
                  disabled={!!busy}
                  onClick={() => void attemptRemoveWorktree(false)}
                  className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400 disabled:opacity-60"
                >
                  移除工作树
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
