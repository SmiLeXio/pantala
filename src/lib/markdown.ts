/** Lightweight, dependency-free Markdown parser used by the built-in preview. */

export type MarkdownAlign = "left" | "center" | "right" | null;

export interface MarkdownListItem {
  text: string;
  checked: boolean | null;
}

export type MarkdownBlock =
  | { type: "frontmatter"; text: string; raw: string; startLine: number; endLine: number }
  | { type: "math"; formula: string; raw: string; startLine: number; endLine: number }
  | { type: "heading"; level: number; text: string; raw: string; startLine: number; endLine: number }
  | { type: "paragraph"; text: string; raw: string; startLine: number; endLine: number }
  | { type: "code"; lang: string; code: string; raw: string; startLine: number; endLine: number }
  | { type: "blockquote"; children: MarkdownBlock[]; raw: string; startLine: number; endLine: number }
  | {
      type: "list";
      ordered: boolean;
      start: number;
      items: MarkdownListItem[];
      raw: string;
      startLine: number;
      endLine: number;
    }
  | {
      type: "table";
      headers: string[];
      aligns: MarkdownAlign[];
      rows: string[][];
      raw: string;
      startLine: number;
      endLine: number;
    }
  | { type: "hr"; raw: string; startLine: number; endLine: number };

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "mark"; children: InlineNode[] }
  | { type: "math"; text: string }
  | { type: "link"; href: string; title: string | null; children: InlineNode[] }
  | { type: "image"; src: string; alt: string; title: string | null }
  | { type: "break" };

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE_RE = /^ {0,3}> ?(.*)$/;
const LIST_RE = /^(\s*)([-+*]|\d+[.)])[ \t]+(.*)$/;
const TASK_RE = /^\[([ xX])\][ \t]+(.*)$/;
const MATH_FENCE_RE = /^ {0,3}\$\$[ \t]*(.*)$/;
const FRONTMATTER_RE = /^---[ \t]*$/;

export interface ParseMarkdownOptions {
  /** Treat single newlines as hard breaks (default: render as soft spaces). */
  strictLineBreaks?: boolean;
}

function splitTableRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  return text.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function isTableSeparator(line: string): boolean {
  if (!line.includes("|") || !line.includes("-")) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

function tableAlign(cell: string): MarkdownAlign {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line) return false;
  if (FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) {
    return true;
  }
  if (LIST_RE.test(line)) return true;
  if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
    return true;
  }
  return false;
}

