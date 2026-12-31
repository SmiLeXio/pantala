import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import {
  addCursorAbove,
  addCursorBelow,
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { EyeIcon, SourceCodeIcon, SquareSplitHorizontalIcon } from "@hugeicons/core-free-icons";

import { SegmentedIconControl } from "../SegmentedIconControl";
import { editorKeymapBindings } from "../../lib/keybindings";
import {
  filterSlashCommands,
  handleMarkdownSourceKeyDown,
  type SlashCommand,
} from "../../lib/markdownCommands";
import { imageFilesFromDataTransfer, savePastedImageFile } from "../../lib/markdownFiles";
import { formatError } from "../../lib/tauri";
import { notify } from "../../lib/notify";
import { columnSelection } from "../../lib/columnSelection";
import { cursors } from "../../lib/cursors";
import {
  bindPaneView,
  editorStates,
  forEachPaneView,
  getPaneView,
  getViewTab,
  notifyTabChange,
  scrollTops,
  setViewTab,
  unbindPaneView,
  type PaneId,
} from "../../lib/editorStates";
import { indentGuides } from "../../lib/indentGuides";
import { loadLanguageFor, isMarkdownPath } from "../../lib/languages";
import {
  EMPTY_SEARCH,
  searchField,
  searchHighlighter,
  setSearchQuery,
  type SearchQueryState,
} from "../../lib/search";
import type { EditorSettings } from "../../lib/settings";
import { useResolvedDark } from "../../lib/theme";
import { isPackageJsonPath, packageScriptRunner } from "../../lib/scriptLens";
import { useWorkspace, type MarkdownViewMode } from "../../stores/workspace";
import { FindBar } from "./FindBar";
import { MarkdownPreview } from "./MarkdownPreview";

/** Tab ids for which a language load has already been kicked off. */
const languageRequested = new Set<string>();

/** Compartments so language, theme and view options can be swapped without recreating state. */
const languageSlot = new Compartment();
const themeSlot = new Compartment();
const tabSlot = new Compartment();
const wrapSlot = new Compartment();
const gutterSlot = new Compartment();
const editorKeymapSlot = new Compartment();

const pantalaDark = EditorView.theme(
  {
    "&": {
      height: "100%",
      width: "100%",
      backgroundColor: "#1a1a1e",
      color: "#e4e4e8",
    },
    ".cm-scroller": {
      fontFamily: "var(--editor-font)",
      fontSize: "var(--editor-font-size)",
      lineHeight: "1.65",
    },
    ".cm-gutters": {
      backgroundColor: "#1a1a1e",
      color: "#666672",
      borderRight: "1px solid #2f2f37",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#24242a",
      color: "#a6a6b2",
    },
    /* Kept translucent so the selection layer behind the content stays visible on the cursor line. */
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.035)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection": {
      backgroundColor: "#3a4660",
    },
    ".cm-cursor": {
      borderLeftColor: "#f0b429",
    },
  },
  { dark: true },
);

