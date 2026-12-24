import { useEffect, useMemo, useRef, useState } from "react";

import { fuzzyMatch } from "../../lib/fuzzy";
import { useGit } from "../../stores/git";

export function BranchPanel() {
  const open = useGit((s) => s.branchPanelOpen);
  const repo = useGit((s) => s.activeRepo);
  const repos = useGit((s) => s.repos);
  const branches = useGit((s) => s.branches);
  const branchesRepo = useGit((s) => s.branchesRepo);
  const busy = useGit((s) => s.busy);
  const notice = useGit((s) => s.notice);
  const loadBranches = useGit((s) => s.loadBranches);
  const setBranchPanelOpen = useGit((s) => s.setBranchPanelOpen);
  const checkout = useGit((s) => s.checkout);
  const createBranch = useGit((s) => s.createBranch);
  const renameBranch = useGit((s) => s.renameBranch);
  const deleteBranch = useGit((s) => s.deleteBranch);

  const [filter, setFilter] = useState("");
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ oldName: string; value: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ name: string } | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<{ name: string } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setFilter("");
    setNewName("");
    setRenaming(null);
    setPendingDelete(null);
    setPendingCheckout(null);
    setLocalError(null);
    if (repo) void loadBranches(repo);
    const el = filterRef.current;
    if (el) el.focus();
  }, [open, repo, loadBranches]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pendingCheckout) setPendingCheckout(null);
      else if (pendingDelete) setPendingDelete(null);
      else if (renaming) setRenaming(null);
      else setBranchPanelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pendingCheckout, pendingDelete, renaming, setBranchPanelOpen]);

  const status = repo ? repos[repo] : undefined;
  const dirtyCount = status
    ? new Set([
        ...status.staged.map((c) => c.path),
        ...status.unstaged.map((c) => c.path),
        ...status.untracked.map((c) => c.path),
        ...status.conflicted.map((c) => c.path),
      ]).size
    : 0;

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

  const submitCreate = async () => {
    if (!repo) return;
    const name = newName.trim();
    if (!name) {
      setLocalError("分支名称不能为空");
      return;
    }
    setLocalError(null);
    const ok = await createBranch(repo, name);
    if (ok) {
      setNewName("");
      setBranchPanelOpen(false);
    }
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

  const loaded = branchesRepo === repo;
  const visible = useMemo(() => {
    const list = loaded ? branches : [];
    const q = filter.trim();
    const filtered = q
      ? list.filter((b) => fuzzyMatch(q, b.name) || fuzzyMatch(q, b.subject))
      : list;
    const local = filtered!
      .filter((b) => !b.remote)
      .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
    const remote = filtered!.filter((b) => b.remote).sort((a, b) => a.name.localeCompare(b.name));
    return { local, remote };
  }, [branches, branchesRepo, repo, filter, loaded]);

  if (!open || !repo) return null;
  const repoName = repo.split(/[\\/]/).filter(Boolean).pop() ?? repo;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/50 pt-[10vh]"
      onMouseDown={() => setBranchPanelOpen(false)}
    >
      <div
        role="dialog"
        aria-label="分支面板"
        className="flex max-h-[72vh] w-[520px] flex-col rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">分支</p>
            <p className="truncate text-[11px] text-muted">{repoName} · {status?.branch ?? "…"}</p>
          </div>
          <button
            type="button"
            aria-label="关闭分支面板"
            onClick={() => setBranchPanelOpen(false)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        {(localError || (notice && notice.kind === "error")) && (
          <div className="shrink-0 border-b border-line bg-red-500/10 px-4 py-1.5 text-[11px] text-red-400">
            {localError ?? notice?.text}
          </div>
        )}
        {busy && (
          <div className="shrink-0 border-b border-line px-4 py-1.5 text-[11px] text-accent-2">
            {busy}…
          </div>
        )}

        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
          <input
            ref={filterRef}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="筛选分支"
            placeholder="筛选分支…"
            className="h-7 min-w-0 flex-1 rounded border border-line bg-bg px-2 text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
          <input
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (localError) setLocalError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitCreate();
            }}
            aria-label="新分支名称"
            placeholder="新分支名称…"
            className="h-7 min-w-0 flex-1 rounded border border-line bg-bg px-2 text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
          />
          <button
            type="button"
            aria-label="新建分支"
            title="新建分支"
            disabled={!!busy}
            onClick={() => void submitCreate()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-accent text-[#1a1405] hover:bg-accent-2 disabled:opacity-60"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M8 3.2v9.6M3.2 8h9.6" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 text-[13px]">
          <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
            本地分支{loaded ? ` (${visible.local.length})` : ""}
          </p>
          {!loaded ? (
            <p className="px-2 py-2 text-xs text-muted">正在加载分支…</p>
          ) : visible.local.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted">
              {filter.trim() ? "没有匹配的本地分支" : "没有本地分支"}
            </p>
          ) : null}
          {visible.local.map((b) => (
            <div
              key={`local-${b.name}`}
              className="group flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-panel"
            >
              {renaming?.oldName === b.name ? (
                <>
                  <input
                    autoFocus
                    value={renaming.value}
                    onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submitRename();
                      if (e.key === "Escape") setRenaming(null);
                    }}
                    aria-label="重命名后的分支名称"
                    className="h-7 min-w-0 flex-1 rounded border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent/70"
                  />
                  <button
                    type="button"
                    onClick={() => void submitRename()}
                    className="shrink-0 rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-[#1a1405]"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenaming(null)}
                    className="shrink-0 rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:text-ink"
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label={`切换到分支 ${b.name}`}
                    onClick={() => requestCheckout(b.name)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        b.current ? "bg-accent" : "bg-transparent"
                      }`}
                    />
                    <span className={`truncate ${b.current ? "font-medium text-accent-2" : "text-ink"}`}>
                      {b.name}
                    </span>
                    {b.current && (
                      <span className="shrink-0 rounded bg-panel-2 px-1.5 py-0.5 text-[10px] text-accent-2">
                        当前
                      </span>
                    )}
                    {b.upstream && (
                      <span className="min-w-0 truncate text-[10px] text-muted">→ {b.upstream}</span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{b.subject}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`重命名分支 ${b.name}`}
                    title="重命名"
                    onClick={() => {
                      setRenaming({ oldName: b.name, value: b.name });
                      setLocalError(null);
                    }}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-panel-2 hover:text-ink"
                  >
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M11.3 2.3l2.4 2.4L5.2 13.2l-3.1.7.7-3.1z" />
                    </svg>
                  </button>
                  {!b.current && (
                    <button
                      type="button"
                      aria-label={`删除分支 ${b.name}`}
                      title="删除"
                      onClick={() => {
                        setPendingDelete({ name: b.name });
                        setLocalError(null);
                      }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-red-400 opacity-0 group-hover:opacity-100 hover:bg-panel-2"
                    >
                      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
                        <path d="M3 4.5h10M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.2c0 .4.4.8.8.8h4.2c.4 0 .8-.4.8-.8l.6-8.2" />
                        <path d="M6.8 7v4M9.2 7v4" />
                      </svg>
                    </button>
                  )}
                </>
              )}
            </div>
          ))}

          <p className="mt-2 px-2 py-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
            远程分支{loaded ? ` (${visible.remote.length})` : ""}
          </p>
          {loaded && visible.remote.length === 0 && (
            <p className="px-2 py-2 text-xs text-muted">没有远程分支</p>
          )}
          {visible.remote.map((b) => (
            <div
              key={`remote-${b.name}`}
              className="flex items-center gap-1.5 rounded px-2 py-1.5 hover:bg-panel"
            >
              <button
                type="button"
                aria-label={`切换到远程分支 ${b.name}`}
                onClick={() => requestCheckout(b.name)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-muted" />
                <span className="truncate text-muted">{b.name}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted/80">{b.subject}</span>
              </button>
            </div>
          ))}
        </div>
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingDelete(null)}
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
          onMouseDown={() => setPendingCheckout(null)}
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
    </div>
  );
}
