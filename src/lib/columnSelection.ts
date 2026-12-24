/**
 * Mouse gestures for multi-cursor editing:
 * - Alt+click adds a caret to the existing selection
 * - Alt+drag creates a rectangular (column) selection across lines
 */

import { EditorSelection, type SelectionRange } from "@codemirror/state";
import { EditorView, type MouseSelectionStyle } from "@codemirror/view";

function orderedSelection(ranges: SelectionRange[], main: SelectionRange): EditorSelection {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  let mainIndex = sorted.findIndex((r) => r.from === main.from && r.to === main.to);
  if (mainIndex < 0) mainIndex = 0;
  return EditorSelection.create(sorted, mainIndex);
}

export const columnSelection = EditorView.mouseSelectionStyle.of((view, event) => {
  if (!event.altKey || event.button !== 0) return null;
  if (!(event.target instanceof Node) || !view.contentDOM.contains(event.target)) return null;
  const startPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (startPos == null) return null;

  const startX = event.clientX;
  const startY = event.clientY;
  let dragged = false;

  const style: MouseSelectionStyle = {
    get(curEvent) {
      const state = view.state;
      const doc = state.doc;
      const endPos = view.posAtCoords({ x: curEvent.clientX, y: curEvent.clientY }) ?? startPos;
      if (
        !dragged &&
        (Math.abs(curEvent.clientX - startX) > 3 || Math.abs(curEvent.clientY - startY) > 3)
      ) {
        dragged = true;
      }

      if (!dragged) {
        // Plain Alt+click: add a caret at the clicked position.
        const caret = EditorSelection.cursor(endPos);
        const existing = state.selection.ranges.filter(
          (r) => r.from !== caret.from || r.to !== caret.to,
        );
        return orderedSelection([...existing, caret], caret);
      }

      const startLineNo = doc.lineAt(startPos).number;
      const endLineNo = doc.lineAt(endPos).number;
      const lo = Math.min(startLineNo, endLineNo);
      const hi = Math.max(startLineNo, endLineNo);
      const rect = view.contentDOM.getBoundingClientRect();
      const curX = curEvent.clientX;
      const ranges: SelectionRange[] = [];
      let main: SelectionRange | null = null;

      for (let n = lo; n <= hi; n++) {
        const line = doc.line(n);
        const coords = view.coordsAtPos(line.from);
        if (!coords) continue;
        let midY = (coords.top + coords.bottom) / 2;
        midY = Math.max(rect.top + 2, Math.min(rect.bottom - 2, midY));
        const clampToLine = (pos: number) => Math.max(line.from, Math.min(line.to, pos));
        const a = clampToLine(view.posAtCoords({ x: startX, y: midY }) ?? line.from);
        const b = clampToLine(view.posAtCoords({ x: curX, y: midY }) ?? line.from);
        // Skip untouched empty lines in the middle, but keep the endpoints.
        if (a === b && line.length === 0 && n !== lo && n !== hi) continue;
        if (a === b && a === line.from && line.length === 0 && lo !== hi) continue;
        const range = EditorSelection.range(a, b);
        ranges.push(range);
        if (n === endLineNo) main = range;
      }
      if (ranges.length === 0) return state.selection;
      return orderedSelection(ranges, main ?? ranges[ranges.length - 1]);
    },
    update() {
      // Positions are recomputed from coordinates on each move; nothing to remap.
    },
  };
  return style;
});
