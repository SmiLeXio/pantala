/**
 * Non-React state shared between the workspace store and CodeMirror editor views:
 * - one EditorState per open tab (kept alive across tab switches and pane moves)
 * - registry of mounted EditorViews per pane and which tab each view shows
 * - helpers that must touch both the store-facing state map and live views
 */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

export type PaneId = "main" | "side";

/** Tab id -> latest EditorState. */
export const editorStates = new Map<string, EditorState>();
/** Tab id -> last known scroll offset of its scroller. */
export const scrollTops = new Map<string, number>();

const viewTabs = new WeakMap<EditorView, string | null>();
const paneViews = new Map<PaneId, EditorView>();
const changeListeners = new Map<string, Set<() => void>>();

export function bindPaneView(paneId: PaneId, view: EditorView): void {
  paneViews.set(paneId, view);
}

export function unbindPaneView(paneId: PaneId, view: EditorView): void {
  if (paneViews.get(paneId) === view) paneViews.delete(paneId);
}

export function getPaneView(paneId: PaneId): EditorView | null {
  return paneViews.get(paneId) ?? null;
}

export function getViewTab(view: EditorView): string | null {
  return viewTabs.get(view) ?? null;
}

export function setViewTab(view: EditorView, tabId: string | null): void {
  viewTabs.set(view, tabId);
}

export function subscribeTabChange(tabId: string, fn: () => void): () => void {
  let set = changeListeners.get(tabId);
  if (!set) {
    set = new Set();
    changeListeners.set(tabId, set);
  }
  set.add(fn);
  return () => {
    const current = changeListeners.get(tabId);
    if (!current) return;
    current.delete(fn);
    if (current.size === 0) changeListeners.delete(tabId);
  };
}

export function notifyTabChange(tabId: string): void {
  const set = changeListeners.get(tabId);
  if (!set) return;
  for (const fn of [...set]) fn();
}

/**
 * Apply a transaction to a tab's stored EditorState (even when its view is not mounted)
 * and refresh any live view showing it. Returns the resulting document text.
 */
export function dispatchToTab(tabId: string, spec: TransactionSpec): string | null {
  const state = editorStates.get(tabId);
  if (!state) return null;
  const next = state.update(spec).state;
  editorStates.set(tabId, next);
  for (const view of paneViews.values()) {
    if (getViewTab(view) === tabId) view.setState(next);
  }
  return next.doc.toString();
}

/** Move the caret to 1-based `line` / `column` in the view of `paneId`. */
export function gotoLineInPane(paneId: PaneId, line: number, column = 1): boolean {
  const view = getPaneView(paneId);
  if (!view) return false;
  const doc = view.state.doc;
  const lineNo = Math.max(1, Math.min(doc.lines, Math.floor(line) || 1));
  const text = doc.line(lineNo);
  const col = Math.max(1, Math.min(text.length + 1, Math.floor(column) || 1));
  const pos = text.from + col - 1;
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: "center" }),
    userEvent: "select.goto",
  });
  view.focus();
  return true;
}

/** Pure line-trailing-whitespace trimming; mirrors what the editor transaction does. */
export function trimTrailingWhitespaceText(content: string): string {
  return content
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n");
}

/**
 * Trim trailing spaces/tabs on every line of a tab's EditorState via a single
 * transaction (keeps undo history). Returns the new document text, or null when
 * the tab has no state yet.
 */
export function trimTrailingWhitespaceInState(tabId: string): string | null {
  const state = editorStates.get(tabId);
  if (!state) return null;
  const changes: { from: number; to: number }[] = [];
  const doc = state.doc;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    let end = text.length;
    while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
    if (end < text.length) changes.push({ from: line.from + end, to: line.to });
  }
  if (changes.length === 0) return doc.toString();
  const next = state.update({ changes, userEvent: "trim" }).state;
  editorStates.set(tabId, next);
  for (const view of paneViews.values()) {
    if (getViewTab(view) === tabId) view.setState(next);
  }
  notifyTabChange(tabId);
  return next.doc.toString();
}

/** Visit every mounted pane view together with the tab id it currently shows. */
export function forEachPaneView(fn: (view: EditorView, tabId: string | null) => void): void {
  for (const view of paneViews.values()) fn(view, getViewTab(view));
}
