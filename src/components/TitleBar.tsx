import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { useWorkspace } from "../stores/workspace";

type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

const EDGE = "pointer-events-auto fixed z-[95]";
const RESIZE_HANDLES: { dir: ResizeDirection; className: string }[] = [
  { dir: "North", className: "top-0 right-2 left-2 h-1 cursor-ns-resize" },
  { dir: "South", className: "right-2 bottom-0 left-2 h-1 cursor-ns-resize" },
  { dir: "West", className: "top-2 bottom-2 left-0 w-1 cursor-ew-resize" },
  { dir: "East", className: "top-2 right-0 bottom-2 w-1 cursor-ew-resize" },
  { dir: "NorthWest", className: "top-0 left-0 h-2 w-2 cursor-nwse-resize" },
  { dir: "NorthEast", className: "top-0 right-0 h-2 w-2 cursor-nesw-resize" },
  { dir: "SouthWest", className: "bottom-0 left-0 h-2 w-2 cursor-nesw-resize" },
  { dir: "SouthEast", className: "right-0 bottom-0 h-2 w-2 cursor-nwse-resize" },
];

/** Invisible edge/corner hit areas that restore window resizing without native decorations. */
export function WindowResizeHandles() {
  return (
    <>
      {RESIZE_HANDLES.map(({ dir, className }) => (
        <div
          key={dir}
          data-resize-dir={dir}
          aria-hidden="true"
          className={`${EDGE} ${className}`}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            void getCurrentWindow()
              .startResizeDragging(dir)
              .catch(() => {});
          }}
        />
      ))}
    </>
  );
}

export function TitleBar() {
  const tabName = useWorkspace(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.name ?? null,
  );
  const tabDirty = useWorkspace(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.dirty ?? false,
  );
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const win = getCurrentWindow();
    void win
      .isMaximized()
      .then((value) => {
        if (!cancelled) setMaximized(value);
      })
      .catch(() => {});
    void win
      .onResized(() => {
        void win
          .isMaximized()
          .then((value) => {
            if (!cancelled) setMaximized(value);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const minimize = () => {
    void getCurrentWindow().minimize().catch(() => {});
  };
  const toggleMaximize = () => {
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };
  const closeWindow = () => {
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <header
      className="relative flex h-8 shrink-0 items-center border-b border-line bg-panel select-none"
      data-testid="title-bar"
    >
      <div
        className="flex h-full min-w-0 flex-1 items-center gap-2 px-2.5"
        data-tauri-drag-region
        onDoubleClick={toggleMaximize}
      >
        <div className="pointer-events-none flex min-w-0 items-center gap-2" data-tauri-drag-region>
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-accent text-[10px] font-bold text-[#1a1405]">
            P
          </span>
          <span className="shrink-0 text-[12px] font-semibold tracking-wide text-ink">Pantala</span>
          {tabName && (
            <>
              <span className="h-3 w-px shrink-0 bg-line" />
              <span className="min-w-0 truncate text-[11px] text-muted">
                {tabName}
                {tabDirty && <span className="ml-1 text-accent">●</span>}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="flex h-full shrink-0 items-stretch">
        <button
          type="button"
          aria-label="最小化窗口"
          title="最小化"
          onClick={minimize}
          className="flex h-full w-11 items-center justify-center text-muted hover:bg-panel-2 hover:text-ink"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M3 8.5h10" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={maximized ? "还原窗口" : "最大化窗口"}
          title={maximized ? "还原" : "最大化"}
          onClick={toggleMaximize}
          className="flex h-full w-11 items-center justify-center text-muted hover:bg-panel-2 hover:text-ink"
        >
          {maximized ? (
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.2">
              <rect x="2.5" y="5" width="8" height="8" rx="0.8" />
              <path d="M5.5 5V3.2c0-.4.3-.7.7-.7h6.1c.4 0 .7.3.7.7v6.1c0 .4-.3.7-.7.7H12" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.2">
              <rect x="3" y="3" width="10" height="10" rx="0.8" />
            </svg>
          )}
        </button>
        <button
          type="button"
          aria-label="关闭窗口"
          title="关闭"
          onClick={closeWindow}
          className="flex h-full w-11 items-center justify-center text-muted hover:bg-[#e81123] hover:text-white"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>
    </header>
  );
}
