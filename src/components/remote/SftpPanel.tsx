import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowUp01Icon,
  Cancel01Icon,
  Delete02Icon,
  Download04Icon,
  EyeIcon,
  EyeOffIcon,
  File01Icon,
  Folder01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  Link01Icon,
  PencilEdit01Icon,
  Refresh01Icon,
  Search01Icon,
  Settings02Icon,
  Upload04Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { formatError } from "../../lib/tauri";
import type { SftpEntry } from "../../lib/remote";
import { formatBytes, parentRemotePath, useRemote } from "../../stores/remote";
import { TransferQueue } from "./TransferQueue";

const inputClass =
  "w-full rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink outline-none transition-colors placeholder:text-muted/55 focus:border-accent/70";

type PanelDialog =
  | { type: "mkdir" }
  | { type: "rename"; entry: SftpEntry }
  | { type: "chmod"; entry: SftpEntry }
  | { type: "delete"; entries: SftpEntry[] }
  | null;

function formatModified(raw: number | null): string {
  if (!raw) return "—";
  // SFTP mtime is expressed in Unix seconds; tolerate millisecond inputs too.
  const ms = raw < 1e12 ? raw * 1000 : raw;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

function modeToOctal(permissions: number): string {
  return (permissions & 0o7777).toString(8).padStart(4, "0");
}

function dialogErrorMessage(err: unknown): string {
  const code =
    err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
  if (code === "REMOTE.SFTP.DENIED") return "权限不足，无法完成操作";
  if (code === "REMOTE.SFTP.NOT_FOUND") return "远程文件或目录不存在";
  if (code === "REMOTE.SFTP.EXISTS") return "同名文件或目录已存在";
  return formatError(err);
}

export function SftpPanel() {
  const hosts = useRemote((state) => state.hosts);
  const hostsLoaded = useRemote((state) => state.hostsLoaded);
  const activeHostId = useRemote((state) => state.activeFilesHostId);
  const ui = useRemote((state) => (activeHostId ? state.sftp[activeHostId] : undefined));
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [draftPath, setDraftPath] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [dialog, setDialog] = useState<PanelDialog>(null);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  // Pick a sensible host when none is active (or the active one was deleted).
  useEffect(() => {
    if (!hostsLoaded || hosts.length === 0) return;
    if (!activeHostId || !hosts.some((host) => host.id === activeHostId)) {
      useRemote.getState().setActiveFilesHost(hosts[0].id);
    }
  }, [hostsLoaded, hosts, activeHostId]);

  // Load the directory when the host changes or SFTP is not connected yet.
  useEffect(() => {
    if (!activeHostId) return;
    const cur = useRemote.getState().sftp[activeHostId];
    if (!cur || (!cur.loaded && !cur.connecting)) {
      void useRemote.getState().ensureSftp(activeHostId);
    }
  }, [activeHostId]);

  useEffect(() => {
    setDraftPath(ui?.path ?? "");
  }, [ui?.path]);

  // Clear selection when navigating to another directory or host.
  useEffect(() => {
    setSelected(new Set());
  }, [activeHostId, ui?.path]);

  const filter = ui?.filter ?? "";
  const showHidden = ui?.showHidden ?? false;
  const visibleEntries = useMemo(() => {
    if (!ui) return [] as SftpEntry[];
    const query = ui.filter.trim().toLowerCase();
    return ui.entries.filter((entry) => {
      if (!ui.showHidden && entry.hidden) return false;
      if (query && !entry.name.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [ui]);

  const selectedEntries = useMemo(() => {
    if (!ui) return [] as SftpEntry[];
    return ui.entries.filter((entry) => selected.has(entry.path));
  }, [ui, selected]);

  const openEntry = useCallback(
    (entry: SftpEntry) => {
      if (!activeHostId) return;
      if (entry.isDir) {
        void useRemote.getState().navigateSftp(activeHostId, entry.path);
      } else {
        void useRemote.getState().openRemoteFile(activeHostId, entry);
      }
    },
    [activeHostId],
  );

  if (!hostsLoaded) {
    return (
      <div data-testid="sftp-panel" className="flex h-full items-center justify-center text-[11.5px] text-muted">
        正在加载主机…
      </div>
    );
  }

  if (hosts.length === 0) {
    return (
      <div data-testid="sftp-panel" className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
          <UiIcon icon={FolderOpenIcon} size={18} />
        </span>
        <p className="text-[12px] font-medium text-ink">还没有可连接的远程主机</p>
        <p className="text-[11px] leading-relaxed text-muted">先在「主机」页添加 SSH 主机并连接，即可在这里浏览远程文件。</p>
      </div>
    );
  }

  if (!activeHostId) {
    return (
      <div data-testid="sftp-panel" className="flex h-full items-center justify-center text-[11.5px] text-muted">
        请选择主机
      </div>
    );
  }

  const host = hosts.find((item) => item.id === activeHostId);
  const connected = !!ui?.sessionId && ui.loaded && !ui.connecting;
  const isRoot = !!ui && parentRemotePath(ui.path) === ui.path;
  const singleSelected = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const selectionCount = selectedEntries.length;

  const handleRowClick = (event: ReactMouseEvent, entry: SftpEntry) => {
    if (event.ctrlKey || event.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
    } else {
      setSelected(new Set([entry.path]));
    }
  };

  const pickUpload = async () => {
    try {
      const result = await open({ title: "选择要上传的文件", multiple: true, directory: false });
      if (!result) return;
      const paths = Array.isArray(result) ? result : [result];
      useRemote.getState().enqueueUploadPaths(activeHostId, paths);
    } catch (err) {
      notify.error("无法选择文件", { description: formatError(err), key: "sftp-upload-pick" });
    }
  };

  const pickDownloadDir = async () => {
    if (selectedEntries.length === 0) return;
    try {
      const result = await open({ title: "选择下载目录", multiple: false, directory: true });
      if (typeof result !== "string") return;
      useRemote.getState().enqueueDownload(activeHostId, selectedEntries, result);
    } catch (err) {
      notify.error("无法选择下载目录", { description: formatError(err), key: "sftp-download-pick" });
    }
  };

  const navigateDraft = () => {
    const target = draftPath.trim();
    if (!target) {
      setDraftPath(ui?.path ?? "");
      return;
    }
    if (target === ui?.path) return;
    void useRemote.getState().navigateSftp(activeHostId, target);
  };

  const retryConnect = () => {
    void useRemote.getState().openSftp(activeHostId);
  };

  const busy = !!ui?.connecting && !ui?.loaded;
  const canDrop = !!ui?.sessionId && !!ui.loaded && !busy;

  // HTML5 drag & drop: the window is created with Tauri's native drag-drop
  // handler disabled (so tab reordering keeps working), which means files
  // dropped from Explorer arrive as browser File objects without a local path.
  // Read their bytes here and stream them through the backend upload command.
  const dragHasFiles = (event: ReactDragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const onPanelDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    if (canDrop) setDragOver(true);
  };
  const onPanelDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = canDrop ? "copy" : "none";
    if (canDrop) setDragOver(true);
  };
  const onPanelDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };
  const onPanelDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragOver(false);
    const cur = useRemote.getState().sftp[activeHostId];
    if (!cur?.sessionId || !cur.loaded) {
      notify.warning("SFTP 尚未连接", { description: "请等待远程目录连接后再拖入文件", key: "sftp-drop-not-ready" });
      return;
    }
    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length === 0) return;
    void handleDroppedFiles(activeHostId, dropped);
  };

  return (
    <div
      ref={panelRef}
      data-testid="sftp-panel"
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={onPanelDragEnter}
      onDragOver={onPanelDragOver}
      onDragLeave={onPanelDragLeave}
      onDrop={onPanelDrop}
    >
      {/* Host selector */}
      {hosts.length > 1 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
          <select
            data-testid="sftp-host-select"
            value={activeHostId}
            onChange={(event) => useRemote.getState().setActiveFilesHost(event.target.value)}
            className="h-7 min-w-0 flex-1 rounded-md border border-line bg-panel-2 px-1.5 text-[11.5px] text-ink outline-none focus:border-accent/70"
          >
            {hosts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.username}@{item.address})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Path bar */}
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
        <button
          type="button"
          data-testid="sftp-up"
          title="上级目录"
          aria-label="上级目录"
          disabled={!ui?.loaded || isRoot || busy}
          onClick={() => void useRemote.getState().sftpUp(activeHostId)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel-2 text-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          <UiIcon icon={ArrowUp01Icon} size={13} />
        </button>
        <input
          data-testid="sftp-path"
          value={draftPath}
          onChange={(event) => setDraftPath(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              navigateDraft();
            } else if (event.key === "Escape") {
              setDraftPath(ui?.path ?? "");
              event.stopPropagation();
            }
          }}
          onBlur={() => {
            if (draftPath !== (ui?.path ?? "")) setDraftPath(ui?.path ?? "");
          }}
          spellCheck={false}
          placeholder={host ? `${host.username}@${host.address}` : "远程路径"}
          title={ui?.path ?? ""}
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-panel-2 px-2 font-mono text-[11px] text-ink outline-none focus:border-accent/70"
        />
        <button
          type="button"
          data-testid="sftp-refresh"
          title="刷新"
          aria-label="刷新"
          disabled={busy}
          onClick={() => void useRemote.getState().refreshSftp(activeHostId)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel-2 text-muted hover:text-ink disabled:opacity-40"
        >
          <UiIcon icon={Refresh01Icon} size={13} />
        </button>
      </div>

      {/* Action toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        <ToolButton
          testId="sftp-upload"
          icon={<UiIcon icon={Upload04Icon} size={13} />}
          label="上传"
          title="上传文件（也可直接拖拽文件到此面板）"
          disabled={!connected}
          onClick={() => void pickUpload()}
        />
        <ToolButton
          testId="sftp-mkdir"
          icon={<UiIcon icon={FolderAddIcon} size={13} />}
          label="新建文件夹"
          title="新建文件夹"
          disabled={!connected}
          onClick={() => setDialog({ type: "mkdir" })}
        />
        <ToolButton
          testId="sftp-download"
          icon={<UiIcon icon={Download04Icon} size={13} />}
          label="下载"
          title={selectionCount > 0 ? `下载选中的 ${selectionCount} 项` : "先选择要下载的文件"}
          disabled={!connected || selectionCount === 0}
          onClick={() => void pickDownloadDir()}
        />
        <ToolButton
          testId="sftp-open"
          icon={<UiIcon icon={File01Icon} size={13} />}
          label="打开"
          title={singleSelected ? (singleSelected.isDir ? "进入文件夹" : "在编辑器中打开") : "选择单个文件或文件夹"}
          disabled={!connected || !singleSelected}
          onClick={() => singleSelected && openEntry(singleSelected)}
        />
        <ToolButton
          testId="sftp-rename"
          icon={<UiIcon icon={PencilEdit01Icon} size={13} />}
          label="重命名"
          title="重命名"
          disabled={!connected || !singleSelected}
          onClick={() => singleSelected && setDialog({ type: "rename", entry: singleSelected })}
        />
        <ToolButton
          testId="sftp-chmod"
          icon={<UiIcon icon={Settings02Icon} size={13} />}
          label="权限"
          title="修改权限"
          disabled={!connected || !singleSelected}
          onClick={() => singleSelected && setDialog({ type: "chmod", entry: singleSelected })}
        />
        <ToolButton
          testId="sftp-delete"
          icon={<UiIcon icon={Delete02Icon} size={13} />}
          label="删除"
          title="删除选中项"
          danger
          disabled={!connected || selectionCount === 0}
          onClick={() => setDialog({ type: "delete", entries: selectedEntries })}
        />
      </div>

      {/* Filter row */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">
            <UiIcon icon={Search01Icon} size={12} />
          </span>
          <input
            data-testid="sftp-filter"
            value={filter}
            onChange={(event) => useRemote.getState().setSftpFilter(activeHostId, event.target.value)}
            placeholder="筛选名称"
            className={`${inputClass} h-7 py-0 pl-7 text-[11.5px]`}
          />
        </div>
        <button
          type="button"
          data-testid="sftp-toggle-hidden"
          title={showHidden ? "隐藏以 . 开头的文件" : "显示隐藏文件"}
          aria-pressed={showHidden}
          onClick={() => useRemote.getState().setSftpShowHidden(activeHostId, !showHidden)}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border text-muted hover:text-ink ${
            showHidden ? "border-accent/60 bg-accent/10 text-ink" : "border-line bg-panel-2"
          }`}
        >
          <UiIcon icon={showHidden ? EyeIcon : EyeOffIcon} size={13} />
        </button>
      </div>

      {/* Directory listing */}
      <div
        data-testid="sftp-list"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onKeyDown={(event) => {
          if (event.key === "F5") {
            event.preventDefault();
            void useRemote.getState().refreshSftp(activeHostId);
          }
        }}
        tabIndex={-1}
      >
        {busy ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[11.5px] text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
            正在连接 SFTP…
          </div>
        ) : ui?.error && !ui.loaded ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-5 text-center">
            <p className="text-[11.5px] font-medium text-ink">无法打开远程目录</p>
            <p className="break-all text-[10.5px] leading-relaxed text-red-400">{ui.error}</p>
            <button
              type="button"
              data-testid="sftp-retry"
              onClick={retryConnect}
              className="mt-1 h-7 rounded-md border border-line px-2.5 text-[11px] text-ink hover:bg-panel-2"
            >
              重试连接
            </button>
          </div>
        ) : !ui?.loaded ? (
          <div className="flex h-full items-center justify-center text-[11.5px] text-muted">等待连接…</div>
        ) : visibleEntries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-5 text-center text-[11.5px] text-muted">
            <UiIcon icon={FolderOpenIcon} size={20} className="opacity-60" />
            {ui.entries.length === 0 ? "目录为空" : "没有匹配的文件"}
            {ui.entries.length === 0 && <span className="text-[10.5px]">可将文件拖拽到此面板上传</span>}
          </div>
        ) : (
          <ul role="listbox" aria-multiselectable="true" className="py-0.5">
            {visibleEntries.map((entry) => {
              const isSelected = selected.has(entry.path);
              return (
                <li key={entry.path}>
                  <div
                    role="option"
                    aria-selected={isSelected}
                    data-testid={`sftp-entry-${entry.name}`}
                    tabIndex={0}
                    title={`${entry.path}\n${entry.isDir ? "文件夹" : formatBytes(entry.size)} · ${entry.permissionsText} · ${formatModified(
                      entry.modified,
                    )}`}
                    onClick={(event) => handleRowClick(event, entry)}
                    onDoubleClick={() => openEntry(entry)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        openEntry(entry);
                      }
                    }}
                    className={`group flex cursor-default items-center gap-2 px-2 py-1.5 outline-none transition-colors ${
                      isSelected ? "bg-accent/15" : "hover:bg-panel-2 focus-visible:bg-panel-2"
                    }`}
                  >
                    <span
                      className={`shrink-0 ${
                        entry.isDir ? "text-amber-400/90" : entry.isSymlink ? "text-sky-400" : "text-muted"
                      }`}
                    >
                      <UiIcon
                        icon={entry.isDir ? Folder01Icon : entry.isSymlink ? Link01Icon : File01Icon}
                        size={15}
                        strokeWidth={1.6}
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-[11.5px] ${
                          entry.hidden ? "text-muted" : "text-ink"
                        } ${isSelected ? "font-medium" : ""}`}
                      >
                        {entry.name}
                      </div>
                      <div className="truncate text-[10px] text-muted">
                        {entry.isDir ? "文件夹" : formatBytes(entry.size)} · {entry.permissionsText} ·{" "}
                        {formatModified(entry.modified)}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Footer summary */}
      <div className="flex h-6 shrink-0 items-center justify-between border-t border-line px-2.5 text-[10.5px] text-muted">
        <span>
          {visibleEntries.length} 项
          {selectionCount > 0 ? ` · 已选 ${selectionCount} 项` : ""}
        </span>
        <span className="truncate">{host ? `${host.username}@${host.address}` : ""}</span>
      </div>

      <TransferQueue hostId={activeHostId} />

      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent/10 text-[12px] font-medium text-ink">
          释放以上传到当前目录
        </div>
      )}

      {dialog?.type === "mkdir" && (
        <InputDialog
          title="新建文件夹"
          label="文件夹名称"
          initial=""
          placeholder="输入名称"
          confirmLabel="创建"
          testId="sftp-mkdir-dialog"
          onClose={() => setDialog(null)}
          onConfirm={async (value) => {
            const name = value.trim();
            if (!name) throw new Error("文件夹名称不能为空");
            await useRemote.getState().sftpMkdir(activeHostId, name);
            notify.success("文件夹已创建", { description: name, key: "sftp-mkdir" });
          }}
        />
      )}

      {dialog?.type === "rename" && (
        <InputDialog
          title="重命名"
          label="新名称"
          initial={dialog.entry.name}
          placeholder="输入新名称"
          confirmLabel="重命名"
          testId="sftp-rename-dialog"
          onClose={() => setDialog(null)}
          onConfirm={async (value) => {
            const name = value.trim();
            if (!name) throw new Error("名称不能为空");
            await useRemote.getState().sftpRename(activeHostId, dialog.entry, name);
            notify.success("已重命名", { description: `${dialog.entry.name} → ${name}`, key: "sftp-rename" });
          }}
        />
      )}

      {dialog?.type === "chmod" && (
        <InputDialog
          title={`修改权限 · ${dialog.entry.name}`}
          label="权限（八进制，例如 644、755）"
          initial={modeToOctal(dialog.entry.permissions)}
          placeholder="0644"
          confirmLabel="应用"
          testId="sftp-chmod-dialog"
          presets={["644", "664", "755", "775", "600", "700"]}
          validate={(value) => {
            const raw = value.trim();
            if (!/^[0-7]{3,4}$/.test(raw)) return "请输入 3–4 位八进制权限，例如 644 或 0755";
            return null;
          }}
          onClose={() => setDialog(null)}
          onConfirm={async (value) => {
            const mode = parseInt(value.trim(), 8);
            if (!Number.isFinite(mode)) throw new Error("权限格式不正确");
            await useRemote.getState().sftpChmod(activeHostId, dialog.entry, mode);
            notify.success("权限已更新", {
              description: `${dialog.entry.name} → ${value.trim()}`,
              key: "sftp-chmod",
            });
          }}
        />
      )}

      {dialog?.type === "delete" && (
        <ConfirmDialog
          title={`删除 ${dialog.entries.length} 项`}
          message={
            <>
              确定要删除以下远程项目吗？此操作不可撤销；文件夹仅能删除空目录。
              <span className="mt-2 block max-h-24 overflow-y-auto break-all rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-[10.5px] text-muted">
                {dialog.entries.slice(0, 30).map((entry) => (
                  <span key={entry.path} className="block">
                    {entry.path}
                  </span>
                ))}
                {dialog.entries.length > 30 && <span>… 以及另外 {dialog.entries.length - 30} 项</span>}
              </span>
            </>
          }
          confirmLabel="删除"
          testId="sftp-delete-dialog"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const total = dialog.entries.length;
            for (const entry of dialog.entries) {
              await useRemote.getState().sftpDelete(activeHostId, entry);
            }
            setSelected(new Set());
            notify.success("已删除", { description: `${total} 项`, key: "sftp-delete" });
          }}
        />
      )}
    </div>
  );
}

