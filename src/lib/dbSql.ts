/** SQL splitting, statement analysis and export helpers for the database module. */

export interface SqlStatement {
  sql: string;
  /** Character offset of the first non-whitespace character in the source text. */
  start: number;
  /** Character offset just after the last non-whitespace character. */
  end: number;
  /** 1-based line number where the statement begins. */
  line: number;
}

/** Walk SQL preserving offsets but blanking comments and string contents. */
function stripSql(sql: string): { text: string; lines: number[] } {
  let out = "";
  const lines: number[] = [];
  let i = 0;
  let line = 1;
  const push = (s: string) => {
    for (const ch of s) {
      out += ch;
      lines.push(line);
      if (ch === "\n") line += 1;
    }
  };
  const blank = (from: number, to: number) => {
    const chunk = sql.slice(from, to);
    for (let k = 0; k < chunk.length; k += 1) {
      const ch = chunk[k];
      out += ch === "\n" ? "\n" : " ";
      lines.push(ch === "\n" ? line : line);
      if (ch === "\n") line += 1;
    }
  };
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      let j = i + 2;
      while (j < sql.length && sql[j] !== "\n") j += 1;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === "#") {
      let j = i + 1;
      while (j < sql.length && sql[j] !== "\n") j += 1;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === "/" && next === "*") {
      let j = i + 2;
      while (j < sql.length && !(sql[j] === "*" && sql[j + 1] === "/")) j += 1;
      j = Math.min(sql.length, j + 2);
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "\\" && j + 1 < sql.length && quote !== "`") {
          j += 2;
          continue;
        }
        if (sql[j] === quote) {
          if (sql[j + 1] === quote) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      const inner = sql.slice(i, j);
      out += quote;
      lines.push(line);
      let k = 1;
      while (k < inner.length - 1) {
        const c = inner[k];
        out += c === "\n" ? "\n" : " ";
        lines.push(line);
        if (c === "\n") line += 1;
        k += 1;
      }
      if (inner.length > 1) {
        out += quote;
        lines.push(line);
      }
      i = j;
      continue;
    }
    if (ch === "$") {
      const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        const close = sql.indexOf(tag, i + tag.length);
        if (close >= 0) {
          const end = close + tag.length;
          out += " ";
          lines.push(line);
          let k = i + 1;
          while (k < end - 1) {
            const c = sql[k];
            out += c === "\n" ? "\n" : " ";
            lines.push(line);
            if (c === "\n") line += 1;
            k += 1;
          }
          out += " ";
          lines.push(line);
          i = end;
          continue;
        }
      }
    }
    push(ch);
    i += 1;
  }
  return { text: out, lines };
}

/** Split SQL text into executable statements, respecting quotes, comments and dollar quotes. */
export function splitSqlStatements(sql: string, baseLine = 1): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let boundary = 0;
  let i = 0;
  let line = baseLine;
  const pushStatement = (start: number, end: number) => {
    const piece = sql.slice(start, end);
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(piece);
    if (!match) return;
    const core = match[2];
    if (!core) return;
    const stripped = stripSql(core).text.trim();
    if (!stripped) return;
    const lead = match[1].length;
    const s = start + lead;
    const e = s + core.length;
    statements.push({
      sql: core,
      start: s,
      end: e,
      line: baseLine + (sql.slice(0, s).match(/\n/g)?.length ?? 0),
    });
  };
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "#") {
      i += 1;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        if (sql[i] === "\n") line += 1;
        i += 1;
      }
      i = Math.min(sql.length, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "\\" && i + 1 < sql.length && quote !== "`") {
          if (sql[i + 1] === "\n") line += 1;
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        if (sql[i] === "\n") line += 1;
        i += 1;
      }
      continue;
    }
    if (ch === "$") {
      const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        const close = sql.indexOf(tag, i + tag.length);
        if (close >= 0) {
          line += sql.slice(i, close + tag.length).match(/\n/g)?.length ?? 0;
          i = close + tag.length;
          continue;
        }
      }
    }
    if (ch === ";") {
      pushStatement(boundary, i);
      boundary = i + 1;
    }
    i += 1;
  }
  pushStatement(boundary, sql.length);
  return statements;
}

/** Find the statement containing `offset` (or the closest one before it). */
export function statementAt(sql: string, offset: number): SqlStatement | null {
  const statements = splitSqlStatements(sql);
  if (statements.length === 0) return null;
  let best = statements[0];
  for (const stmt of statements) {
    if (offset >= stmt.start - 1 && offset <= stmt.end + 1) return stmt;
    if (stmt.start <= offset) best = stmt;
  }
  return best;
}

interface SqlToken {
  word: string;
  depth: number;
}

function tokensOf(sql: string): SqlToken[] {
  const stripped = stripSql(sql).text;
  const tokens: SqlToken[] = [];
  let depth = 0;
  let i = 0;
  while (i < stripped.length) {
    const ch = stripped[i];
    if (ch === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < stripped.length && /[A-Za-z0-9_$]/.test(stripped[j])) j += 1;
      tokens.push({ word: stripped.slice(i, j).toUpperCase(), depth });
      i = j;
      continue;
    }
    i += 1;
  }
  return tokens;
}

