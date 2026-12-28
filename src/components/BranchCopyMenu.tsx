import { useEffect } from "react";
import { FolderGit2Icon, GitBranchIcon } from "@hugeicons/core-free-icons";

import { UiIcon, type IconSvgElement } from "./icons";
import { copyText, formatError } from "../lib/tauri";
import { useWorkspace } from "../stores/workspace";

export interface BranchCopyAnchor {
  x: number;
  y: number;
}

interface BranchCopyMenuProps {
  anchor: BranchCopyAnchor | null;
  /** Raw branch name (no detached-HEAD display alias). */
  branchName: string;
  /** Raw worktree directory name (no display alias or ellipsis). */
  worktreeName: string;
  onClose: () => void;
}

const MENU_HEIGHT = 72;
const MENU_WIDTH = 176;

function MenuItem({
  label,
  icon,
  title,
  disabled,
  onClick,
}: {
  label: string;
  icon: IconSvgElement;
  title: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="flex h-7 w-full items-center gap-2 px-2.5 text-left text-ink hover:bg-panel disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <UiIcon icon={icon} size={14} strokeWidth={1.6} className="shrink-0 text-muted" />
      <span className="truncate">{label}</span>
    </button>
  );
}

/** Context menu for the status bar / Git sidebar branch & worktree chips. */
export function BranchCopyMenu({
  anchor,
  branchName,
  worktreeName,
  onClose,
}: BranchCopyMenuProps) {
  useEffect(() => {
    if (!anchor) return;
    const onMouseDown = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-testid="branch-copy-menu"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onBlur = () => onClose();
    const onResize = () => onClose();
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;

  const copy = (value: string, okText: string) => {
    if (!value) return;
    onClose();
    void copyText(value)
      .then(() => useWorkspace.getState().setStatus({ kind: "info", text: okText }))
      .catch((err) =>
        useWorkspace.getState().setStatus({ kind: "error", text: formatError(err) }),
      );
  };

  const left = Math.max(8, Math.min(anchor.x, window.innerWidth - MENU_WIDTH - 8));
  const top = Math.max(8, Math.min(anchor.y + 4, window.innerHeight - MENU_HEIGHT - 8));

  return (
    <div
      role="menu"
      aria-label="分支与工作树菜单"
      data-testid="branch-copy-menu"
      className="fixed z-[75] min-w-44 rounded-md border border-line bg-panel-2 py-1 text-[12.5px] text-ink shadow-2xl"
      style={{ left, top }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuItem
        label="复制分支名"
        icon={GitBranchIcon}
        title={branchName ? `复制分支名：${branchName}` : "当前没有可复制的分支名"}
        disabled={!branchName}
        onClick={() => copy(branchName, "已复制分支名")}
      />
      <MenuItem
        label="复制工作树名"
        icon={FolderGit2Icon}
        title={worktreeName ? `复制工作树名：${worktreeName}` : "当前没有可复制的工作树名"}
        disabled={!worktreeName}
        onClick={() => copy(worktreeName, "已复制工作树名")}
      />
    </div>
  );
}
