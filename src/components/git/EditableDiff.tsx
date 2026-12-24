import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  type LanguageSupport,
} from "@codemirror/language";
import { EditorState, StateField, type Extension, type Range } from "@codemirror/state";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view";

import type { ParsedPatch } from "../../lib/diff";
import { loadLanguageFor } from "../../lib/languages";

export interface DiffLineSets {
  oldDel: Set<number>;
  newAdd: Set<number>;
}

/** Collect old-side deleted line numbers and new-side added line numbers. */
export function diffLineSets(parsed: ParsedPatch): DiffLineSets {
  const oldDel = new Set<number>();
  const newAdd = new Set<number>();
  for (const hunk of parsed.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "del" && line.oldNo !== null) oldDel.add(line.oldNo);
      if (line.kind === "add" && line.newNo !== null) newAdd.add(line.newNo);
    }
  }
  return { oldDel, newAdd };
}

function buildDecorations(
  doc: EditorState["doc"],
  lines: Set<number> | undefined,
  cls: string | undefined,
): DecorationSet {
  if (!lines || !cls || lines.size === 0) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    if (n >= 1 && n <= doc.lines) {
      ranges.push(Decoration.line({ class: cls }).range(doc.line(n).from));
    }
  }
  return Decoration.set(ranges);
}

function lineDecorationField(initial: DecorationSet): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create: () => initial,
    update(value, tr) {
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

function diffEditorTheme(dark: boolean): Extension {
  const colors = dark
    ? {
        ink: "#e4e4e8",
        gutter: "#5f5f6b",
        border: "#2e2e36",
        activeLine: "rgba(255,255,255,0.035)",
        activeGutter: "rgba(255,255,255,0.06)",
        selection: "rgba(76,104,158,0.55)",
        cursor: "#f0b429",
      }
    : {
        ink: "#1f2430",
        gutter: "#8a94a6",
        border: "#e1e1e6",
        activeLine: "rgba(0,0,0,0.03)",
        activeGutter: "rgba(0,0,0,0.05)",
        selection: "rgba(105,150,240,0.35)",
        cursor: "#b7791f",
      };
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        width: "100%",
        backgroundColor: "transparent",
        color: colors.ink,
      },
      ".cm-scroller": {
        fontFamily: "var(--editor-font, ui-monospace, SFMono-Regular, Consolas, monospace)",
        fontSize: "12px",
        lineHeight: "20px",
        overflow: "auto",
      },
      ".cm-content": {
        padding: "4px 0",
      },
      ".cm-line": {
        padding: "0 8px",
      },
      ".cm-gutters": {
        backgroundColor: "transparent",
        color: colors.gutter,
        borderRight: `1px solid ${colors.border}`,
      },
      ".cm-activeLineGutter": {
        backgroundColor: colors.activeGutter,
        color: colors.ink,
      },
      ".cm-activeLine": {
        backgroundColor: colors.activeLine,
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: colors.selection,
      },
      ".cm-cursor": {
        borderLeftColor: colors.cursor,
      },
    },
    { dark },
  );
}

interface DiffCodeMirrorProps {
  initialValue: string;
  path: string;
  dark: boolean;
  readOnly?: boolean;
  lineClass?: string;
  lines?: Set<number>;
  onChange?: (text: string) => void;
  testId?: string;
  ariaLabel?: string;
}

/**
 * Full-file CodeMirror pane used by the editable worktree diff. The right side
 * is editable and reports changes through `onChange`; the left side is read-only.
 */
export function DiffCodeMirror({
  initialValue,
  path,
  dark,
  readOnly = false,
  lineClass,
  lines,
  onChange,
  testId,
  ariaLabel,
}: DiffCodeMirrorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(initialValue);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let disposed = false;
    let view: EditorView | null = null;
    const host = hostRef.current;
    if (!host) return;
    (async () => {
      let langExt: Extension = [];
      let support: LanguageSupport | null = null;
      try {
        support = await loadLanguageFor(path);
        if (support) langExt = support.extension;
      } catch {
        langExt = [];
      }
      if (disposed || !hostRef.current) return;
      const doc = currentRef.current.replace(/\r\n/g, "\n");
      const base = EditorState.create({ doc });
      const decoSet = buildDecorations(base.doc, lines, lineClass);
      const state = EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel ?? (readOnly ? "旧文件内容" : "新文件内容"),
            spellcheck: "false",
          }),
          syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle, {
            fallback: true,
          }),
          diffEditorTheme(dark),
          langExt,
          lineDecorationField(decoSet),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.doc.toString();
              currentRef.current = text;
              onChangeRef.current?.(text);
            }
          }),
        ],
      });
      view = new EditorView({ state, parent: hostRef.current });
    })();
    return () => {
      disposed = true;
      view?.destroy();
    };
    // Parent remounts this component when the diff reloads or the theme changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, dark, readOnly, lineClass]);

  return <div ref={hostRef} data-testid={testId} className="h-full min-h-0 w-full overflow-hidden" />;
}
