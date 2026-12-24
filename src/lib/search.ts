/**
 * In-file search & replace built directly on CodeMirror state:
 * - a StateField holds the current query (applied via effect)
 * - a ViewPlugin highlights matches only in the visible ranges (cheap for 1 MB+ files)
 * - commands scan the document on demand for navigation, replace and counts
 */

import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

export interface SearchQueryState {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export const EMPTY_SEARCH: SearchQueryState = {
  query: "",
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

export const setSearchQuery = StateEffect.define<SearchQueryState>();

export const searchField = StateField.define<SearchQueryState>({
  create: () => EMPTY_SEARCH,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSearchQuery)) return e.value;
    return value;
  },
});

export interface SearchMatch {
  from: number;
  to: number;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function regexSource(q: SearchQueryState): string | null {
  if (!q.query) return null;
  let source = q.regex ? q.query : escapeRegExp(q.query);
  if (q.wholeWord) source = `\\b(?:${source})\\b`;
  return source;
}

/** Returns the compiled global regex, or null when the query is empty or invalid. */
export function buildSearchRegex(q: SearchQueryState): RegExp | null {
  const source = regexSource(q);
  if (source === null) return null;
  try {
    return new RegExp(source, q.caseSensitive ? "g" : "gi");
  } catch {
    return null;
  }
}

export function isValidQuery(q: SearchQueryState): boolean {
  if (!q.query) return true;
  return buildSearchRegex(q) !== null;
}

export interface MatchScan {
  matches: SearchMatch[];
  /** True when more matches existed than the scan limit. */
  truncated: boolean;
  /** True when the regex could not be compiled. */
  invalid: boolean;
}

const MAX_MATCHES = 20000;

export function findMatches(state: EditorState, q: SearchQueryState, limit = MAX_MATCHES): MatchScan {
  if (!q.query) return { matches: [], truncated: false, invalid: false };
  const re = buildSearchRegex(q);
  if (!re) return { matches: [], truncated: false, invalid: true };
  const matches: SearchMatch[] = [];
  const doc = state.doc;
  let truncated = false;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        // Zero-length matches are skipped; advance to avoid an infinite loop.
        if (re.lastIndex >= text.length) break;
        re.lastIndex += 1;
        continue;
      }
      matches.push({ from: line.from + m.index, to: line.from + m.index + m[0].length });
      if (matches.length >= limit) {
        truncated = true;
        return { matches, truncated, invalid: false };
      }
      if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
    }
  }
  return { matches, truncated, invalid: false };
}

export interface MatchSummary {
  total: number;
  /** 1-based index of the match covered by the main selection, 0 if none. */
  index: number;
  invalid: boolean;
  truncated: boolean;
}

export function summarizeMatches(state: EditorState, q: SearchQueryState): MatchSummary {
  const scan = findMatches(state, q);
  if (scan.matches.length === 0) {
    return { total: 0, index: 0, invalid: scan.invalid, truncated: false };
  }
  const sel = state.selection.main;
  const idx = scan.matches.findIndex((m) => m.from === sel.from && m.to === sel.to);
  return {
    total: scan.matches.length,
    index: idx >= 0 ? idx + 1 : 0,
    invalid: false,
    truncated: scan.truncated,
  };
}

function visibleMatchDecorations(view: EditorView): DecorationSet {
  const q = view.state.field(searchField);
  const re = buildSearchRegex(q);
  if (!re) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const seen = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    let line = doc.lineAt(from);
    const last = doc.lineAt(to).number;
    for (;;) {
      if (!seen.has(line.number)) {
        seen.add(line.number);
        const text = line.text;
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        let count = 0;
        while ((m = re.exec(text)) !== null && count < 500) {
          if (m[0].length === 0) {
            if (re.lastIndex >= text.length) break;
            re.lastIndex += 1;
            continue;
          }
          ranges.push(
            Decoration.mark({ class: "cm-searchMatch" }).range(
              line.from + m.index,
              line.from + m.index + m[0].length,
            ),
          );
          count += 1;
          if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
        }
      }
      if (line.number >= last) break;
      line = doc.line(line.number + 1);
    }
  }
  return Decoration.set(ranges, true);
}

