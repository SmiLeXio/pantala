/** Parser and block-level resolver for conflict-marked worktree files. */

export interface ConflictBlock {
  /** Index among conflict blocks in the current text. */
  index: number;
  /** Line indexes (inclusive) of the marker block in the line array. */
  startLine: number;
  endLine: number;
  /** Raw marker labels (`<<<<<<< label` / `>>>>>>> label`). */
  oursLabel: string;
  theirsLabel: string;
  /** Content of git's ours side (stage 2). */
  ours: string[];
  /** Content of git's theirs side (stage 3). */
  theirs: string[];
  /** Optional diff3 base section content. */
  base: string[] | null;
  /** 1-based starting line for display. */
  lineNo: number;
}

export interface ParsedConflict {
  eol: "\n" | "\r\n";
  lines: string[];
  blocks: ConflictBlock[];
  trailingNewline: boolean;
}

const OURS_RE = /^<{7}(?: (.*))?$/;
const BASE_RE = /^\|{7}(?: (.*))?$/;
const SEP_RE = /^={7}(?: |$)/;
const THEIRS_RE = /^>{7}(?: (.*))?$/;

export function parseConflictText(text: string): ParsedConflict {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = /\r?\n$/.test(text);
  const lines = text.length === 0 ? [] : text.split(/\r?\n/);
  if (trailingNewline && lines.length > 0) lines.pop();

  const blocks: ConflictBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = OURS_RE.exec(lines[i]);
    if (!start) {
      i += 1;
      continue;
    }
    const block: ConflictBlock = {
      index: blocks.length,
      startLine: i,
      endLine: i,
      oursLabel: (start[1] ?? "").trim(),
      theirsLabel: "",
      ours: [],
      theirs: [],
      base: null,
      lineNo: i + 1,
    };
    let j = i + 1;
    let state: "ours" | "base" | "theirs" = "ours";
    let closed = false;
    while (j < lines.length) {
      const line = lines[j];
      if (state === "ours" && BASE_RE.test(line)) {
        state = "base";
        block.base = [];
        j += 1;
        continue;
      }
      if ((state === "ours" || state === "base") && SEP_RE.test(line)) {
        state = "theirs";
        j += 1;
        continue;
      }
      if (state === "theirs") {
        const end = THEIRS_RE.exec(line);
        if (end) {
          block.theirsLabel = (end[1] ?? "").trim();
          block.endLine = j;
          closed = true;
          break;
        }
        block.theirs.push(line);
        j += 1;
        continue;
      }
      if (state === "base") {
        block.base?.push(line);
      } else {
        block.ours.push(line);
      }
      j += 1;
    }
    if (closed) {
      blocks.push(block);
      i = j + 1;
    } else {
      // Unterminated marker section: leave it as plain text for manual editing.
      i += 1;
    }
  }
  return { eol, lines, blocks, trailingNewline };
}

export function joinConflictLines(
  lines: string[],
  eol: "\n" | "\r\n",
  trailingNewline: boolean,
): string {
  if (lines.length === 0) return "";
  return `${lines.join(eol)}${trailingNewline ? eol : ""}`;
}

export type BlockChoice = "current" | "incoming" | "both";

/** Git's ours/theirs are swapped during a rebase (see `conflictModeFor`). */
export function blockSides(operation: string | null | undefined): {
  ours: "current" | "incoming";
  theirs: "incoming" | "current";
} {
  return operation === "rebase"
    ? { ours: "incoming", theirs: "current" }
    : { ours: "current", theirs: "incoming" };
}

/**
 * Replace one conflict block with the chosen side content.
 * Returns the new text and the number of unresolved blocks remaining.
 */
export function applyConflictBlock(
  parsed: ParsedConflict,
  blockIndex: number,
  choice: BlockChoice,
  operation: string | null | undefined,
): { text: string; remaining: number } | null {
  const block = parsed.blocks[blockIndex];
  if (!block) return null;
  const sides = blockSides(operation);
  const current = sides.ours === "current" ? block.ours : block.theirs;
  const incoming = sides.ours === "incoming" ? block.ours : block.theirs;
  let replacement: string[];
  if (choice === "current") replacement = current;
  else if (choice === "incoming") replacement = incoming;
  else replacement = [...current, ...incoming];
  const next = [
    ...parsed.lines.slice(0, block.startLine),
    ...replacement,
    ...parsed.lines.slice(block.endLine + 1),
  ];
  return {
    text: joinConflictLines(next, parsed.eol, parsed.trailingNewline),
    remaining: parsed.blocks.length - 1,
  };
}

/** Semantic labels for the two sides of a conflict marker pair. */
export function conflictSideLabels(
  block: Pick<ConflictBlock, "oursLabel" | "theirsLabel">,
  operation: string | null | undefined,
): { current: string; incoming: string } {
  if (operation === "rebase") {
    return {
      current: block.theirsLabel || "正在重放的提交",
      incoming: block.oursLabel || "上游分支",
    };
  }
  return {
    current: block.oursLabel || "当前分支",
    incoming: block.theirsLabel || "传入版本",
  };
}

export interface LinePair {
  left: string | null;
  right: string | null;
  /** True when both sides contain the same line (aligned context). */
  same: boolean;
}

/** Align two blocks line by line with a simple LCS for side-by-side display. */
export function alignConflictLines(a: string[], b: string[]): LinePair[] {
  const n = a.length;
  const m = b.length;
  // Cap quadratic table size for huge conflict blocks: fall back to naive rows.
  if (n * m > 400_000) {
    const rows: LinePair[] = [];
    const max = Math.max(n, m);
    for (let i = 0; i < max; i += 1) {
      rows.push({
        left: i < n ? a[i] : null,
        right: i < m ? b[i] : null,
        same: i < n && i < m && a[i] === b[i],
      });
    }
    return rows;
  }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows: LinePair[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ left: a[i], right: b[j], same: true });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ left: a[i], right: null, same: false });
      i += 1;
    } else {
      rows.push({ left: null, right: b[j], same: false });
      j += 1;
    }
  }
  while (i < n) rows.push({ left: a[i++], right: null, same: false });
  while (j < m) rows.push({ left: null, right: b[j++], same: false });
  return rows;
}
