import { useEffect, useRef } from "react";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  defaultHighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  MySQL,
  PostgreSQL,
  SQLite,
  sql,
  type SQLDialect,
} from "@codemirror/lang-sql";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";

import type { DbKind } from "../../lib/db";
import { useResolvedDark } from "../../lib/theme";
import { useWorkspace } from "../../stores/workspace";

export interface SqlSelectionInfo {
  from: number;
  to: number;
  head: number;
  empty: boolean;
}

function dialectFor(kind: DbKind | null | undefined): SQLDialect | undefined {
  switch (kind) {
    case "mysql":
      return MySQL;
    case "postgres":
      return PostgreSQL;
    case "sqlite":
      return SQLite;
    default:
      return undefined;
  }
}

const sqlTheme = EditorView.theme({
  "&": {
    height: "100%",
    width: "100%",
    backgroundColor: "transparent",
    color: "var(--color-ink)",
    fontSize: "12.5px",
  },
  ".cm-scroller": {
    fontFamily: "var(--editor-font)",
    lineHeight: "1.65",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--color-muted)",
    borderRight: "1px solid var(--color-line)",
    opacity: "0.8",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--color-ink) 6%, transparent)",
    color: "var(--color-ink)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--color-ink) 4%, transparent)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { caretColor: "var(--color-accent)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 28%, transparent)",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-accent)" },
});

export function SqlEditor({
  value,
  kind,
  readOnly,
  onChange,
  onSelectionChange,
  onRun,
  onRunAll,
}: {
  value: string;
  kind: DbKind | null | undefined;
  readOnly?: boolean;
  onChange: (next: string) => void;
  onSelectionChange?: (sel: SqlSelectionInfo) => void;
  onRun: () => void;
  onRunAll: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const dark = useResolvedDark(useWorkspace((s) => s.settings.theme));
  const onChangeRef = useRef(onChange);
  const onSelectionRef = useRef(onSelectionChange);
  const onRunRef = useRef(onRun);
  const onRunAllRef = useRef(onRunAll);
  onChangeRef.current = onChange;
  onSelectionRef.current = onSelectionChange;
  onRunRef.current = onRun;
  onRunAllRef.current = onRunAll;

  const darkSlot = useRef(new Compartment()).current;
  const dialectSlot = useRef(new Compartment()).current;
  const readOnlySlot = useRef(new Compartment()).current;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const emitSelection = (state: EditorState) => {
      const main = state.selection.main;
      onSelectionRef.current?.({
        from: main.from,
        to: main.to,
        head: main.head,
        empty: main.empty,
      });
    };
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        drawSelection(),
        highlightActiveLine(),
        history(),
        indentOnInput(),
        indentUnit.of("  "),
        sqlTheme,
        Prec.highest(
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                onRunRef.current();
                return true;
              },
            },
            {
              key: "Mod-Shift-Enter",
              run: () => {
                onRunAllRef.current();
                return true;
              },
            },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        darkSlot.of(
          dark
            ? syntaxHighlighting(oneDarkHighlightStyle, { fallback: true })
            : syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        ),
        dialectSlot.of(sql({ dialect: dialectFor(kind) })),
        readOnlySlot.of(
          readOnly ? [EditorView.editable.of(false), EditorState.readOnly.of(true)] : [],
        ),
        EditorView.updateListener.of((update: ViewUpdate) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          if (update.docChanged || update.selectionSet) emitSelection(update.state);
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    emitSelection(state);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate only when the tab identity changes; other props flow through compartments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (value !== view.state.doc.toString()) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: darkSlot.reconfigure(
        dark
          ? syntaxHighlighting(oneDarkHighlightStyle, { fallback: true })
          : syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      ),
    });
  }, [dark, darkSlot]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: dialectSlot.reconfigure(sql({ dialect: dialectFor(kind) })),
    });
  }, [kind, dialectSlot]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: readOnlySlot.reconfigure(
        readOnly ? [EditorView.editable.of(false), EditorState.readOnly.of(true)] : [],
      ),
    });
  }, [readOnly, readOnlySlot]);

  return <div ref={hostRef} className="h-full min-h-0 w-full overflow-hidden" data-testid="db-sql-editor" />;
}
