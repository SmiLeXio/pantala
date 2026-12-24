/** Session persistence in localStorage: last folder, tabs and cursor positions. */

import type { CursorPos } from "./cursors";

export interface SessionTab {
  path: string;
  cursor: CursorPos | null;
}

export interface SessionState {
  root: string | null;
  tabs: SessionTab[];
  activeTabId: string | null;
}

const STORAGE_KEY = "pantala.session.v1";

export function loadSession(): SessionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SessionState>;
    if (!data || typeof data.root !== "string") return null;
    const tabs: SessionTab[] = Array.isArray(data.tabs)
      ? data.tabs
          .filter((t): t is SessionTab => !!t && typeof t.path === "string")
          .map((t) => ({
            path: t.path,
            cursor:
              t.cursor && typeof t.cursor.anchor === "number" && typeof t.cursor.head === "number"
                ? { anchor: t.cursor.anchor, head: t.cursor.head }
                : null,
          }))
      : [];
    return {
      root: data.root,
      tabs,
      activeTabId: typeof data.activeTabId === "string" ? data.activeTabId : null,
    };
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
