import { useEffect, useMemo, useRef, useState } from "react";

import { fuzzyMatch } from "../../lib/fuzzy";
import { copyText, formatError, revealInExplorer, type DirEntry } from "../../lib/tauri";
import { useGit } from "../../stores/git";
import { useSearch } from "../../stores/search";
import { useWorkspace, type RootFolder } from "../../stores/workspace";
import { VirtualTree, type RowTarget } from "./VirtualTree";

type DialogState =
  | { kind: "newFile"; parent: string }
  | { kind: "newFolder"; parent: string }
  | { kind: "rename"; path: string; initial: string };

interface MenuState {
  x: number;
  y: number;
  target: RowTarget;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function PromptDialog({
  title,
  placeholder,
  initial,
  confirmLabel,
  onClose,
  onSubmit,
}: {
  title: string;
  placeholder?: string;
  initial?: string;
  confirmLabel: string;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Select the stem for renames, everything for new items.
    if (initial) {
      const dot = initial.lastIndexOf(".");
      if (dot > 0) el.setSelectionRange(0, dot);
      else el.select();
    } else {
      el.select();
    }
  }, [initial]);

  const submit = async () => {
    if (busy) return;
    const name = value.trim();
    if (!name) {
      setError("名称不能为空");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(name);
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 pt-[18vh]"
      onMouseDown={onClose}
    >
      <div
        className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <p className="text-sm font-medium text-ink">{title}</p>
        <input
          ref={inputRef}
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
            if (e.key === "Escape") onClose();
          }}
          className="mt-3 w-full rounded border border-line bg-bg px-2 py-1.5 text-[13px] text-ink outline-none focus:border-accent"
        />
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        <div className="mt-4 flex justify-end gap-2 text-[13px]">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="rounded bg-accent px-3 py-1 font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-60"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 pt-[18vh]"
      onMouseDown={onClose}
    >
      <div
        className="w-96 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{message}</p>
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        <div className="mt-4 flex justify-end gap-2 text-[13px]">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400 disabled:opacity-60"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function FilterResults({
  filter,
  onContextMenu,
}: {
  filter: string;
  onContextMenu: (target: RowTarget, x: number, y: number) => void;
}) {
  const roots = useWorkspace((s) => s.roots);
  const children = useWorkspace((s) => s.children);
  const openFile = useWorkspace((s) => s.openFile);

  const results = useMemo(() => {
    const out: { key: string; root: RootFolder; entry: DirEntry; rel: string }[] = [];
    const cap = 300;
    const walk = (root: RootFolder, entries: DirEntry[], prefix: string) => {
      for (const entry of entries) {
        if (out.length >= cap) return;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.is_dir) {
          const kids = children[entry.path];
          if (kids) walk(root, kids, rel);
        } else if (fuzzyMatch(filter, entry.name) || fuzzyMatch(filter, rel)) {
          out.push({ key: `${root.path}|${entry.path}`, root, entry, rel });
        }
      }
    };
    for (const root of roots) {
      const entries = children[root.path];
      if (entries) walk(root, entries, "");
    }
    return out;
  }, [filter, roots, children]);

  if (results.length === 0) {
    return (
      <div className="px-3 py-4 text-xs leading-relaxed text-muted">
        已加载的文件中没有匹配项
        <br />
        （只筛选已展开目录；全局搜索用 Ctrl+P）
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto py-1">
      {results.map(({ key, root, entry, rel }) => (
        <button
          key={key}
          type="button"
          title={entry.path}
          onClick={() => void openFile(entry.path)}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu({ kind: "file", path: entry.path, root }, e.clientX, e.clientY);
          }}
          className="flex h-[26px] w-full items-center gap-2 px-3 text-left text-[13px] text-muted hover:bg-panel-2 hover:text-ink"
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: root.color }}
          />
          <span className="shrink-0 text-ink">{entry.name}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{rel}</span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar() {
  const roots = useWorkspace((s) => s.roots);
  const settings = useWorkspace((s) => s.settings);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);
  const removeRoot = useWorkspace((s) => s.removeRoot);
  const updateSettings = useWorkspace((s) => s.updateSettings);
  const createFileIn = useWorkspace((s) => s.createFileIn);
  const createDirIn = useWorkspace((s) => s.createDirIn);
  const renameEntry = useWorkspace((s) => s.renameEntry);
  const deleteEntry = useWorkspace((s) => s.deleteEntry);
  const setStatus = useWorkspace((s) => s.setStatus);

  const [filter, setFilter] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ path: string; name: string; isDir: boolean } | null>(null);

  const openMenu = (target: RowTarget, x: number, y: number) => {
    setMenu({ x, y, target });
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const showError = (err: unknown) => setStatus({ kind: "error", text: formatError(err) });

  const handleReveal = (path: string) => {
    void revealInExplorer(path).catch(showError);
  };
  const handleCopy = (path: string) => {
    void copyText(path)
      .then(() => setStatus({ kind: "info", text: "已复制路径" }))
      .catch(showError);
  };

  const menuItems: { label: string; run: () => void; danger?: boolean }[] = [];
  if (menu) {
    const { target } = menu;
    const path = target.kind === "root" ? target.root.path : target.path;
    const isDir = target.kind !== "file";
    if (isDir) {
      menuItems.push({
        label: "新建文件",
        run: () => setDialog({ kind: "newFile", parent: path }),
      });
      menuItems.push({
        label: "新建文件夹",
        run: () => setDialog({ kind: "newFolder", parent: path }),
      });
    }
    if (target.kind !== "root") {
      menuItems.push({
        label: "重命名",
        run: () => setDialog({ kind: "rename", path, initial: baseName(path) }),
      });
      menuItems.push({
        label: "删除",
        danger: true,
        run: () => setPendingDelete({ path, name: baseName(path), isDir }),
      });
    }
    menuItems.push({ label: "在资源管理器中显示", run: () => handleReveal(path) });
    menuItems.push({ label: "复制路径", run: () => handleCopy(path) });
    if (target.kind === "root") {
      menuItems.push({ label: "移除根目录", danger: true, run: () => void removeRoot(target.root.path) });
    }
  }

  return (
    <aside className="relative flex w-64 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">
          资源管理器
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="切换到搜索"
            title="搜索 (Ctrl+Shift+F)"
            onClick={() => {
              useGit.getState().setSidebarMode("search");
              useSearch.getState().requestFocus();
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="7" cy="7" r="4.2" />
              <path d="M10.2 10.2L14 14" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="切换到源代码管理"
            title="源代码管理"
            onClick={() => useGit.getState().setSidebarMode("git")}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <circle cx="4.5" cy="3.5" r="1.5" />
              <circle cx="4.5" cy="12.5" r="1.5" />
              <circle cx="11.5" cy="6" r="1.5" />
              <path d="M4.5 5v6M6 6h2.5a3 3 0 0 0 3-3" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => void addRootDialog()}
            title="添加文件夹"
            aria-label="添加文件夹"
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.7l1.3 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z" />
              <path d="M8 7v3.5M6.25 8.75h3.5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="资源管理器设置"
            aria-label="资源管理器设置"
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.3">
              <circle cx="8" cy="8" r="2.2" />
              <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" />
            </svg>
          </button>
        </div>
      </div>

      {settingsOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setSettingsOpen(false)} />
          <div className="absolute top-9 right-2 z-40 w-60 rounded-lg border border-line bg-panel-2 p-3 text-xs shadow-xl">
            <p className="mb-2 font-medium text-ink">资源管理器</p>
            <label className="flex cursor-pointer items-center gap-2 py-1 text-muted hover:text-ink">
              <input
                type="checkbox"
                checked={settings.showIgnored}
                onChange={(e) => void updateSettings({ showIgnored: e.target.checked })}
                className="accent-[#f0b429]"
              />
              显示被忽略文件（.gitignore / .ignore）
            </label>
            <label className="flex cursor-pointer items-center gap-2 py-1 text-muted hover:text-ink">
              <input
                type="checkbox"
                checked={settings.showHidden}
                onChange={(e) => void updateSettings({ showHidden: e.target.checked })}
                className="accent-[#f0b429]"
              />
              显示隐藏文件
            </label>
            <p className="mt-2 border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
              .git 目录始终隐藏。更改会立即刷新文件树。
            </p>
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                useWorkspace.getState().setSettingsOpen(true);
              }}
              className="mt-2 w-full rounded border border-line px-2 py-1 text-[11px] text-muted hover:bg-panel hover:text-ink"
            >
              全部设置…
            </button>
          </div>
        </>
      )}

      {roots.length > 0 && (
        <div className="shrink-0 border-b border-line px-2 py-1.5">
          <div className="relative">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFilter("");
              }}
              placeholder="筛选已加载文件…"
              className="h-7 w-full rounded border border-line bg-bg px-2 pr-6 text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
            />
            {filter && (
              <button
                type="button"
                title="清空筛选"
                onClick={() => setFilter("")}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-xs text-muted hover:text-ink"
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {roots.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <p className="text-xs leading-relaxed text-muted">
              尚未添加文件夹
              <br />
              可同时添加多个项目，按根分组显示
            </p>
            <button
              type="button"
              onClick={() => void addRootDialog()}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-[#1a1405] hover:bg-accent-2"
            >
              添加文件夹
            </button>
          </div>
        ) : filter.trim() ? (
          <FilterResults filter={filter} onContextMenu={openMenu} />
        ) : (
          <VirtualTree
            onContextMenu={openMenu}
            onNewFile={(parent) => setDialog({ kind: "newFile", parent })}
            onNewFolder={(parent) => setDialog({ kind: "newFolder", parent })}
            onRemoveRoot={(root) => void removeRoot(root.path)}
          />
        )}
      </div>

      {menu && (
        <div
          className="fixed z-50 min-w-44 rounded-md border border-line bg-panel-2 py-1 text-[13px] shadow-2xl"
          style={{
            left: Math.min(menu.x, window.innerWidth - 200),
            top: Math.min(menu.y, window.innerHeight - 30 * menuItems.length - 12),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setMenu(null);
                item.run();
              }}
              className={`block w-full px-3 py-1.5 text-left hover:bg-line ${
                item.danger ? "text-red-400" : "text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {dialog && (
        <PromptDialog
          title={
            dialog.kind === "newFile"
              ? "新建文件"
              : dialog.kind === "newFolder"
                ? "新建文件夹"
                : "重命名"
          }
          placeholder="输入名称"
          initial={dialog.kind === "rename" ? dialog.initial : ""}
          confirmLabel={dialog.kind === "rename" ? "重命名" : "创建"}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            if (dialog.kind === "newFile") await createFileIn(dialog.parent, name);
            else if (dialog.kind === "newFolder") await createDirIn(dialog.parent, name);
            else await renameEntry(dialog.path, name);
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={pendingDelete.isDir ? "删除文件夹" : "删除文件"}
          message={`确定将「${pendingDelete.name}」移到回收站吗？${
            pendingDelete.isDir ? "\n文件夹内的所有内容也会一并移入回收站。" : ""
          }`}
          confirmLabel="移到回收站"
          onClose={() => setPendingDelete(null)}
          onConfirm={async () => {
            await deleteEntry(pendingDelete.path);
          }}
        />
      )}
    </aside>
  );
}
