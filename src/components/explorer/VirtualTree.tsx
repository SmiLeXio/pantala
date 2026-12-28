import { useEffect, useMemo, useRef, useState } from "react";
import { Cancel01Icon, ChevronRightIcon, FileAddIcon, FolderAddIcon } from "@hugeicons/core-free-icons";

import { FileGlyph } from "../FileIcon";
import { UiIcon } from "../icons";
import { activeRootOf, normProjectPath } from "../../lib/project";
import type { DirEntry } from "../../lib/tauri";
import { useWorkspace, type RootFolder } from "../../stores/workspace";

const ROW_HEIGHT = 26;
const OVERSCAN = 8;

export type TreeRow =
  | { type: "root"; key: string; root: RootFolder; depth: 0 }
  | { type: "dir"; key: string; root: RootFolder; entry: DirEntry; depth: number }
  | { type: "file"; key: string; root: RootFolder; entry: DirEntry; depth: number }
  | { type: "loading"; key: string; root: RootFolder; depth: number };

export type RowTarget =
  | { kind: "root"; root: RootFolder }
  | { kind: "dir"; path: string; root: RootFolder }
  | { kind: "file"; path: string; root: RootFolder };

interface VirtualTreeProps {
  onContextMenu: (target: RowTarget, x: number, y: number) => void;
  onNewFile: (parent: string) => void;
  onNewFolder: (parent: string) => void;
  onRemoveRoot: (root: RootFolder) => void;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <UiIcon
      icon={ChevronRightIcon}
      size={12}
      strokeWidth={1.9}
      className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
    />
  );
}

function IconButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      onContextMenu={(e) => e.stopPropagation()}
      className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-line hover:text-ink"
    >
      {children}
    </button>
  );
}

function buildRows(
  roots: RootFolder[],
  expanded: Record<string, boolean>,
  children: Record<string, DirEntry[]>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (root: RootFolder, entries: DirEntry[], depth: number) => {
    for (const entry of entries) {
      if (entry.is_dir) {
        rows.push({ type: "dir", key: `${root.path}|${entry.path}`, root, entry, depth });
        if (expanded[entry.path]) {
          const kids = children[entry.path];
          if (kids === undefined) {
            rows.push({
              type: "loading",
              key: `${root.path}|${entry.path}|loading`,
              root,
              depth: depth + 1,
            });
          } else {
            walk(root, kids, depth + 1);
          }
        }
      } else {
        rows.push({ type: "file", key: `${root.path}|${entry.path}`, root, entry, depth });
      }
    }
  };

  for (const root of roots) {
    rows.push({ type: "root", key: `root:${root.path}`, root, depth: 0 });
    if (!expanded[root.path]) continue;
    const entries = children[root.path];
    if (entries === undefined) {
      rows.push({
        type: "loading",
        key: `root:${root.path}|loading`,
        root,
        depth: 0,
      });
    } else {
      walk(root, entries, 0);
    }
  }
  return rows;
}

