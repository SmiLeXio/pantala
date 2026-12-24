/** Per-tab cursor memory, kept outside React state to avoid re-renders per keystroke. */

export interface CursorPos {
  anchor: number;
  head: number;
}

export const cursors = new Map<string, CursorPos>();
