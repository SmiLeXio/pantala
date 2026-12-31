import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import {
  Cancel01Icon,
  CancelSquareIcon,
  Copy01Icon,
  CopySlashIcon,
  Delete02Icon,
  FolderOpenIcon,
  FolderTreeIcon,
  PanelRightCloseIcon,
  PinIcon,
  PinOffIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon, type IconSvgElement } from "../icons";

import type { PaneId } from "../../lib/editorStates";
import { rootForPath } from "../../lib/project";
import { notify } from "../../lib/notify";
import { copyText, formatError, revealInExplorer } from "../../lib/tauri";
import { useWorkspace } from "../../stores/workspace";

interface DropTarget {
  tabId: string | null;
  after: boolean;
}

interface TabMenuState {
  tabId: string;
  x: number;
  y: number;
}

interface TabMenuItem {
  label: string;
  icon: IconSvgElement;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
  dividerBefore?: boolean;
}

export function TabBar({ paneId }: { paneId: PaneId }) {
  const tabs = useWorkspace((s) => s.tabs);
  const roots = useWorkspace((s) => s.roots);
  const paneActive = useWorkspace((s) => s.paneActive[paneId]);
  const requestCloseTab = useWorkspace((s) => s.requestCloseTab);
  const requestCloseTabs = useWorkspace((s) => s.requestCloseTabs);
  const togglePinTab = useWorkspace((s) => s.togglePinTab);
  const promotePreviewTab = useWorkspace((s) => s.promotePreviewTab);
  const revealInExplorerView = useWorkspace((s) => s.revealInExplorerView);
  const setActiveTab = useWorkspace((s) => s.setActiveTab);
  const reorderTab = useWorkspace((s) => s.reorderTab);
  const toggleSplit = useWorkspace((s) => s.toggleSplit);
  const isActivePane = useWorkspace((s) => s.activePane === paneId);

  const [dragId, setDragId] = useState<string | null>(null);
  // Ref mirrors the dragged tab synchronously so dragover never misses a fast drag.
  const dragRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [menu, setMenu] = useState<TabMenuState | null>(null);
  const [indicator, setIndicator] = useState({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    ready: false,
    animate: false,
  });
  const stripRef = useRef<HTMLDivElement>(null);
  const tabElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const indicatorReadyRef = useRef(false);

  const paneTabs = tabs.filter((t) => t.pane === paneId);
  const tabSignature = paneTabs
    .map((t) => `${t.id}:${t.name}:${t.pinned ? 1 : 0}:${t.preview ? 1 : 0}`)
    .join("|");

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const activeEl = paneActive ? tabElsRef.current.get(paneActive) : null;
    if (!strip || !activeEl) {
      indicatorReadyRef.current = false;
      setIndicator((prev) =>
        prev.ready ? { ...prev, ready: false, animate: false } : prev,
      );
      return;
    }
    let raf = 0;
    const measure = () => {
      const stripRect = strip.getBoundingClientRect();
      const rect = activeEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const next = {
        x: rect.left - stripRect.left,
        y: rect.top - stripRect.top,
        width: rect.width,
        height: rect.height,
      };
      if (!indicatorReadyRef.current) {
        indicatorReadyRef.current = true;
        setIndicator({ ...next, ready: true, animate: false });
        raf = requestAnimationFrame(() => {
          setIndicator((cur) => (cur.ready ? { ...cur, animate: true } : cur));
        });
      } else {
        setIndicator({ ...next, ready: true, animate: true });
      }
    };
    measure();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(strip);
    observer?.observe(activeEl);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [paneActive, tabSignature]);

  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-testid="tab-context-menu"]')) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const onBlur = () => setMenu(null);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu]);

  if (paneTabs.length === 0 && paneId === "main") return null;

  const setTabRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) tabElsRef.current.set(id, el);
    else tabElsRef.current.delete(id);
  };

  const clearDrag = () => {
    dragRef.current = null;
    setDragId(null);
    setDropTarget(null);
  };

  const draggedId = (e: DragEvent): string | null =>
    dragRef.current ?? dragId ?? (e.dataTransfer.getData("text/plain") || null);

  const onTabDragOver = (e: DragEvent<HTMLDivElement>, tabId: string) => {
    if (!dragRef.current && !dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (dropTarget?.tabId !== tabId || dropTarget.after !== after) {
      setDropTarget({ tabId, after });
    }
  };

  const onTabDrop = (e: DragEvent<HTMLDivElement>, tabId: string) => {
    e.preventDefault();
    // Do not let the bar-level drop handler treat this tab drop as an empty-bar drop
    // (which would immediately move the tab to the end).
    e.stopPropagation();
    const id = draggedId(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    if (id && id !== tabId) reorderTab(id, paneId, tabId, after);
    clearDrag();
  };

  const onBarDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dragRef.current && !dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (e.target === e.currentTarget && dropTarget !== null) setDropTarget(null);
  };

  const onBarDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if ((e.target as Element | null)?.closest?.('[data-testid="file-tab"]')) return;
    const id = draggedId(e);
    if (id) reorderTab(id, paneId, null, true);
    clearDrag();
  };

  // --- context menu ---------------------------------------------------------
  const menuTab = menu ? (tabs.find((t) => t.id === menu.tabId) ?? null) : null;
  const menuItems: TabMenuItem[] = [];
  if (menu && menuTab) {
    const ordered = tabs.filter((t) => t.pane === menuTab.pane);
    const idx = ordered.findIndex((t) => t.id === menuTab.id);
    const act = (fn: () => void) => () => {
      setMenu(null);
      fn();
    };
    const closeCandidates = (ids: string[]) => ids.filter((id) => {
      const t = ordered.find((x) => x.id === id);
      return !!t && !t.pinned;
    });
    const others = closeCandidates(ordered.filter((t) => t.id !== menuTab.id).map((t) => t.id));
    const right = closeCandidates(ordered.slice(idx + 1).map((t) => t.id));
    const saved = closeCandidates(ordered.filter((t) => !t.dirty).map((t) => t.id));
    const all = closeCandidates(ordered.map((t) => t.id));
    const root = menuTab.remote ? null : rootForPath(roots, menuTab.path);
    const cleanRoot = root ? root.path.replace(/[\\/]+$/, "") : "";
    const relPath = root
      ? menuTab.path.slice(cleanRoot.length).replace(/^[\\/]+/, "")
      : null;

    menuItems.push({
      label: "关闭",
      icon: Cancel01Icon,
      run: act(() => requestCloseTab(menuTab.id)),
    });
    menuItems.push(
      {
        label: "关闭其他",
        icon: CancelSquareIcon,
        disabled: others.length === 0,
        run: act(() => requestCloseTabs(others)),
      },
      {
        label: "关闭右侧标签页",
        icon: PanelRightCloseIcon,
        disabled: right.length === 0,
        run: act(() => requestCloseTabs(right)),
      },
      {
        label: "关闭已保存",
        icon: Delete02Icon,
        disabled: saved.length === 0,
        run: act(() => requestCloseTabs(saved)),
      },
      {
        label: "全部关闭",
        icon: CancelSquareIcon,
        disabled: all.length === 0,
        danger: true,
        run: act(() => requestCloseTabs(all)),
      },
      {
        label: "复制路径",
        icon: Copy01Icon,
        dividerBefore: true,
        run: act(() => {
          void copyText(menuTab.path)
            .then(() => notify.success("已复制路径"))
            .catch((err) =>
              notify.error("复制失败", { description: formatError(err), key: "tab-copy" }),
            );
        }),
      },
      {
        label: "复制相对路径",
        icon: CopySlashIcon,
        disabled: !relPath,
        run: act(() => {
          if (!relPath) return;
          void copyText(relPath)
            .then(() => notify.success("已复制相对路径"))
            .catch((err) =>
              notify.error("复制失败", { description: formatError(err), key: "tab-copy" }),
            );
        }),
      },
      {
        label: "在文件资源管理器中显示",
        icon: FolderOpenIcon,
        dividerBefore: true,
        disabled: !!menuTab.remote,
        run: act(() => {
          void revealInExplorer(menuTab.path).catch((err) =>
            notify.error("在文件资源管理器中显示失败", {
              description: formatError(err),
              key: "tab-reveal",
            }),
          );
        }),
      },
      {
        label: "在资源管理器视图中显示",
        icon: FolderTreeIcon,
        disabled: !!menuTab.remote,
        run: act(() => {
          void revealInExplorerView(menuTab.path);
        }),
      },
      {
        label: menuTab.pinned ? "取消固定" : "固定",
        icon: menuTab.pinned ? PinOffIcon : PinIcon,
        dividerBefore: true,
        run: act(() => togglePinTab(menuTab.id)),
      },
    );
  }

  return (
    <>
      <div
        className={`flex h-9 shrink-0 items-center border-b border-line bg-panel ${
          isActivePane ? "" : "opacity-90"
        }`}
        onDragOver={onBarDragOver}
        onDrop={onBarDrop}
      >
        <div
          role="tablist"
          aria-label={paneId === "side" ? "右侧分栏标签页" : "标签页"}
          className="flex min-w-0 flex-1 items-center overflow-x-auto px-1.5"
        >
          <div ref={stripRef} className="relative flex items-center gap-1">
            <span
              aria-hidden
              data-testid="tab-indicator"
              className="pointer-events-none absolute top-0 left-0 z-0 rounded-md bg-panel-2 shadow-[inset_0_0_0_1px_var(--color-line)] will-change-transform"
              style={{
                width: indicator.width,
                height: indicator.height,
                opacity: indicator.ready ? 1 : 0,
                transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`,
                transition: indicator.animate
                  ? "transform 380ms cubic-bezier(0.22, 1, 0.36, 1), width 380ms cubic-bezier(0.22, 1, 0.36, 1), height 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease"
                  : "none",
              }}
            />
            {paneTabs.map((tab) => {
              const active = tab.id === paneActive;
              const isDropTarget = dropTarget?.tabId === tab.id;
              const project = tab.remote ? null : rootForPath(roots, tab.path);
              return (
                <div
                  key={tab.id}
                  ref={setTabRef(tab.id)}
                  role="tab"
                aria-selected={active}
                data-pinned={tab.pinned ? "true" : undefined}
                data-preview={tab.preview ? "true" : undefined}
                draggable
                title={`${tab.remote ? `${tab.remote.hostName}:${tab.remote.remotePath}` : tab.path}${tab.remote ? "\n远程文件（Ctrl+S 写回远端）" : ""}${tab.preview ? "\n预览标签（双击固定为普通标签）" : ""}${tab.pinned ? "\n已固定" : ""}${tab.diskChanged ? (tab.remote ? "\n远程文件已变更" : "\n磁盘已变更") : ""}${tab.missing ? "\n文件已被删除" : ""}`}
                onClick={() => setActiveTab(tab.id)}
                onDoubleClick={(e) => {
                  if ((e.target as HTMLElement).closest("button")) return;
                  if (tab.preview) promotePreviewTab(tab.id);
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    requestCloseTab(tab.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
                }}
                onDragStart={(e) => {
                  dragRef.current = tab.id;
                  setDragId(tab.id);
                  e.dataTransfer.setData("text/plain", tab.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={clearDrag}
                onDragOver={(e) => onTabDragOver(e, tab.id)}
                onDrop={(e) => onTabDrop(e, tab.id)}
                data-testid="file-tab"
                className={`group relative z-10 flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-colors ${
                  active
                    ? "text-ink"
                    : "text-muted hover:bg-panel-2/60 hover:text-ink"
                } ${dragId === tab.id ? "opacity-50" : ""}`}
              >
                {isDropTarget && (
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute top-1 -bottom-0.5 w-0.5 bg-accent ${
                      dropTarget?.after ? "-right-1" : "-left-1"
                    }`}
                  />
                )}
                {tab.pinned && (
                  <UiIcon
                    icon={PinIcon}
                    size={12}
                    strokeWidth={1.7}
                    className="shrink-0 text-muted"
                  />
                )}
                {project && (
                  <span
                    aria-hidden
                    title={`项目：${project.name}`}
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: project.color }}
                  />
                )}
                {tab.remote && (
                  <span
                    title={`远程主机：${tab.remote.hostName}`}
                    className="shrink-0 rounded bg-accent/15 px-1 text-[9px] leading-4 font-medium text-accent-2"
                  >
                    远程
                  </span>
                )}
                <span className={`max-w-52 truncate ${tab.preview ? "italic" : ""}`}>
                  {tab.name}
                </span>
                {tab.missing && (
                  <span title="文件已被删除" className="text-[11px] font-bold text-red-400">
                    !
                  </span>
                )}
                {tab.diskChanged && !tab.missing && (
                  <span title="磁盘已变更" className="text-[11px] font-bold text-accent-2">
                    ≠
                  </span>
                )}
                <button
                  type="button"
                  aria-label={tab.dirty ? "未保存" : `关闭 ${tab.name}`}
                  title={tab.dirty ? "有未保存的更改" : "关闭"}
                  onClick={(e) => {
                    e.stopPropagation();
                    requestCloseTab(tab.id);
                  }}
                  className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-[13px] leading-none hover:bg-line hover:text-ink"
                >
                  {tab.dirty ? (
                    <span className="h-2 w-2 rounded-full bg-accent group-hover:hidden" />
                  ) : null}
                  <span
                    className={
                      tab.dirty
                        ? "hidden group-hover:inline"
                        : "opacity-50 group-hover:opacity-100"
                    }
                  >
                    ×
                  </span>
                </button>
              </div>
            );
          })}
          </div>
        </div>

        {paneId === "side" && (
          <button
            type="button"
            onClick={toggleSplit}
            title="关闭分栏 (Ctrl+\)"
            aria-label="关闭分栏"
            className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={PanelRightCloseIcon} size={16} strokeWidth={1.6} />
          </button>
        )}
      </div>

      {menu && menuTab && (
        <div
          role="menu"
          aria-label="文件标签菜单"
          data-testid="tab-context-menu"
          className="fixed z-[70] min-w-52 rounded-md border border-line bg-panel-2 py-1 text-[12.5px] text-ink shadow-2xl"
          style={{
            left: Math.min(menu.x, window.innerWidth - 230),
            top: Math.min(menu.y, window.innerHeight - 32 * menuItems.length - 16),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuItems.map((item) => (
            <div key={item.label}>
              {item.dividerBefore && <div className="my-1 h-px bg-line" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={item.run}
                className={`flex h-7 w-full items-center gap-2 px-2.5 text-left disabled:cursor-default disabled:opacity-40 ${
                  item.danger
                    ? "text-red-400 hover:bg-red-500/10 disabled:hover:bg-transparent"
                    : "text-ink hover:bg-panel disabled:hover:bg-transparent"
                }`}
              >
                <UiIcon
                  icon={item.icon}
                  size={14}
                  strokeWidth={1.6}
                  className="shrink-0 text-muted"
                />
                <span className="truncate">{item.label}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