export function VirtualTree({
  onContextMenu,
  onNewFile,
  onNewFolder,
  onRemoveRoot,
}: VirtualTreeProps) {
  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const expanded = useWorkspace((s) => s.expanded);
  const children = useWorkspace((s) => s.children);
  const activePath = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab?.path ?? null;
  });
  const toggleDir = useWorkspace((s) => s.toggleDir);
  const openFile = useWorkspace((s) => s.openFile);
  const revealRequest = useWorkspace((s) => s.revealRequest);

  const activeRoot = activeRootOf(roots, activeRootPath);
  const rows = useMemo(
    () => (activeRoot ? buildRows([activeRoot], expanded, children) : []),
    [activeRoot, expanded, children],
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight || 600);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset scroll if roots are removed and the list shrinks dramatically.
  useEffect(() => {
    if (scrollTop > rows.length * ROW_HEIGHT) {
      setScrollTop(0);
      if (containerRef.current) containerRef.current.scrollTop = 0;
    }
  }, [rows.length, scrollTop]);

  // Reveal-from-tab-menu: center the requested file once its row exists.
  useEffect(() => {
    if (!revealRequest) return;
    const wanted = normProjectPath(revealRequest.path);
    const index = rows.findIndex(
      (row) =>
        (row.type === "file" || row.type === "dir") &&
        normProjectPath(row.entry.path) === wanted,
    );
    if (index < 0) return;
    const top = Math.max(0, index * ROW_HEIGHT - Math.max(0, (viewportH - ROW_HEIGHT) / 2));
    setScrollTop(top);
    if (containerRef.current) containerRef.current.scrollTop = top;
  }, [revealRequest, rows, viewportH]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / ROW_HEIGHT) + OVERSCAN);
  const visible = rows.slice(start, end);

  return (
    <div
      ref={containerRef}
      className="h-full overflow-y-auto overflow-x-hidden"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: rows.length * ROW_HEIGHT, position: "relative", width: "100%" }}>
        {visible.map((row, index) => {
          const top = (start + index) * ROW_HEIGHT;
          const style: React.CSSProperties = {
            position: "absolute",
            top,
            left: 0,
            right: 0,
            height: ROW_HEIGHT,
          };
          if (row.type === "root") {
            const open = !!expanded[row.root.path];
            return (
              <div
                key={row.key}
                style={style}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onContextMenu({ kind: "root", root: row.root }, e.clientX, e.clientY);
                }}
                className="group flex items-center gap-1.5 border-b border-line/60 bg-panel pr-1.5 pl-2 text-[13px] font-medium text-ink hover:bg-panel-2"
              >
                <button
                  type="button"
                  onClick={() => toggleDir(row.root.path)}
                  title={row.root.path}
                  className="flex min-w-0 flex-1 items-center gap-1.5 py-[3px] text-left"
                >
                  <Chevron open={open} />
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.root.color }}
                  />
                  <span className="truncate">{row.root.name}</span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <IconButton title="新建文件" onClick={() => onNewFile(row.root.path)}>
                    <UiIcon icon={FileAddIcon} size={14} strokeWidth={1.6} />
                  </IconButton>
                  <IconButton title="新建文件夹" onClick={() => onNewFolder(row.root.path)}>
                    <UiIcon icon={FolderAddIcon} size={14} strokeWidth={1.6} />
                  </IconButton>
                  <IconButton title="关闭项目" onClick={() => onRemoveRoot(row.root)}>
                    <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.7} />
                  </IconButton>
                </div>
              </div>
            );
          }

          if (row.type === "loading") {
            return (
              <div
                key={row.key}
                style={{ ...style, paddingLeft: 30 + row.depth * 14 }}
                className="flex items-center gap-2 text-xs text-muted"
              >
                加载中…
              </div>
            );
          }

          const indent = 12 + row.depth * 14;
          if (row.type === "dir") {
            const open = !!expanded[row.entry.path];
            return (
              <button
                type="button"
                key={row.key}
                style={{ ...style, paddingLeft: indent }}
                title={row.entry.path}
                onClick={() => toggleDir(row.entry.path)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onContextMenu(
                    { kind: "dir", path: row.entry.path, root: row.root },
                    e.clientX,
                    e.clientY,
                  );
                }}
                className="flex w-full items-center gap-1.5 pr-2 text-left text-[13px] text-ink hover:bg-panel-2"
              >
                <Chevron open={open} />
                <FileGlyph name={row.entry.name} isDir open={open} />
                <span className="truncate">{row.entry.name}</span>
              </button>
            );
          }

          const revealed =
            !!revealRequest &&
            normProjectPath(revealRequest.path) === normProjectPath(row.entry.path);
          const active = (activePath !== null && activePath === row.entry.path) || revealed;
          return (
            <button
              type="button"
              key={row.key}
              style={{ ...style, paddingLeft: indent + 18 }}
              title={row.entry.path}
              data-revealed={revealed ? "true" : undefined}
              onClick={() => void openFile(row.entry.path, undefined, { preview: true })}
              onDoubleClick={() => void openFile(row.entry.path)}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(
                  { kind: "file", path: row.entry.path, root: row.root },
                  e.clientX,
                  e.clientY,
                );
              }}
              className={`flex w-full items-center gap-1.5 pr-2 text-left text-[13px] ${
                active ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel-2 hover:text-ink"
              }`}
            >
              <FileGlyph name={row.entry.name} isDir={false} />
              <span className="truncate">{row.entry.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