export function parseMarkdown(source: string, options: ParseMarkdownOptions = {}): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  // YAML front matter at the very top of the document.
  if (lines.length > 2 && FRONTMATTER_RE.test(lines[0])) {
    const close = lines.findIndex((line, idx) => idx > 0 && FRONTMATTER_RE.test(line));
    if (close > 0) {
      blocks.push({
        type: "frontmatter",
        text: lines.slice(1, close).join("\n"),
        raw: lines.slice(0, close + 1).join("\n"),
        startLine: 1,
        endLine: close + 1,
      });
      i = close + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Block math ($$ ... $$).
    const mathFence = MATH_FENCE_RE.exec(line);
    if (mathFence) {
      const start = i;
      const sameLine = mathFence[1].trim();
      if (sameLine.endsWith("$$") && sameLine.length > 2) {
        const formula = sameLine.slice(0, -2).trim();
        i += 1;
        blocks.push({
          type: "math",
          formula,
          raw: line,
          startLine: start + 1,
          endLine: i,
        });
        continue;
      }
      const inner: string[] = sameLine ? [sameLine] : [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.endsWith("$$")) {
          const before = cur.slice(0, -2).trim();
          if (before) inner.push(before);
          i += 1;
          closed = true;
          break;
        }
        inner.push(lines[i]);
        i += 1;
      }
      if (closed) {
        blocks.push({
          type: "math",
          formula: inner.join("\n"),
          raw: lines.slice(start, i).join("\n"),
          startLine: start + 1,
          endLine: i,
        });
        continue;
      }
      // Unterminated $$ falls back to paragraph parsing.
      i = start;
    }

    // Fenced code block (``` or ~~~).
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const markerLen = fence[1].length;
      const start = i;
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length) {
        const close = new RegExp(`^ {0,3}${marker === "`" ? "`" : "~"}{${markerLen},}\\s*$`);
        if (close.test(lines[i])) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: "code",
        lang: fence[2].trim().split(/\s+/)[0] ?? "",
        code: codeLines.join("\n"),
        raw: lines.slice(start, i).join("\n"),
        startLine: start + 1,
        endLine: i,
      });
      continue;
    }

    // ATX heading.
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const text = (heading[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "");
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text,
        raw: line,
        startLine: i + 1,
        endLine: i + 1,
      });
      i += 1;
      continue;
    }

    // Horizontal rule.
    if (HR_RE.test(line)) {
      blocks.push({ type: "hr", raw: line, startLine: i + 1, endLine: i + 1 });
      i += 1;
      continue;
    }

    // Block quote (recursively parsed).
    if (QUOTE_RE.test(line)) {
      const start = i;
      const inner: string[] = [];
      while (i < lines.length) {
        const match = QUOTE_RE.exec(lines[i]);
        if (!match) break;
        inner.push(match[1]);
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        children: parseMarkdown(inner.join("\n"), options),
        raw: lines.slice(start, i).join("\n"),
        startLine: start + 1,
        endLine: i,
      });
      continue;
    }

    // GFM table.
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      const headers = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map(tableAlign);
      while (aligns.length < headers.length) aligns.push(null);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        if (isBlockStart(lines, i) && !isTableSeparator(lines[i + 1] ?? "")) break;
        const cells = splitTableRow(lines[i]);
        while (cells.length < headers.length) cells.push("");
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({
        type: "table",
        headers,
        aligns: aligns.slice(0, headers.length),
        rows,
        raw: lines.slice(start, i).join("\n"),
        startLine: start + 1,
        endLine: i,
      });
      continue;
    }

    // Lists (unordered / ordered / task lists).
    const listMatch = LIST_RE.exec(line);
    if (listMatch) {
      const start = i;
      const baseIndent = listMatch[1].replace(/\t/g, "  ").length;
      const ordered = /^\d/.test(listMatch[2]);
      const startNumber = ordered ? parseInt(listMatch[2], 10) || 1 : 1;
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          const nextMatch = lines[i + 1] ? LIST_RE.exec(lines[i + 1]) : null;
          const nextIndent = nextMatch ? nextMatch[1].replace(/\t/g, "  ").length : -1;
          const sameType = !!nextMatch && /^\d/.test(nextMatch[2]) === ordered;
          if (nextMatch && sameType && nextIndent <= baseIndent + 1) {
            i += 1;
            continue;
          }
          break;
        }
        const match = LIST_RE.exec(cur);
        if (match) {
          const indent = match[1].replace(/\t/g, "  ").length;
          if (indent <= baseIndent + 1) {
            if (/^\d/.test(match[2]) !== ordered) break;
            let text = match[3];
            const task = TASK_RE.exec(text);
            let checked: boolean | null = null;
            if (task) {
              checked = task[1].toLowerCase() === "x";
              text = task[2];
            }
            items.push({ text, checked });
            i += 1;
            continue;
          }
          // Deeper indentation: treat as continuation of the previous item.
          const last = items[items.length - 1];
          if (last) last.text += `\n${match[3]}`;
          i += 1;
          continue;
        }
        if ((cur.match(/^\s*/)?.[0].replace(/\t/g, "  ").length ?? 0) > baseIndent) {
          const last = items[items.length - 1];
          if (last) last.text += `\n${cur.trim()}`;
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({
        type: "list",
        ordered,
        start: startNumber,
        items,
        raw: lines.slice(start, i).join("\n"),
        startLine: start + 1,
        endLine: i,
      });
      continue;
    }

    // Paragraph: gather following plain lines.
    const start = i;
    const paragraphLines: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paragraphLines.push(lines[i]);
      i += 1;
    }
    blocks.push({
      type: "paragraph",
      text: paragraphLines.join("\n"),
      raw: lines.slice(start, i).join("\n"),
      startLine: start + 1,
      endLine: i,
    });
  }

  return blocks;
}

interface LinkAtResult {
  label: string;
  href: string;
  title: string | null;
  end: number;
}

function parseLinkAt(text: string, openIdx: number): LinkAtResult | null {
  if (text[openIdx] !== "[") return null;
  let depth = 0;
  let j = openIdx;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) break;
    }
    j += 1;
  }
  if (j >= text.length || text[j + 1] !== "(") return null;
  const label = text.slice(openIdx + 1, j);
  let k = j + 2;
  let paren = 1;
  while (k < text.length) {
    const ch = text[k];
    if (ch === "\\") {
      k += 2;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") {
      paren -= 1;
      if (paren === 0) break;
    }
    k += 1;
  }
  if (k >= text.length) return null;
  const inside = text.slice(j + 2, k).trim();
  if (!inside) return null;
  let href = inside;
  let title: string | null = null;
  if (inside.startsWith("<")) {
    const close = inside.indexOf(">");
    if (close > 0) {
      href = inside.slice(1, close);
      const rest = inside.slice(close + 1).trim();
      const t = /^["']([\s\S]*)["']$/.exec(rest);
      if (t) title = t[1];
    }
  } else {
    const titleMatch = /^(\S+)[ \t]+(?:"([\s\S]*)"|'([\s\S]*)')$/.exec(inside);
    if (titleMatch) {
      href = titleMatch[1];
      title = titleMatch[2] ?? titleMatch[3] ?? null;
    }
  }
  return { label, href: href.trim(), title, end: k + 1 };
}