const MAX_DROP_BYTES = 16 * 1024 * 1024;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary);
}

async function handleDroppedFiles(hostId: string, files: File[]): Promise<void> {
  const accepted: { name: string; size: number; dataBase64: string }[] = [];
  const skippedDirs: string[] = [];
  const skippedLarge: string[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const handle = (
      file as File & { webkitGetAsEntry?: () => { isDirectory?: boolean } | null }
    ).webkitGetAsEntry?.();
    if (handle?.isDirectory) {
      skippedDirs.push(file.name);
      continue;
    }
    if (file.size > MAX_DROP_BYTES) {
      skippedLarge.push(file.name);
      continue;
    }
    try {
      const buffer = await file.arrayBuffer();
      accepted.push({ name: file.name, size: file.size, dataBase64: arrayBufferToBase64(buffer) });
    } catch {
      failed.push(file.name);
    }
  }
  if (skippedDirs.length > 0) {
    notify.warning("已跳过文件夹", {
      description: `暂不支持拖入文件夹：${skippedDirs.join("、")}`,
      key: "sftp-drop-dir",
    });
  }
  if (skippedLarge.length > 0) {
    notify.warning("文件过大，未上传", {
      description: `${skippedLarge.join("、")} 超过 16 MB，请使用「上传」按钮选择`,
      key: "sftp-drop-large",
    });
  }
  if (failed.length > 0) {
    notify.error("读取拖入的文件失败", { description: failed.join("、"), key: "sftp-drop-read" });
  }
  if (accepted.length > 0) {
    useRemote.getState().enqueueDroppedFiles(hostId, accepted);
  }
}

