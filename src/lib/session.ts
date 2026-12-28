/** Session persistence in localStorage: roots, tabs, cursor positions and expanded folders. */

import { ROOT_COLORS } from "./colors";
import type { CursorPos } from "./cursors";
import type { PaneId } from "./editorStates";

export interface RootConfig {
  path: string;
  name: string;
  color: string;
}

export interface SessionTab {
  path: string;
  cursor: CursorPos | null;
  scrollTop?: number;
  pane?: PaneId;
  pinned?: boolean;
  preview?: boolean;
}

export interface SessionState {
  roots: RootConfig[];
  /** Path of the active project tab. */
  activeRoot?: string | null;
  tabs: SessionTab[];
  activePath: string | null;
  expanded: string[];
  /** Active tab path per pane. */
  paneActive?: Record<PaneId, string | null>;
  activePane?: PaneId;
  splitOpen?: boolean;
}

const STORAGE_KEY = "pantala.session.v1";

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function loadSession(): SessionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!data || typeof data !== "object") return null;

    let roots: RootConfig[] = [];
    if (Array.isArray(data.roots)) {
      roots = (data.roots as Partial<RootConfig>[])
        .filter((r) => !!r && typeof r.path === "string")
        .map((r, i) => ({
          path: r.path as string,
          name: typeof r.name === "string" && r.name ? r.name : baseName(r.path as string),
          color:
            typeof r.color === "string" && r.color
              ? r.color
              : ROOT_COLORS[i % ROOT_COLORS.length],
        }));
    } else if (typeof data.root === "string" && data.root) {
      // Migrate the M0 single-root session shape.
      roots = [{ path: data.root, name: baseName(data.root), color: ROOT_COLORS[0] }];
    }
    if (roots.length === 0) return null;

    const tabs: SessionTab[] = Array.isArray(data.tabs)
      ? (data.tabs as Partial<SessionTab>[])
          .filter((t) => !!t && typeof t.path === "string")
          .map((t) => ({
            path: t.path as string,
            cursor:
              t.cursor &&
              typeof t.cursor.anchor === "number" &&
              typeof t.cursor.head === "number"
                ? { anchor: t.cursor.anchor, head: t.cursor.head }
                : null,
            scrollTop: typeof t.scrollTop === "number" ? t.scrollTop : undefined,
            pane: t.pane === "side" ? ("side" as const) : ("main" as const),
            pinned: t.pinned === true,
            preview: t.preview === true,
          }))
      : [];

    const activePath =
      typeof data.activePath === "string"
        ? data.activePath
        : typeof data.activeTabId === "string"
          ? data.activeTabId
          : null;

    const expandedRaw = Array.isArray(data.expanded)
      ? (data.expanded as unknown[]).filter((p): p is string => typeof p === "string")
      : [];
    const expanded =
      Array.isArray(data.roots) || expandedRaw.length > 0 || !data.root
        ? expandedRaw
        : [...expandedRaw, data.root as string];

    // M2 pane layout (optional; older sessions are single-pane).
    const paneRaw = (data.paneActive && typeof data.paneActive === "object"
      ? data.paneActive
      : {}) as Record<string, unknown>;
    const paneActive: Record<PaneId, string | null> = {
      main: typeof paneRaw.main === "string" ? paneRaw.main : activePath,
      side: typeof paneRaw.side === "string" ? paneRaw.side : null,
    };
    const activePane: PaneId = data.activePane === "side" ? "side" : "main";
    const splitOpen = data.splitOpen === true;

    const activeRoot = typeof data.activeRoot === "string" ? data.activeRoot : null;
    return { roots, activeRoot, tabs, activePath, expanded, paneActive, activePane, splitOpen };
  } catch {
    return null;
  }
}

export function saveSession(state: SessionState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage might be unavailable or full; session restore is best-effort.
  }
}