const pantalaLight = EditorView.theme(
  {
    "&": {
      height: "100%",
      width: "100%",
      backgroundColor: "#ffffff",
      color: "#1f2430",
    },
    ".cm-scroller": {
      fontFamily: "var(--editor-font)",
      fontSize: "var(--editor-font-size)",
      lineHeight: "1.65",
    },
    ".cm-gutters": {
      backgroundColor: "#f4f4f6",
      color: "#8a94a6",
      borderRight: "1px solid #e0e0e6",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#e9e9ee",
      color: "#4b5565",
    },
    /* Kept translucent so the selection layer behind the content stays visible on the cursor line. */
    ".cm-activeLine": {
      backgroundColor: "rgba(0, 0, 0, 0.028)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection": {
      backgroundColor: "#cfe0fb",
    },
    ".cm-cursor": {
      borderLeftColor: "#b7791f",
    },
  },
  { dark: false },
);

function themeExtensions(dark: boolean): Extension {
  return dark
    ? [pantalaDark, syntaxHighlighting(oneDarkHighlightStyle, { fallback: true })]
    : [pantalaLight, syntaxHighlighting(defaultHighlightStyle, { fallback: true })];
}

function tabExtensions(tabSize: number): Extension {
  const size = Math.max(1, Math.round(tabSize) || 2);
  return [EditorState.tabSize.of(size), indentUnit.of(" ".repeat(size))];
}

function editorRegistryKeymap(settings: EditorSettings): Extension {
  const bindings = editorKeymapBindings(settings.keybindings);
  const runners: Record<string, (view: EditorView) => boolean> = {
    "editor.selectNextOccurrence": selectNextOccurrence,
    "editor.addCursorAbove": addCursorAbove,
    "editor.addCursorBelow": addCursorBelow,
  };
  return keymap.of(
    bindings
      .filter((binding) => binding.commandId in runners)
      .map((binding) => ({
        key: binding.key,
        run: runners[binding.commandId],
        preventDefault: true,
      })),
  );
}

function configExtensions(settings: EditorSettings, dark: boolean): Extension[] {
  return [
    themeSlot.of(themeExtensions(dark)),
    tabSlot.of(tabExtensions(settings.tabSize)),
    wrapSlot.of(settings.wordWrap ? EditorView.lineWrapping : []),
    gutterSlot.of(settings.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
    editorKeymapSlot.of(editorRegistryKeymap(settings)),
  ];
}

/** Ctrl+D: select the word under the caret, then add the next occurrence each press. */
function selectNextOccurrence(view: EditorView): boolean {
  const state = view.state;
  const ranges = [...state.selection.ranges];
  const main = state.selection.main;
  if (main.empty) {
    const line = state.doc.lineAt(main.head);
    const text = line.text;
    const rel = main.head - line.from;
    const isWord = (ch: string | undefined) => !!ch && /[\w$]/.test(ch);
    if (!isWord(text[rel]) && !isWord(text[rel - 1])) return false;
    let start = rel;
    let end = rel;
    while (start > 0 && isWord(text[start - 1])) start -= 1;
    while (end < text.length && isWord(text[end])) end += 1;
    if (end === start) return false;
    const range = EditorSelection.range(line.from + start, line.from + end);
    view.dispatch({
      selection: EditorSelection.create([range], 0),
      userEvent: "select.next",
    });
    return true;
  }
  const needle = state.doc.sliceString(main.from, main.to);
  if (!needle) return false;
  const text = state.doc.toString();
  const sorted = ranges.sort((a, b) => a.from - b.from);
  const isSelected = (from: number, to: number) =>
    sorted.some((r) => r.from === from && r.to === to);
  let candidate: { from: number; to: number } | null = null;
  let wrapped = false;
  let idx = text.indexOf(needle, sorted[sorted.length - 1].to);
  while (idx >= 0) {
    if (!isSelected(idx, idx + needle.length)) {
      candidate = { from: idx, to: idx + needle.length };
      break;
    }
    idx = text.indexOf(needle, idx + 1);
  }
  if (!candidate && !wrapped) {
    wrapped = true;
    idx = text.indexOf(needle, 0);
    while (idx >= 0 && !candidate) {
      if (!isSelected(idx, idx + needle.length)) {
        candidate = { from: idx, to: idx + needle.length };
      } else {
        idx = text.indexOf(needle, idx + 1);
      }
    }
  }
  if (!candidate) return true;
  const range = EditorSelection.range(candidate.from, candidate.to);
  const all = [...sorted, range].sort((a, b) => a.from - b.from);
  const mainIndex = all.findIndex(
    (r) => r.from === range.from && r.to === range.to && r.anchor === range.anchor,
  );
  view.dispatch({
    selection: EditorSelection.create(all, mainIndex < 0 ? all.length - 1 : mainIndex),
    effects: EditorView.scrollIntoView(candidate.from, { y: "center" }),
    userEvent: "select.next",
  });
  return true;
}

// Copying the entire buffer into the Zustand store on every keystroke is
// noticeable for megabyte files. Flag dirty immediately and sync the text
// after a short pause; saveTab always reads the live editor state.
const LARGE_DOC_THRESHOLD = 256 * 1024;
const largeSyncTimers = new Map<string, number>();

function scheduleLargeContentSync(tabId: string) {
  const prev = largeSyncTimers.get(tabId);
  if (prev !== undefined) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    largeSyncTimers.delete(tabId);
    const state = editorStates.get(tabId);
    if (state) useWorkspace.getState().updateContent(tabId, state.doc.toString());
  }, 350);
  largeSyncTimers.set(tabId, timer);
}

