import { useEffect, useMemo, useRef, useState } from "react";
import { FolderAddIcon, Settings01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { fuzzyMatch } from "../../lib/fuzzy";
import { activeRootOf } from "../../lib/project";
import { notify } from "../../lib/notify";
import { copyText, formatError, revealInExplorer, type DirEntry } from "../../lib/tauri";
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
    } catch {
      // Runtime failures are already shown as a toast by the workspace store;
      // keep the dialog open so the user can adjust the name and retry.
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
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      // The workspace store surfaces the failure via toast.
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
  root,
  filter,
  onContextMenu,
}: {
  root: RootFolder;
  filter: string;
  onContextMenu: (target: RowTarget, x: number, y: number) => void;
}) {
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
    const entries = children[root.path];
    if (entries) walk(root, entries, "");
    return out;
  }, [filter, root, children]);

  if (results.length === 0) {
    return (
      <div className="px-3 py-4 text-xs leading-relaxed text-muted">
        当前项目已加载的文件中没有匹配项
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
          onClick={() => void openFile(entry.path, undefined, { preview: true })}
          onDoubleClick={() => void openFile(entry.path)}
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
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const settings = useWorkspace((s) => s.settings);
  const addRootDialog = useWorkspace((s) => s.addRootDialog);
  const removeRoot = useWorkspace((s) => s.removeRoot);
  const updateSettings = useWorkspace((s) => s.updateSettings);
  const createFileIn = useWorkspace((s) => s.createFileIn);
  const createDirIn = useWorkspace((s) => s.createDirIn);
  const renameEntry = useWorkspace((s) => s.renameEntry);
  const deleteEntry = useWorkspace((s) => s.deleteEntry);
  const revealRequest = useWorkspace((s) => s.revealRequest);

  const [filter, setFilter] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ path: string; name: string; isDir: boolean } | null>(null);

  // A reveal request from a file tab menu needs the unfiltered tree view.
  useEffect(() => {
    if (!revealRequest) return;
    setFilter("");
    setSettingsOpen(false);
    setMenu(null);
  }, [revealRequest]);

  const openMenu = (target: RowTarget, x: number, y: number) => {
    setMenu({ x, y, target });
  };

  const activeRoot = activeRootOf(roots, activeRootPath);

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

  const showError = (err: unknown) =>
    notify.error("操作失败", { description: formatError(err), key: "explorer-action" });

  const handleReveal = (path: string) => {
    void revealInExplorer(path).catch(showError);
  };
  const handleCopy = (path: string) => {
    void copyText(path)
      .then(() => notify.success("已复制路径"))
      .catch((err) =>
        notify.error("复制失败", { description: formatError(err), key: "explorer-copy" }),
      );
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
      menuItems.push({ label: "关闭项目", danger: true, run: () => void removeRoot(target.root.path) });
    }
  }

  return (
    <aside className="relative flex h-full w-full min-w-0 flex-1 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">
          资源管理器
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => void addRootDialog()}
            title="打开项目文件夹…"
            aria-label="打开项目文件夹"
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={FolderAddIcon} size={16} />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="资源管理器设置"
            aria-label="资源管理器设置"
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Settings01Icon} size={16} />
          </button>
        </div>
      </div>

      {settingsOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setSettingsOpen(false)} />
          <div className="absolute top-9 right-2 left-2 z-40 rounded-lg border border-line bg-panel-2 p-3 text-xs shadow-xl">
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

      {activeRoot && (
        <div className="shrink-0 border-b border-line px-2 py-1.5">
          <div className="relative">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFilter("");
              }}
              placeholder="筛选当前项目已加载文件…"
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
        {!activeRoot ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <p className="text-xs leading-relaxed text-muted">
              尚未打开项目
              <br />
              在顶部栏点击「+」打开项目文件夹
            </p>
            <button
              type="button"
              onClick={() => void addRootDialog()}
              aria-label="打开项目文件夹"
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-[#1a1405] hover:bg-accent-2"
            >
              打开项目
            </button>
          </div>
        ) : filter.trim() ? (
          <FilterResults root={activeRoot} filter={filter} onContextMenu={openMenu} />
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