function findClosingMarker(text: string, from: number, marker: string): number {
  let idx = from;
  while (idx < text.length) {
    const found = text.indexOf(marker, idx);
    if (found < 0) return -1;
    if (found > 0 && text[found - 1] === "\\") {
      idx = found + marker.length;
      continue;
    }
    return found;
  }
  return -1;
}

function tryEmphasis(text: string, i: number): { node: InlineNode; end: number } | null {
  const ch = text[i];
  if (ch === "~") {
    if (!text.startsWith("~~", i)) return null;
    const close = findClosingMarker(text, i + 2, "~~");
    if (close <= i + 2) return null;
    return {
      node: { type: "del", children: parseInline(text.slice(i + 2, close)) },
      end: close + 2,
    };
  }
  if (ch !== "*" && ch !== "_") return null;
  const triple = ch.repeat(3);
  const double = ch.repeat(2);
  if (text.startsWith(triple, i) && text[i + 3] !== ch && text[i + 3] !== " ") {
    const close = findClosingMarker(text, i + 3, triple);
    if (close > i + 3) {
      return {
        node: {
          type: "strong",
          children: [{ type: "em", children: parseInline(text.slice(i + 3, close)) }],
        },
        end: close + 3,
      };
    }
  }
  if (text.startsWith(double, i) && text[i + 2] && text[i + 2] !== " " && text[i + 2] !== ch) {
    const close = findClosingMarker(text, i + 2, double);
    if (close > i + 2) {
      return {
        node: { type: "strong", children: parseInline(text.slice(i + 2, close)) },
        end: close + 2,
      };
    }
  }
  if (text[i + 1] && text[i + 1] !== " " && text[i + 1] !== ch) {
    const close = findClosingMarker(text, i + 1, ch);
    if (close > i + 1) {
      return {
        node: { type: "em", children: parseInline(text.slice(i + 1, close)) },
        end: close + 1,
      };
    }
  }
  return null;
}

export function parseInline(text: string, strictLineBreaks = false): InlineNode[] {
  const nodes: InlineNode[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) {
      nodes.push({ type: "text", text: buffer });
      buffer = "";
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!~>|]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    if (ch === "\n") {
      if (strictLineBreaks) {
        flush();
        nodes.push({ type: "break" });
      } else {
        buffer += " ";
      }
      i += 1;
      continue;
    }

    if (ch === "`") {
      const match = /^(`+)([\s\S]*?)\1/.exec(text.slice(i));
      if (match) {
        flush();
        nodes.push({ type: "code", text: match[2].trim() });
        i += match[0].length;
        continue;
      }
    }

    if (ch === "!" && text[i + 1] === "[") {
      const link = parseLinkAt(text, i + 1);
      if (link) {
        flush();
        nodes.push({ type: "image", src: link.href, alt: link.label, title: link.title });
        i = link.end;
        continue;
      }
    }

    if (ch === "[") {
      const link = parseLinkAt(text, i);
      if (link) {
        flush();
        nodes.push({
          type: "link",
          href: link.href,
          title: link.title,
          children: parseInline(link.label),
        });
        i = link.end;
        continue;
      }
    }

    if (ch === "<") {
      const auto = /^<(https?:\/\/[^\s>]+)>/.exec(text.slice(i));
      if (auto) {
        flush();
        nodes.push({
          type: "link",
          href: auto[1],
          title: null,
          children: [{ type: "text", text: auto[1] }],
        });
        i += auto[0].length;
        continue;
      }
    }

    if (ch === "=" && text[i + 1] === "=") {
      const close = findClosingMarker(text, i + 2, "==");
      if (close > i + 2) {
        flush();
        nodes.push({
          type: "mark",
          children: parseInline(text.slice(i + 2, close), strictLineBreaks),
        });
        i = close + 2;
        continue;
      }
    }

    if (ch === "$" && text[i + 1] !== "$") {
      const match = /^\$(?!\$)([^\n$]+?)\$(?!\$)/.exec(text.slice(i));
      if (match && !/^\s|\s$/.test(match[1])) {
        flush();
        nodes.push({ type: "math", text: match[1] });
        i += match[0].length;
        continue;
      }
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      const emphasis = tryEmphasis(text, i);
      if (emphasis) {
        flush();
        nodes.push(emphasis.node);
        i = emphasis.end;
        continue;
      }
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return nodes;
}
