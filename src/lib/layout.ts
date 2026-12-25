/** Persisted layout preferences (kept separate from the per-workspace session). */

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 520;
export const SIDEBAR_DEFAULT_WIDTH = 256;

/** Keep enough room for the activity rail, resizer and a usable editor card. */
const CHROME_WIDTH = 44 + 12 + 8 + 2 + 360;

const LAYOUT_KEY = "pantala.layout.v1";

export function maxSidebarWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth)) return SIDEBAR_MAX_WIDTH;
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, Math.floor(viewportWidth - CHROME_WIDTH)),
  );
}

/** Clamp a wanted width to the fixed bounds and the width still fitting the window. */
export function clampSidebarWidth(width: number, viewportWidth = Infinity): number {
  const max = maxSidebarWidth(viewportWidth);
  if (!Number.isFinite(width)) return Math.min(SIDEBAR_DEFAULT_WIDTH, max);
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(max, Math.round(width)));
}

export function loadSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return SIDEBAR_DEFAULT_WIDTH;
    const data = JSON.parse(raw) as { sidebarWidth?: unknown };
    if (typeof data?.sidebarWidth !== "number") return SIDEBAR_DEFAULT_WIDTH;
    return clampSidebarWidth(data.sidebarWidth);
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

export function saveSidebarWidth(width: number): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ sidebarWidth: clampSidebarWidth(width) }));
  } catch {
    // Storage might be unavailable; the width still applies for this run.
  }
}
