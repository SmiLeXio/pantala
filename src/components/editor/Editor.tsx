import { useEffect, useRef } from "react";
import { EditorState, Compartment, type Extension } from "@codemirror/state";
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
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";

import { cursors } from "../../lib/cursors";
import { loadLanguageFor } from "../../lib/languages";
import { useWorkspace } from "../../stores/workspace";

/** Tab id -> latest EditorState. Kept across tab switches and component unmounts. */
const editorStates = new Map<string, EditorState>();
/** Tab ids for which a language load has already been kicked off. */
const languageRequested = new Set<string>();
/** Shared compartment so language support can be swapped in after creation. */
const languageSlot = new Compartment();

/** Id of the tab currently shown by the mounted view; read by the update listener. */
let currentTabId: string | null = null;

const pantalaTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      width: "100%",
      backgroundColor: "#0f1115",
      color: "#d7dae0",
    },
    ".cm-scroller": {
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace',
      fontSize: "13.5px",
      lineHeight: "1.65",
    },
    ".cm-gutters": {
      backgroundColor: "#0f1115",
      color: "#5b6472",
      borderRight: "1px solid #1c212b",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#171c25",
      color: "#9aa3b2",
    },
    ".cm-activeLine": {
      backgroundColor: "#161a22",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
      backgroundColor: "#2c3a52",
    },
    ".cm-cursor": {
      borderLeftColor: "#f0b429",
    },
  },
  { dark: true },
);

function handleUpdate(update: ViewUpdate) {
  if (!currentTabId) return;
  if (!update.docChanged && !update.selectionSet) return;

  const tabId = currentTabId;
  const state = update.state;
  editorStates.set(tabId, state);

  const sel = state.selection.main;
  cursors.set(tabId, { anchor: sel.anchor, head: sel.head });
  const line = state.doc.lineAt(sel.head);
  const store = useWorkspace.getState();
  store.setCursorPos(line.number, sel.head - line.from + 1);
  if (update.docChanged) {
    store.updateContent(tabId, state.doc.toString());
  }
  store.persistSoon();
}

function baseExtensions(): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    indentUnit.of("  "),
    EditorState.tabSize.of(2),
    bracketMatching(),
    highlightActiveLine(),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    oneDark,
    pantalaTheme,
    languageSlot.of([]),
  ];
}

function clampSelection(anchor: number, head: number, docLength: number) {
  return {
    anchor: Math.max(0, Math.min(anchor, docLength)),
    head: Math.max(0, Math.min(head, docLength)),
  };
}

function placeholderState(): EditorState {
  return EditorState.create({
    doc: "",
    extensions: [EditorView.editable.of(false), pantalaTheme],
  });
}

export function Editor() {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const tabIdsKey = useWorkspace((s) => s.tabs.map((t) => t.id).join("\n"));
  const reloadToken = useWorkspace((s) => s.reloadToken);

  // Create the single EditorView once.
  useEffect(() => {
    const view = new EditorView({
      state: placeholderState(),
      parent: containerRef.current!,
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
      currentTabId = null;
    };
  }, []);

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
  }, [tabIdsKey]);

  // Swap the view to the active tab's state (creating it on first open).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (!activeTabId) {
      currentTabId = null;
      view.setState(placeholderState());
      return;
    }
    const tab = useWorkspace.getState().tabs.find((t) => t.id === activeTabId);
    if (!tab) return;

    currentTabId = activeTabId;
    let state = editorStates.get(activeTabId);
    // The buffer can change underneath us when a clean tab is reloaded from disk.
    if (state && !tab.dirty && state.doc.toString() !== tab.content) {
      const sel = state.selection.main;
      state = EditorState.create({
        doc: tab.content,
        selection: clampSelection(sel.anchor, sel.head, tab.content.length),
        extensions: [
          baseExtensions(),
          EditorView.updateListener.of(handleUpdate),
        ],
      });
      editorStates.set(activeTabId, state);
    }
    if (!state) {
      const saved = cursors.get(activeTabId);
      state = EditorState.create({
        doc: tab.content,
        selection: saved
          ? clampSelection(saved.anchor, saved.head, tab.content.length)
          : undefined,
        extensions: [
          baseExtensions(),
          EditorView.updateListener.of(handleUpdate),
        ],
      });
      editorStates.set(activeTabId, state);
    }
    view.setState(state);

    const sel = state.selection.main;
    const line = state.doc.lineAt(sel.head);
    useWorkspace.getState().setCursorPos(line.number, sel.head - line.from + 1);

    if (!languageRequested.has(activeTabId)) {
      languageRequested.add(activeTabId);
      const id = activeTabId;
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
          if (currentTabId === id && viewRef.current) {
            viewRef.current.setState(next);
          }
        })
        .catch(() => {
          // Unknown/unsupported language: stay on plain text.
        });
    }

    view.focus();
  }, [activeTabId, reloadToken]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden" />;
}