function handleUpdate(update: ViewUpdate) {
  const view = update.view;
  const tabId = getViewTab(view);
  if (!tabId) return;
  const state = update.state;
  editorStates.set(tabId, state);
  if (!update.docChanged && !update.selectionSet) return;

  const sel = state.selection.main;
  cursors.set(tabId, { anchor: sel.anchor, head: sel.head });
  const store = useWorkspace.getState();
  if (store.activeTabId === tabId) {
    const line = state.doc.lineAt(sel.head);
    store.setCursorPos(line.number, sel.head - line.from + 1);
  }
  if (update.docChanged) {
    if (state.doc.length > LARGE_DOC_THRESHOLD) {
      store.markDirty(tabId);
      scheduleLargeContentSync(tabId);
    } else {
      store.updateContent(tabId, state.doc.toString());
    }
  }
  notifyTabChange(tabId);
}

function markdownExtensions(path: string): Extension[] {
  return [
    Prec.highest(
      EditorView.domEventHandlers({
        keydown: (event, view) => handleMarkdownSourceKeyDown(event, view),
        paste: (event, view) => {
          const files = imageFilesFromDataTransfer(event.clipboardData);
          if (files.length === 0) return false;
          event.preventDefault();
          const template = useWorkspace.getState().settings.markdownImageDirTemplate;
          void (async () => {
            for (const file of files) {
              try {
                const { relPath } = await savePastedImageFile(file, path, template);
                const sel = view.state.selection.main;
                const insert = `![${file.name || "image"}](${relPath})`;
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert },
                  selection: { anchor: sel.from + insert.length },
                  userEvent: "input",
                });
              } catch (err) {
                notify.error("粘贴图片失败", { description: formatError(err) });
              }
            }
            view.focus();
          })();
          return true;
        },
      }),
    ),
  ];
}

const MARKDOWN_MODE_ITEMS = [
  {
    id: "source",
    label: "代码",
    title: "代码模式：仅显示源码（Shift+Alt+1）",
    icon: SourceCodeIcon,
    testId: "markdown-mode-source",
  },
  {
    id: "split",
    label: "分栏",
    title: "分栏模式：源码与预览并排（Shift+Alt+2）",
    icon: SquareSplitHorizontalIcon,
    testId: "markdown-mode-split",
  },
  {
    id: "read",
    label: "聚焦",
    title: "聚焦模式：可编辑实时预览（Shift+Alt+3）",
    icon: EyeIcon,
    testId: "markdown-mode-read",
  },
] as const;

function baseExtensions(settings: EditorSettings, dark: boolean, path?: string): Extension[] {
  return [
    EditorState.allowMultipleSelections.of(true),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    EditorView.updateListener.of(handleUpdate),
    searchField,
    searchHighlighter,
    indentGuides,
    columnSelection,
    // Registry keymap (configExtensions) is registered before built-in keymaps
    // so user-recorded editor shortcuts take precedence.
    ...configExtensions(settings, dark),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      indentWithTab,
    ]),
    languageSlot.of([]),
    ...(path && isMarkdownPath(path) ? markdownExtensions(path) : []),
    ...(isPackageJsonPath(path) && path ? [packageScriptRunner(path)] : []),
  ];
}

