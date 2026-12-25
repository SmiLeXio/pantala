import { useEffect, useMemo, useRef, useState } from "react";

import { activeRootOf } from "../../lib/project";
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

function fileDotColor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "#f0c94a";
    case "ts":
    case "tsx":
      return "#5aa2f0";
    case "json":
      return "#e8a33d";
    case "html":
    case "htm":
    case "css":
      return "#e8775a";
    case "md":
    case "markdown":
      return "#8b98b8";
    default:
      return "#5b6472";
  }
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`h-3 w-3 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
      fill="currentColor"
    >
      <path d="M6 3.5 10.5 8 6 12.5z" />
    </svg>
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
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6L9 2z" />
                      <path d="M9 2v4h4M8 8v4M6 10h4" />
                    </svg>
                  </IconButton>
                  <IconButton title="新建文件夹" onClick={() => onNewFolder(row.root.path)}>
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.7l1.3 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z" />
                      <path d="M8 7v3.5M6.25 8.75h3.5" />
                    </svg>
                  </IconButton>
                  <IconButton title="关闭项目" onClick={() => onRemoveRoot(row.root)}>
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M4 4l8 8M12 4l-8 8" />
                    </svg>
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
                <span className="truncate">{row.entry.name}</span>
              </button>
            );
          }

          const active = activePath !== null && activePath === row.entry.path;
          return (
            <button
              type="button"
              key={row.key}
              style={{ ...style, paddingLeft: indent + 18 }}
              title={row.entry.path}
              onClick={() => void openFile(row.entry.path)}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(
                  { kind: "file", path: row.entry.path, root: row.root },
                  e.clientX,
                  e.clientY,
                );
              }}
              className={`flex w-full items-center gap-2 pr-2 text-left text-[13px] ${
                active ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel-2 hover:text-ink"
              }`}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: fileDotColor(row.entry.name) }}
              />
              <span className="truncate">{row.entry.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