const WRITE_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "REPLACE",
  "MERGE",
  "UPSERT",
  "CREATE",
  "ALTER",
  "DROP",
  "TRUNCATE",
  "RENAME",
  "GRANT",
  "REVOKE",
  "VACUUM",
  "ATTACH",
  "DETACH",
  "REINDEX",
  "COMMENT",
  "COPY",
  "CALL",
  "DO",
  "LOCK",
  "UNLOCK",
  "LOAD",
  "SET",
  "USE",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "START",
]);

const READ_KEYWORDS = new Set([
  "SELECT",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "EXPLAIN",
  "PRAGMA",
  "VALUES",
  "TABLE",
  "WITH",
]);

export function isWriteStatement(sql: string): boolean {
  const all = tokensOf(sql);
  const top = all.filter((t) => t.depth === 0).map((t) => t.word);
  if (top.length === 0) return false;
  const first = top[0];
  if (WRITE_KEYWORDS.has(first)) return true;
  if (first === "WITH") {
    // Data-modifying CTEs (`WITH x AS (DELETE ...) SELECT ...`) hide the write
    // keyword inside parentheses, so scan every token depth for write verbs.
    if (all.slice(1).some((t) => WRITE_KEYWORDS.has(t.word))) return true;
    for (let i = 1; i < top.length; i += 1) {
      if (WRITE_KEYWORDS.has(top[i])) return true;
      if (["SELECT", "VALUES", "TABLE"].includes(top[i])) return false;
    }
    return false;
  }
  if (!READ_KEYWORDS.has(first)) {
    // Unknown leading keywords are treated as potentially mutating to fail safe.
    return true;
  }
  if (first === "EXPLAIN") {
    return top.some((w) => WRITE_KEYWORDS.has(w));
  }
  return false;
}

/** True for UPDATE / DELETE that have no top-level WHERE clause. */
export function isMissingWhere(sql: string): boolean {
  const tokens = tokensOf(sql);
  const top = tokens.filter((t) => t.depth === 0).map((t) => t.word);
  const first = top[0];
  let verbIndex = -1;
  if (first === "UPDATE" || first === "DELETE") verbIndex = 0;
  if (first === "WITH") {
    verbIndex = top.findIndex(
      (w, i) => i > 0 && ["UPDATE", "DELETE"].includes(w),
    );
  }
  if (verbIndex < 0) return false;
  return !top.slice(verbIndex + 1).includes("WHERE");
}

export function classifySql(sql: string): { write: boolean; missingWhere: boolean } {
  return { write: isWriteStatement(sql), missingWhere: isMissingWhere(sql) };
}

export type CellFormat = {
  text: string;
  isNull: boolean;
  numeric: boolean;
  blob: boolean;
  json: boolean;
  truncated: boolean;
};

const MAX_CELL_CHARS = 2000;

export function formatCell(value: unknown): CellFormat {
  if (value === null || value === undefined) {
    return { text: "NULL", isNull: true, numeric: false, blob: false, json: false, truncated: false };
  }
  if (typeof value === "number") {
    return { text: String(value), isNull: false, numeric: true, blob: false, json: false, truncated: false };
  }
  if (typeof value === "boolean") {
    return { text: value ? "true" : "false", isNull: false, numeric: false, blob: false, json: false, truncated: false };
  }
  if (typeof value === "object") {
    const blob = value as { __blob?: boolean; length?: number; hex?: string };
    if (blob.__blob) {
      const len = blob.length ?? 0;
      const preview = blob.hex ? ` 0x${blob.hex}` : "";
      const full = `BLOB (${len} 字节)${preview}${len > 32 ? "…" : ""}`;
      return {
        text: full.length > MAX_CELL_CHARS ? `${full.slice(0, MAX_CELL_CHARS)}…` : full,
        isNull: false,
        numeric: false,
        blob: true,
        json: false,
        truncated: full.length > MAX_CELL_CHARS,
      };
    }
    let text: string;
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
    return {
      text: text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…` : text,
      isNull: false,
      numeric: false,
      blob: false,
      json: true,
      truncated: text.length > MAX_CELL_CHARS,
    };
  }
  const text = String(value);
  return {
    text: text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…` : text,
    isNull: false,
    numeric: false,
    blob: false,
    json: false,
    truncated: text.length > MAX_CELL_CHARS,
  };
}

/** Full untruncated string for copy / expand. */
export function cellRawText(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "object") {
    const blob = value as { __blob?: boolean; length?: number; hex?: string };
    if (blob.__blob) return `BLOB (${blob.length ?? 0} 字节) 0x${blob.hex ?? ""}`;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? cellRawText(value) : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(columns: { name: string }[], rows: unknown[][]): string {
  const lines = [columns.map((c) => csvEscape(c.name)).join(",")];
  for (const row of rows) lines.push(row.map(csvEscape).join(","));
  return lines.join("\n") + "\n";
}

export function toJson(columns: { name: string }[], rows: unknown[][]): string {
  const objects = rows.map((row) => {
    const obj: Record<string, unknown> = {};
    row.forEach((value, idx) => {
      const key = columns[idx]?.name ?? `column_${idx + 1}`;
      obj[key] = value;
    });
    return obj;
  });
  return JSON.stringify(objects, null, 2) + "\n";
}