let lastConfigKey = "";
function applyEditorSettings(settings: EditorSettings, dark: boolean): void {
  const key = `${dark}|${settings.tabSize}|${settings.wordWrap}|${settings.lineNumbers}|${JSON.stringify(settings.keybindings)}`;
  if (key === lastConfigKey) return;
  lastConfigKey = key;
  const effects = [
    themeSlot.reconfigure(themeExtensions(dark)),
    tabSlot.reconfigure(tabExtensions(settings.tabSize)),
    wrapSlot.reconfigure(settings.wordWrap ? EditorView.lineWrapping : []),
    gutterSlot.reconfigure(settings.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
    editorKeymapSlot.reconfigure(editorRegistryKeymap(settings)),
  ];
  for (const [id, state] of [...editorStates]) {
    try {
      const next = state.update({ effects }).state;
      editorStates.set(id, next);
    } catch {
      // A state that can no longer be updated is dropped; it will be rebuilt from the buffer.
    }
  }
  forEachPaneView((view, tabId) => {
    if (!tabId) return;
    const next = editorStates.get(tabId);
    if (next && view.state !== next) view.setState(next);
  });
}

function clampSelection(anchor: number, head: number, docLength: number) {
  return {
    anchor: Math.max(0, Math.min(anchor, docLength)),
    head: Math.max(0, Math.min(head, docLength)),
  };
}

function placeholderState(settings: EditorSettings, dark: boolean): EditorState {
  return EditorState.create({
    doc: "",
    extensions: [EditorView.editable.of(false), ...configExtensions(settings, dark)],
  });
}

interface FindState {
  open: boolean;
  replace: boolean;
  options: SearchQueryState;
  focusSeq: number;
}

const CLOSED_FIND: FindState = {
  open: false,
  replace: false,
  options: EMPTY_SEARCH,
  focusSeq: 0,
};

export function Editor({ paneId }: { paneId: PaneId }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const settings = useWorkspace((s) => s.settings);
  const paneTabId = useWorkspace((s) => s.paneActive[paneId]);
  const markdownPath = useWorkspace((s) => {
    const id = s.paneActive[paneId];
    const tab = id ? s.tabs.find((t) => t.id === id) : undefined;
    return tab && isMarkdownPath(tab.path) ? tab.path : null;
  });
  const markdownContent = useWorkspace((s) => {
    const id = s.paneActive[paneId];
    if (!id) return null;
    const tab = s.tabs.find((t) => t.id === id);
    return tab && isMarkdownPath(tab.path) ? tab.content : null;
  });
  const markdownMode = useWorkspace((s) => {
    const id = s.paneActive[paneId];
    return id ? (s.markdownModes[id] ?? "source") : "source";
  });
  const setMarkdownMode = useWorkspace((s) => s.setMarkdownMode);
  const updateContent = useWorkspace((s) => s.updateContent);
  const isMarkdown = markdownPath !== null;
  const activeMarkdownMode: MarkdownViewMode = isMarkdown ? markdownMode : "source";
  const tabIdsKey = useWorkspace((s) => s.tabs.map((t) => t.id).join("\n"));
  const reloadToken = useWorkspace((s) => s.reloadToken);
  const findRequest = useWorkspace((s) => s.findRequest);
  const dark = useResolvedDark(settings.theme);

  const [find, setFind] = useState<FindState>(CLOSED_FIND);
  const [smoothCursorDim, setSmoothCursorDim] = useState(false);
  const [slash, setSlash] = useState<{ query: string; index: number; x: number; y: number } | null>(null);
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const findRef = useRef(find);
  findRef.current = find;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const markdownReadRef = useRef(false);
  markdownReadRef.current = isMarkdown && activeMarkdownMode === "read";
  const seenFindSeq = useRef(0);

  // Create this pane's EditorView once.
  useEffect(() => {
    const view = new EditorView({
      state: placeholderState(settingsRef.current, darkRef.current),
      parent: containerRef.current!,
    });
    viewRef.current = view;
    setViewTab(view, null);
    bindPaneView(paneId, view);
    return () => {
      const tabId = getViewTab(view);
      if (tabId) scrollTops.set(tabId, view.scrollDOM.scrollTop);
      unbindPaneView(paneId, view);
      view.destroy();
      viewRef.current = null;
    };
  }, [paneId]);

  // Reconfigure all editor states when relevant settings or the resolved theme change.
  useEffect(() => {
    applyEditorSettings(settings, dark);
  }, [settings, dark]);

  // Markdown read view hides the CodeMirror host; blur it while hidden and
  // re-measure / refocus when returning to the source or split view.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (isMarkdown && activeMarkdownMode === "read") {
      view.contentDOM.blur();
      return;
    }
    const raf = requestAnimationFrame(() => {
      view.requestMeasure();
      const store = useWorkspace.getState();
      if (store.activePane === paneId) view.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isMarkdown, activeMarkdownMode, paneId]);

  // The `smooth` cursor style breathes via a CSS opacity transition on the
  // drawSelection cursor layer; toggle the phase class at a steady cadence.
  useEffect(() => {
    if (settings.cursorStyle !== "smooth") {
      setSmoothCursorDim(false);
      return;
    }
    setSmoothCursorDim(false);
    let dim = false;
    const timer = window.setInterval(() => {
      dim = !dim;
      setSmoothCursorDim(dim);
    }, 650);
    return () => window.clearInterval(timer);
  }, [settings.cursorStyle]);

  // Global Ctrl+F / Ctrl+H request routed to this pane.
  useEffect(() => {
    if (!findRequest || findRequest.pane !== paneId) return;
    if (findRequest.seq === seenFindSeq.current) return;
    seenFindSeq.current = findRequest.seq;
    // Prefill the query with the selected text when it is a single-line snippet.
    let prefill: string | null = null;
    const view = viewRef.current;
    if (view && view.state.field(searchField, false)) {
      const sel = view.state.selection.main;
      if (!sel.empty && sel.to - sel.from <= 200) {
        const text = view.state.sliceDoc(sel.from, sel.to);
        if (!text.includes("\n")) prefill = text;
      }
    }
    setFind((f) => ({
      ...f,
      open: true,
      replace: findRequest.replace,
      focusSeq: findRequest.seq,
      options: prefill !== null ? { ...f.options, query: prefill } : f.options,
    }));
  }, [findRequest, paneId]);

  // Keep the search query (and highlights) in sync with the find bar.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!view.state.field(searchField, false)) return;
    const tabId = getViewTab(view);
    if (!tabId) return;
    const q = find.open && find.options.query ? find.options : EMPTY_SEARCH;
    const cur = view.state.field(searchField);
    if (
      cur.query === q.query &&
      cur.caseSensitive === q.caseSensitive &&
      cur.wholeWord === q.wholeWord &&
      cur.regex === q.regex
    ) {
      return;
    }
    view.dispatch({ effects: setSearchQuery.of(q) });
  }, [find.open, find.options]);

  // Forget state for closed tabs.
  useEffect(() => {
    const openIds = new Set(tabIdsKey ? tabIdsKey.split("\n") : []);
    for (const id of [...editorStates.keys()]) {
      if (!openIds.has(id)) editorStates.delete(id);
    }
    for (const id of [...languageRequested]) {
      if (!openIds.has(id)) languageRequested.delete(id);
    }
    for (const id of [...cursors.keys()]) {
      if (!openIds.has(id)) cursors.delete(id);
    }
    for (const id of [...scrollTops.keys()]) {
      if (!openIds.has(id)) scrollTops.delete(id);
    }
  }, [tabIdsKey]);

  // Swap the view to this pane's active tab state (creating it on first open).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const previousTab = getViewTab(view);
    if (previousTab) scrollTops.set(previousTab, view.scrollDOM.scrollTop);

    if (!paneTabId) {
      setViewTab(view, null);
      view.setState(placeholderState(settingsRef.current, darkRef.current));
      return;
    }
    const store = useWorkspace.getState();
    const tab = store.tabs.find((t) => t.id === paneTabId);
    if (!tab) return;

    setViewTab(view, paneTabId);
    const currentFind = findRef.current;
    const searchEffect =
      currentFind.open && currentFind.options.query
        ? setSearchQuery.of(currentFind.options)
        : null;

    let state = editorStates.get(paneTabId);
    // The buffer can change underneath us when a clean tab is reloaded from disk.
    if (state && !tab.dirty && state.doc.toString() !== tab.content) {
      const sel = state.selection.main;
      state = EditorState.create({
        doc: tab.content,
        selection: clampSelection(sel.anchor, sel.head, tab.content.length),
        extensions: [baseExtensions(settingsRef.current, darkRef.current, tab.path)],
      });
      editorStates.set(paneTabId, state);
    }
    if (!state) {
      const saved = cursors.get(paneTabId);
      state = EditorState.create({
        doc: tab.content,
        selection: saved
          ? clampSelection(saved.anchor, saved.head, tab.content.length)
          : undefined,
        extensions: [baseExtensions(settingsRef.current, darkRef.current, tab.path)],
      });
      editorStates.set(paneTabId, state);
    }

    // Apply (or clear) the find highlight on the tab we are showing.
    const cur = state.field(searchField);
    if (searchEffect) {
      state = state.update({ effects: searchEffect }).state;
      editorStates.set(paneTabId, state);
    } else if (cur.query) {
      state = state.update({ effects: setSearchQuery.of(EMPTY_SEARCH) }).state;
      editorStates.set(paneTabId, state);
    }
    view.setState(state);

    // Restore the saved scroll offset (again on the next frame once heights are measured).
    const top = scrollTops.get(paneTabId) ?? 0;
    const restoreScroll = () => {
      const el = view.scrollDOM;
      el.scrollTop = Math.min(top, Math.max(0, el.scrollHeight - el.clientHeight));
    };
    restoreScroll();
    const raf = requestAnimationFrame(restoreScroll);

    const sel = state.selection.main;
    if (store.activeTabId === paneTabId) {
      const line = state.doc.lineAt(sel.head);
      store.setCursorPos(line.number, sel.head - line.from + 1);
    }

    if (!languageRequested.has(paneTabId)) {
      languageRequested.add(paneTabId);
      const id = paneTabId;
      const path = tab.path;
      loadLanguageFor(path)
        .then((language) => {
          if (!language) return;
          const latest = editorStates.get(id);
          if (!latest) return;
          const next = latest.update({
            effects: languageSlot.reconfigure(language),
          }).state;
          editorStates.set(id, next);
          forEachPaneView((live, tabId) => {
            if (tabId === id && live.state !== next) live.setState(next);
          });
        })
        .catch(() => {
          // Unknown/unsupported language: stay on plain text.
        });
    }

    if (store.activePane === paneId && !markdownReadRef.current) view.focus();
    return () => cancelAnimationFrame(raf);
  }, [paneTabId, reloadToken]);

  // Keep the hidden CodeMirror buffer in sync with edits made in Markdown focus mode.
  useEffect(() => {
    if (!isMarkdown || activeMarkdownMode !== "read" || markdownContent === null) return;
    const view = viewRef.current;
    if (!view || !paneTabId || getViewTab(view) !== paneTabId) return;
    const current = view.state.doc.toString();
    if (current === markdownContent) return;
    view.dispatch({ changes: { from: 0, to: current.length, insert: markdownContent } });
  }, [isMarkdown, activeMarkdownMode, markdownContent, paneTabId]);

  // Slash command menu for Markdown source / split modes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !isMarkdown || activeMarkdownMode === "read") {
      setSlash(null);
      return;
    }
    const update = () => {
      const sel = view.state.selection.main;
      if (!sel.empty) {
        setSlash(null);
        return;
      }
      const line = view.state.doc.lineAt(sel.head);
      const before = view.state.sliceDoc(line.from, sel.head);
      const match = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(before);
      if (!match) {
        setSlash(null);
        return;
      }
      const coords = view.coordsAtPos(sel.head);
      const host = wrapperRef.current?.getBoundingClientRect();
      if (!coords || !host) return;
      const query = match[1];
      setSlash((prev) => ({
        query,
        index: prev && prev.query === query ? prev.index : 0,
        x: Math.max(8, coords.left - host.left),
        y: coords.bottom - host.top + 6,
      }));
    };
    view.contentDOM.addEventListener("keyup", update);
    view.contentDOM.addEventListener("mouseup", update);
    view.contentDOM.addEventListener("input", update);
    return () => {
      view.contentDOM.removeEventListener("keyup", update);
      view.contentDOM.removeEventListener("mouseup", update);
      view.contentDOM.removeEventListener("input", update);
      setSlash(null);
    };
  }, [isMarkdown, activeMarkdownMode, paneTabId]);

  const chooseSourceSlash = (item: SlashCommand) => {
    const view = viewRef.current;
    const current = slashRef.current;
    if (!view || !current) return;
    setSlash(null);
    const sel = view.state.selection.main;
    const start = Math.max(0, sel.from - (current.query.length + 1));
    const cursor = item.cursor ?? item.insert.length;
    view.dispatch({
      changes: { from: start, to: sel.to, insert: item.insert },
      selection: { anchor: start + cursor },
      userEvent: "input",
    });
    view.focus();
  };

  const closeFind = () => {
    setFind((f) => ({ ...f, open: false }));
    const view = viewRef.current;
    if (view) view.focus();
  };

  const wrapperStyle = {
    "--editor-font": settings.fontFamily,
    "--editor-font-size": `${settings.fontSize}px`,
    "--indent-guide": dark ? "#2b3242" : "#d5dbe6",
    "--search-match-bg": dark ? "rgba(240, 180, 41, 0.22)" : "rgba(240, 180, 41, 0.38)",
  } as CSSProperties;

  return (
    <div
      ref={wrapperRef}
      className={`pantala-editor relative h-full min-h-0 w-full flex-1 ${
        smoothCursorDim ? "pantala-cursor-smooth-dim" : ""
      }`}
      data-cursor-style={settings.cursorStyle}
      data-smooth-caret={settings.cursorSmoothCaretAnimation ? "true" : "false"}
      data-testid="editor-pane"
      style={wrapperStyle}
      onKeyDownCapture={(e) => {
        const current = slashRef.current;
        if (!current || !isMarkdown || !paneTabId) return;
        const items = filterSlashCommands(current.query);
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          setSlash({ ...current, index: (current.index + 1) % Math.max(1, items.length) });
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          setSlash({
            ...current,
            index: (current.index - 1 + Math.max(1, items.length)) % Math.max(1, items.length),
          });
        } else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          const item = items[current.index] ?? items[0];
          if (item) chooseSourceSlash(item);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setSlash(null);
        }
      }}
      onMouseDownCapture={() => {
        const store = useWorkspace.getState();
        if (store.activePane !== paneId) store.setActivePane(paneId);
      }}
    >
      <div
        className={`flex h-full min-h-0 w-full ${
          settings.markdownSplitPosition === "top" || settings.markdownSplitPosition === "bottom"
            ? "flex-col"
            : "flex-row"
        }`}
      >
        {isMarkdown &&
          activeMarkdownMode === "split" &&
          (settings.markdownSplitPosition === "left" || settings.markdownSplitPosition === "top") && (
            <div
              className={`h-full min-h-0 min-w-0 flex-1 ${
                settings.markdownSplitPosition === "left" ? "border-r" : "border-b"
              } border-line`}
              data-testid="markdown-split-view"
            >
              <MarkdownPreview
                content={markdownContent ?? ""}
                mode="split"
                settings={settings}
                tabId={paneTabId ?? undefined}
                tabPath={markdownPath ?? undefined}
              />
            </div>
          )}
        <div
          ref={containerRef}
          className={`min-h-0 overflow-hidden ${
            activeMarkdownMode === "read"
              ? "hidden"
              : activeMarkdownMode === "split"
                ? "h-full min-w-0 flex-1"
                : "h-full w-full"
          }`}
        />
        {isMarkdown && activeMarkdownMode === "read" && (
          <div
            className="h-full min-h-0 min-w-0 flex-1"
            data-testid="markdown-read-view"
          >
            <MarkdownPreview
              key={paneTabId ?? "focus"}
              content={markdownContent ?? ""}
              mode="read"
              settings={settings}
              tabId={paneTabId ?? undefined}
              tabPath={markdownPath ?? undefined}
              onChange={(next) => {
                if (paneTabId) updateContent(paneTabId, next);
              }}
            />
          </div>
        )}
        {isMarkdown &&
          activeMarkdownMode === "split" &&
          (settings.markdownSplitPosition === "right" || settings.markdownSplitPosition === "bottom") && (
            <div
              className={`h-full min-h-0 min-w-0 flex-1 ${
                settings.markdownSplitPosition === "right" ? "border-l" : "border-t"
              } border-line`}
              data-testid="markdown-split-view"
            >
              <MarkdownPreview
                content={markdownContent ?? ""}
                mode="split"
                settings={settings}
                tabId={paneTabId ?? undefined}
                tabPath={markdownPath ?? undefined}
              />
            </div>
          )}
      </div>
      {isMarkdown && paneTabId && (
        <SegmentedIconControl
          items={MARKDOWN_MODE_ITEMS.map((item) => ({ ...item }))}
          value={activeMarkdownMode}
          onChange={(id) => setMarkdownMode(paneTabId, id as MarkdownViewMode)}
          ariaLabel="Markdown 视图模式"
          testId="markdown-mode-bar"
          className="absolute top-2 right-3 z-20"
        />
      )}
      {slash && isMarkdown && paneTabId && filterSlashCommands(slash.query).length > 0 && (
        <div
          className="md-slash-menu"
          data-testid="markdown-slash-menu"
          style={{ left: slash.x, top: slash.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {filterSlashCommands(slash.query).map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`md-slash-item ${idx === slash.index ? "md-slash-item-active" : ""}`}
              onMouseEnter={() => setSlash({ ...slash, index: idx })}
              onClick={() => chooseSourceSlash(item)}
            >
              <span className="md-slash-label">{item.label}</span>
              <span className="md-slash-hint">{item.hint}</span>
            </button>
          ))}
        </div>
      )}
      {find.open && paneTabId && (
        <FindBar
          tabId={paneTabId}
          replace={find.replace}
          options={find.options}
          focusSeq={find.focusSeq}
          getView={() => getPaneView(paneId)}
          onChange={(options) => setFind((f) => ({ ...f, options }))}
          onToggleReplace={() => setFind((f) => ({ ...f, replace: !f.replace }))}
          onClose={closeFind}
        />
      )}
    </div>
  );
}
