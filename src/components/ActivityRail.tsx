import type { ReactNode } from "react";
import {
  ComputerTerminal01Icon,
  Database01Icon,
  Folder01Icon,
  GitBranchIcon,
  KeyboardIcon,
  Search01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import { indicatorStyle, useSlidingIndicator } from "../lib/useSlidingIndicator";
import { useSearch } from "../stores/search";
import { useGit, type SidebarMode } from "../stores/git";
import { useTerminals } from "../stores/terminal";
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

async function openDbSidebar() {
  const ws = useWorkspace.getState();
  const git = useGit.getState();
  if (ws.sidebarVisible && git.sidebarMode === "db") {
    ws.toggleSidebar();
    return;
  }
  if (!ws.sidebarVisible) ws.toggleSidebar();
  if (git.sidebarMode !== "db") git.setSidebarMode("db");
  // Load the database store and connection list only on first use.
  const { useDbStore } = await import("../stores/db");
  void useDbStore.getState().loadConnections();
}

function RailButton({
  label,
  title,
  active = false,
  onClick,
  children,
  badge,
  indicatorDriven = false,
  buttonRef,
}: {
  label: string;
  title: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  badge?: number;
  /** The sliding rail indicator draws the active background instead of the button. */
  indicatorDriven?: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className={`relative z-10 flex h-9 w-9 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/70 ${
        active
          ? indicatorDriven
            ? "text-ink"
            : "bg-panel-2 text-ink"
          : "text-muted hover:bg-panel-2/70 hover:text-ink"
      }`}
    >
      {active && !indicatorDriven && (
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
  const terminalVisible = useTerminals((s) => s.visible);

  const railActive =
    sidebarOpen &&
    (sidebarMode === "explorer" ||
      sidebarMode === "search" ||
      sidebarMode === "git" ||
      sidebarMode === "db")
      ? sidebarMode
      : null;
  const { stripRef, setItemRef, indicator } = useSlidingIndicator(railActive);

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

      <div ref={stripRef} className="relative mt-1 flex flex-col items-center gap-1">
        <span
          aria-hidden
          data-testid="activity-rail-indicator"
          className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-panel-2 shadow-[inset_0_0_0_1px_var(--color-line)] will-change-transform"
          style={indicatorStyle(indicator)}
        />
        <RailButton
          label="资源管理器"
          title="资源管理器 (Ctrl+Shift+E)"
          active={sidebarOpen && sidebarMode === "explorer"}
          indicatorDriven
          buttonRef={setItemRef("explorer")}
          onClick={() => openSidebarMode("explorer")}
        >
          <UiIcon icon={Folder01Icon} size={19} strokeWidth={1.6} />
        </RailButton>
        <RailButton
          label="搜索"
          title="搜索 (Ctrl+Shift+F)"
          active={sidebarOpen && sidebarMode === "search"}
          indicatorDriven
          buttonRef={setItemRef("search")}
          onClick={() => openSidebarMode("search")}
        >
          <UiIcon icon={Search01Icon} size={19} strokeWidth={1.6} />
        </RailButton>
        <RailButton
          label="源代码管理"
          title="源代码管理 (Ctrl+Shift+G)"
          active={sidebarOpen && sidebarMode === "git"}
          indicatorDriven
          buttonRef={setItemRef("git")}
          onClick={() => openSidebarMode("git")}
          badge={changeCount}
        >
          <UiIcon icon={GitBranchIcon} size={19} strokeWidth={1.6} />
        </RailButton>
        <div
          aria-hidden
          data-testid="activity-rail-divider"
          className="my-0.5 h-px w-3 shrink-0 bg-line"
        />
        <RailButton
          label="数据库"
          title="数据库"
          active={sidebarOpen && sidebarMode === "db"}
          indicatorDriven
          buttonRef={setItemRef("db")}
          onClick={() => void openDbSidebar()}
        >
          <UiIcon icon={Database01Icon} size={19} strokeWidth={1.6} />
        </RailButton>
      </div>

      <div className="flex-1" />

      <div className="flex flex-col items-center gap-1">
        <RailButton
          label="终端"
          title="嵌入式终端 (Ctrl+`)"
          active={terminalVisible}
          onClick={() => void useWorkspace.getState().openTerminalHere()}
        >
          <UiIcon icon={ComputerTerminal01Icon} size={19} strokeWidth={1.6} />
        </RailButton>
        <RailButton
          label="键盘快捷键"
          title="键盘快捷键 (F1)"
          onClick={() => useWorkspace.getState().setShortcutsOpen(true)}
        >
          <UiIcon icon={KeyboardIcon} size={19} strokeWidth={1.6} />
        </RailButton>
        <RailButton
          label="设置"
          title="设置 (Ctrl+,)"
          onClick={() => useWorkspace.getState().setSettingsOpen(true)}
        >
          <UiIcon icon={Settings01Icon} size={19} strokeWidth={1.6} />
        </RailButton>
      </div>
    </nav>
  );
}
