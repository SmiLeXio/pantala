/** Lightweight indentation guides: marks leading-space columns on visible lines only. */

import type { Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

const guideMark = Decoration.mark({ class: "cm-indent-guide" });

function buildGuides(view: EditorView): DecorationSet {
  const tabSize = view.state.tabSize;
  if (tabSize <= 0) return Decoration.none;
  const doc = view.state.doc;
  const ranges: Range<Decoration>[] = [];
  const seen = new Set<number>();

  for (const { from, to } of view.visibleRanges) {
    let line = doc.lineAt(from);
    const last = doc.lineAt(to).number;
    for (;;) {
      if (!seen.has(line.number)) {
        seen.add(line.number);
        const text = line.text;
        // Total visual width of the leading whitespace.
        let indentCols = 0;
        let lead = 0;
        while (lead < text.length && (text[lead] === " " || text[lead] === "\t")) {
          if (text[lead] === "\t") indentCols += tabSize - (indentCols % tabSize);
          else indentCols += 1;
          lead += 1;
        }
        if (indentCols >= tabSize) {
          let col = 0;
          for (let i = 0; i < lead; i++) {
            const ch = text[i];
            if (col % tabSize === 0 && col < indentCols) {
              ranges.push(guideMark.range(line.from + i, line.from + i + 1));
            }
            col += ch === "\t" ? tabSize - (col % tabSize) : 1;
          }
        }
      }
      if (line.number >= last) break;
      line = doc.line(line.number + 1);
    }
  }
  return Decoration.set(ranges, true);
}

export const indentGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGuides(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.geometryChanged) {
        this.decorations = buildGuides(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
