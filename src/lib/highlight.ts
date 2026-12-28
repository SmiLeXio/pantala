/** Lightweight syntax highlighting for read-only diff views, reusing the lazy language packs. */

import type { LanguageSupport } from "@codemirror/language";
import { classHighlighter, highlightTree, type Highlighter } from "@lezer/highlight";

import { isDotenvPath, loadLanguageFor } from "./languages";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Returns one HTML string per source line, or null when the file type has no
 * language support. The output is safe to inject with `dangerouslySetInnerHTML`.
 */
export async function highlightLines(text: string, path: string): Promise<string[] | null> {
  let support: LanguageSupport | null = null;
  try {
    support = await loadLanguageFor(path);
  } catch {
    support = null;
  }
  if (!support) return null;
  const normalised = text.replace(/\r\n/g, "\n");
  const lines: string[] = [""];
  let lineIdx = 0;
  let cursor = 0;
  const append = (chunk: string, cls: string | null) => {
    if (!chunk) return;
    const pieces = chunk.split("\n");
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (piece) {
        const html = escapeHtml(piece);
        lines[lineIdx] += cls ? `<span class="${cls}">${html}</span>` : html;
      }
      if (i < pieces.length - 1) {
        lineIdx += 1;
        lines[lineIdx] = "";
      }
    }
  };
  try {
    const tree = support.language.parser.parse(normalised);
    const highlighter: Highlighter = isDotenvPath(path)
      ? (await import("./dotenv")).dotenvClassHighlighter
      : classHighlighter;
    highlightTree(tree, highlighter, (from, to, classes) => {
      if (from > cursor) append(normalised.slice(cursor, from), null);
      append(normalised.slice(from, to), classes);
      cursor = to;
    });
    if (cursor < normalised.length) append(normalised.slice(cursor), null);
  } catch {
    return null;
  }
  return lines;
}