export const searchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = visibleMatchDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.field(searchField) !== update.state.field(searchField)
      ) {
        this.decorations = visibleMatchDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** Apply the search query to a state, returning the updated state. */
export function withSearchQuery(state: EditorState, q: SearchQueryState): EditorState {
  return state.update({ effects: setSearchQuery.of(q) }).state;
}

function revealMatch(view: EditorView, match: SearchMatch): void {
  view.dispatch({
    selection: { anchor: match.from, head: match.to },
    effects: EditorView.scrollIntoView(match.from, { y: "center" }),
    userEvent: "select.search",
  });
}

/** Find the next (or previous) match relative to the main selection, wrapping around. */
export function findNext(view: EditorView, q: SearchQueryState, reverse: boolean): MatchSummary {
  const scan = findMatches(view.state, q);
  const total = scan.matches.length;
  if (total === 0) {
    return { total: 0, index: 0, invalid: scan.invalid, truncated: false };
  }
  const sel = view.state.selection.main;
  let target: number;
  const exact = scan.matches.findIndex((m) => m.from === sel.from && m.to === sel.to);
  if (exact >= 0) {
    target = reverse ? exact - 1 : exact + 1;
    if (target < 0) target = total - 1;
    if (target >= total) target = 0;
  } else if (reverse) {
    target = -1;
    for (let i = total - 1; i >= 0; i--) {
      if (scan.matches[i].to <= sel.from || scan.matches[i].from < sel.from) {
        target = i;
        break;
      }
    }
    if (target < 0) target = total - 1;
  } else {
    target = scan.matches.findIndex((m) => m.from >= sel.to || m.from > sel.from);
    if (target < 0) target = 0;
  }
  revealMatch(view, scan.matches[target]);
  return { total, index: target + 1, invalid: false, truncated: scan.truncated };
}

function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[\w$]/.test(ch);
}

/** Expand `$1` / `$&` style replacement patterns against a single matched text. */
function expandReplacement(matched: string, replacement: string, q: SearchQueryState): string {
  if (!q.regex) return replacement;
  const source = regexSource(q);
  if (source === null) return replacement;
  try {
    const single = new RegExp(source, q.caseSensitive ? "" : "i");
    return matched.replace(single, replacement);
  } catch {
    return replacement;
  }
}

/** Replace the current match (or the next one if the selection is not a match). */
export function replaceCurrent(view: EditorView, q: SearchQueryState, replacement: string): MatchSummary & { replaced: number } {
  const scan = findMatches(view.state, q);
  const total = scan.matches.length;
  if (total === 0) {
    return { replaced: 0, total: 0, index: 0, invalid: scan.invalid, truncated: false };
  }
  const sel = view.state.selection.main;
  let targetIndex = scan.matches.findIndex((m) => m.from === sel.from && m.to === sel.to);
  if (targetIndex < 0) {
    targetIndex = scan.matches.findIndex((m) => m.from >= sel.to || m.from > sel.from);
    if (targetIndex < 0) targetIndex = 0;
  }
  const match = scan.matches[targetIndex];
  const matched = view.state.doc.sliceString(match.from, match.to);
  const insert = expandReplacement(matched, replacement, q);
  const after = match.from + insert.length;
  view.dispatch({
    changes: { from: match.from, to: match.to, insert },
    selection: { anchor: after },
    userEvent: "input.replace",
  });
  // Select the next match after the replaced range, if any.
  const nextScan = findMatches(view.state, q);
  if (nextScan.matches.length > 0) {
    let nextIdx = nextScan.matches.findIndex((m) => m.from >= after);
    if (nextIdx < 0) nextIdx = 0;
    revealMatch(view, nextScan.matches[nextIdx]);
    return {
      replaced: 1,
      total: nextScan.matches.length,
      index: nextIdx + 1,
      invalid: false,
      truncated: nextScan.truncated,
    };
  }
  return { replaced: 1, total: 0, index: 0, invalid: false, truncated: false };
}

/** Replace every match in one transaction. */
export function replaceAllMatches(
  view: EditorView,
  q: SearchQueryState,
  replacement: string,
): { replaced: number; total: number; index: number; invalid: boolean; truncated: boolean } {
  const scan = findMatches(view.state, q);
  if (scan.matches.length === 0) {
    return { replaced: 0, total: 0, index: 0, invalid: scan.invalid, truncated: false };
  }
  const changes = scan.matches.map((m) => {
    const matched = view.state.doc.sliceString(m.from, m.to);
    return { from: m.from, to: m.to, insert: expandReplacement(matched, replacement, q) };
  });
  view.dispatch({ changes, userEvent: "input.replace.all" });
  return { replaced: changes.length, total: 0, index: 0, invalid: false, truncated: false };
}

export { isWordChar };
