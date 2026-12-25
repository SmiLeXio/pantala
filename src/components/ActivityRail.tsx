import type { ReactNode } from "react";

import { useSearch } from "../stores/search";
import { useGit, type SidebarMode } from "../stores/git";
import { useWorkspace } from "../stores/workspace";

function openSidebarMode(mode: SidebarMode) {
  const ws = useWorkspace.getState();
  const git = useGit.getState();
  // Clicking the active mode collapses the sidebar; otherwise switch to it.
  if (ws.sidebarVisible && git.sidebarMode === mode) {
    ws.toggleSidebar();
    return;
  }
  if (!ws.sidebarVisible) ws.toggleSidebar();
  if (git.sidebarMode !== mode) git.setSidebarMode(mode);
  if (mode === "search") useSearch.getState().requestFocus();
}

function RailButton({
  label,
  title,
  active = false,
  onClick,
  children,
  badge,
}: {
  label: string;
  title: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  badge?: number;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/70 ${
        active
          ? "bg-panel-2 text-ink"
          : "text-muted hover:bg-panel-2/70 hover:text-ink"
      }`}
    >
      {active && (
        <span
          aria-hidden
          className="absolute top-2 bottom-2 left-0 w-[2px] rounded-full bg-accent"
        />
      )}
      {children}
      {badge !== undefined && badge > 0 && (
        <span className="pointer-events-none absolute top-0.5 right-0.5 flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-accent px-1 text-[9px] leading-none font-semibold text-[#1a1405]">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

/** Slim border rail that hosts the primary view switches and window-level actions. */
export function ActivityRail() {
  const sidebarVisible = useWorkspace((s) => s.sidebarVisible);
  const sidebarMode = useGit((s) => s.sidebarMode);
  const sidebarOpen = sidebarVisible;

  const repos = useGit((s) => s.repos);
  const activeRepo = useGit((s) => s.activeRepo);
  const repo = activeRepo ? repos[activeRepo] : Object.values(repos)[0];
  const changeCount = repo
    ? new Set([
        ...repo.staged.map((c) => c.path),
        ...repo.unstaged.map((c) => c.path),
        ...repo.untracked.map((c) => c.path),
        ...repo.conflicted.map((c) => c.path),
      ]).size
    : 0;

  return (
    <nav
      aria-label="功能栏"
      data-testid="activity-rail"
      className="flex w-11 shrink-0 flex-col items-center pb-1.5 select-none"
    >
      <div className="flex h-8 shrink-0 items-center justify-center">
        <img
          src="/logo.png"
          alt="Pantala"
          draggable={false}
          className="h-[22px] w-[22px] select-none"
        />
      </div>

      <div className="mt-1 flex flex-col items-center gap-1">
        <RailButton
          label="资源管理器"
          title="资源管理器 (Ctrl+Shift+E)"
          active={sidebarOpen && sidebarMode === "explorer"}
          onClick={() => openSidebarMode("explorer")}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
            <path d="M1.8 4.3A1.3 1.3 0 0 1 3.1 3h2.6l1.3 1.5h5.9a1.3 1.3 0 0 1 1.3 1.3v5.9a1.3 1.3 0 0 1-1.3 1.3H3.1a1.3 1.3 0 0 1-1.3-1.3V4.3z" />
          </svg>
        </RailButton>
        <RailButton
          label="搜索"
          title="搜索 (Ctrl+Shift+F)"
          active={sidebarOpen && sidebarMode === "search"}
          onClick={() => openSidebarMode("search")}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round">
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L14 14" />
          </svg>
        </RailButton>
        <RailButton
          label="源代码管理"
          title="源代码管理 (Ctrl+Shift+G)"
          active={sidebarOpen && sidebarMode === "git"}
          onClick={() => openSidebarMode("git")}
          badge={changeCount}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <circle cx="4.5" cy="3.5" r="1.5" />
            <circle cx="4.5" cy="12.5" r="1.5" />
            <circle cx="11.5" cy="6" r="1.5" />
            <path d="M4.5 5v6M6 6h2.5a3 3 0 0 0 3-3" />
          </svg>
        </RailButton>
      </div>

      <div className="flex-1" />

      <div className="flex flex-col items-center gap-1">
        <RailButton
          label="外部终端"
          title="在外部终端打开 (Ctrl+`)"
          onClick={() => void useWorkspace.getState().openTerminalHere()}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.5" />
            <path d="M4.4 6.2l2.2 1.8-2.2 1.8M8.2 10h3.2" />
          </svg>
        </RailButton>
        <RailButton
          label="键盘快捷键"
          title="键盘快捷键 (F1)"
          onClick={() => useWorkspace.getState().setShortcutsOpen(true)}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <rect x="1.6" y="4" width="12.8" height="8" rx="1.6" />
            <path d="M4 6.8h.01M6.3 6.8h.01M8.6 6.8h.01M10.9 6.8h.01M4 9.2h.01M6.1 9.2h.01M8 9.2h4" />
          </svg>
        </RailButton>
        <RailButton
          label="设置"
          title="设置 (Ctrl+,)"
          onClick={() => useWorkspace.getState().setSettingsOpen(true)}
        >
          <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <circle cx="8" cy="8" r="2.1" />
            <path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" />
          </svg>
        </RailButton>
      </div>
    </nav>
  );
}