function ToolButton({
  testId,
  icon,
  label,
  title,
  disabled,
  danger,
  onClick,
}: {
  testId: string;
  icon: ReactNode;
  label: string;
  title: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      title={title}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-6 items-center gap-1 rounded-md border border-line bg-panel-2 px-1.5 text-[10.5px] text-muted disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? "hover:border-red-500/40 hover:text-red-400" : "hover:border-accent/50 hover:text-ink"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function InputDialog({
  title,
  label,
  initial,
  placeholder,
  confirmLabel,
  testId,
  presets,
  validate,
  onClose,
  onConfirm,
}: {
  title: string;
  label: string;
  initial: string;
  placeholder?: string;
  confirmLabel: string;
  testId: string;
  presets?: string[];
  validate?: (value: string) => string | null;
  onClose: () => void;
  onConfirm: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const invalid = validate ? validate(value) : value.trim() ? null : "内容不能为空";
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(value);
      onClose();
    } catch (err) {
      setError(dialogErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <MiniModal title={title} testId={testId} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="px-3.5 py-3">
          <label className="mb-1 block text-[11px] font-medium text-muted" htmlFor={`${testId}-input`}>
            {label}
          </label>
          <input
            id={`${testId}-input`}
            data-testid={`${testId}-input`}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder={placeholder}
            spellCheck={false}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            className={inputClass}
          />
          {presets && presets.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  data-testid={`${testId}-preset-${preset}`}
                  onClick={() => {
                    setValue(preset);
                    setError(null);
                  }}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                    value.trim() === preset
                      ? "border-accent/70 bg-accent/15 text-ink"
                      : "border-line bg-panel-2 text-muted hover:text-ink"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          )}
          {error && <p className="mt-2 text-[11.5px] text-red-400">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
          <button
            type="button"
            data-testid={`${testId}-cancel`}
            onClick={onClose}
            className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            取消
          </button>
          <button
            type="submit"
            data-testid={`${testId}-confirm`}
            disabled={busy}
            className="h-8 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-50"
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </form>
    </MiniModal>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  testId,
  onClose,
  onConfirm,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  testId: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(dialogErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <MiniModal title={title} testId={testId} onClose={onClose}>
      <div className="px-3.5 py-3 text-[12px] leading-relaxed text-muted">
        {message}
        {error && <p className="mt-2 text-[11.5px] text-red-400">{error}</p>}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
        <button
          type="button"
          data-testid={`${testId}-cancel`}
          onClick={onClose}
          className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
        >
          取消
        </button>
        <button
          type="button"
          data-testid={`${testId}-confirm`}
          disabled={busy}
          onClick={() => void submit()}
          className="h-8 rounded-md bg-red-500/90 px-3.5 text-[12px] font-medium text-white hover:bg-red-500 disabled:opacity-50"
        >
          {busy ? "删除中…" : confirmLabel}
        </button>
      </div>
    </MiniModal>
  );
}

function MiniModal({ title, testId, onClose, children }: { title: string; testId: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="w-[min(380px,100%)] overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 items-center justify-between border-b border-line px-3.5">
          <span className="truncate pr-2 text-[12.5px] font-medium text-ink">{title}</span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
