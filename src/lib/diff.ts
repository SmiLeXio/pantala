/** Parser for unified diff text produced by `git diff` / `git show`. */

export type DiffLineKind = "context" | "add" | "del";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
  /** Original hunk text (header + lines, including "\\ No newline" markers). */
  raw: string;
}

export interface ParsedPatch {
  /** File header lines (`diff --git`, `---`, `+++`, mode lines...) before the first hunk. */
  header: string[];
  /** The header lines joined back into patch text. */
  rawHeader: string;
  hunks: DiffHunk[];
  binary: boolean;
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function parsePatch(patch: string): ParsedPatch {
  const header: string[] = [];
  const hunks: DiffHunk[] = [];
  let binary = false;
  let current: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  const rawLines = patch.split("\n");
  for (let i = 0; i < rawLines.length; i += 1) {
    let line = rawLines[i];
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      binary = true;
      current = null;
      continue;
    }
    // "No newline at end of file" markers belong to the current hunk's raw text.
    if (current && line.startsWith("\\")) {
      current.raw += `${line}\n`;
      continue;
    }
    const hunkMatch = HUNK_RE.exec(line);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]);
      const newStart = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]);
      current = {
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines: [],
        raw: `${line}\n`,
      };
      hunks.push(current);
      oldNo = oldStart;
      newNo = newStart;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      current = null;
      header.push(line);
      continue;
    }
    if (!current) {
      if (line.length > 0) header.push(line);
      continue;
    }
    if (line.startsWith("+")) {
      current.raw += `${line}\n`;
      current.lines.push({ kind: "add", text: line.slice(1), oldNo: null, newNo: newNo++ });
    } else if (line.startsWith("-")) {
      current.raw += `${line}\n`;
      current.lines.push({ kind: "del", text: line.slice(1), oldNo: oldNo++, newNo: null });
    } else if (line.startsWith(" ")) {
      current.raw += `${line}\n`;
      current.lines.push({ kind: "context", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    } else if (line === "") {
      // Trailing empty line after the patch: ignore.
    } else {
      current = null;
    }
  }
  return {
    header,
    rawHeader: header.length > 0 ? `${header.join("\n")}\n` : "",
    hunks,
    binary,
  };
}

/** Build a patch containing only the selected hunk, suitable for `git apply`. */
export function buildHunkPatch(parsed: ParsedPatch, hunkIndex: number): string {
  const hunk = parsed.hunks[hunkIndex];
  if (!hunk) return "";
  return `${parsed.rawHeader}${hunk.raw}`;
}

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/** Pair deletions and additions within each hunk so they line up side by side. */
export function buildSplitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    const max = Math.max(dels.length, adds.length);
    for (let i = 0; i < max; i += 1) {
      rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    }
    dels = [];
    adds = [];
  };
  for (const line of hunk.lines) {
    if (line.kind === "del") {
      if (adds.length > 0) flush();
      dels.push(line);
    } else if (line.kind === "add") {
      adds.push(line);
    } else {
      flush();
      rows.push({ left: line, right: line });
    }
  }
  flush();
  return rows;
}
