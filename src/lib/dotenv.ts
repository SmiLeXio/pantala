/** Minimal dotenv (.env / .env.* / *.env / dotenv-like) language and highlight styles. */

import {
  HighlightStyle,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { tagHighlighter, tags } from "@lezer/highlight";

interface DotenvState {
  phase: "key" | "value";
}

const dotenvParser = StreamLanguage.define<DotenvState>({
  name: "dotenv",
  startState: () => ({ phase: "key" }),
  blankLine: (state) => {
    state.phase = "key";
  },
  token(stream, state) {
    if (stream.sol()) state.phase = "key";
    if (stream.eatSpace()) return null;
    const ch = stream.peek();

    // Comments run from `#` to the end of the line.
    if (ch === "#") {
      stream.skipToEnd();
      return "comment";
    }

    if (state.phase === "key") {
      // `export KEY=...` is valid dotenv syntax; keep the prefix highlighted.
      if (stream.match(/^export\b/i)) return "keyword";
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_.-]*/)) return "propertyName";
      if (stream.eat("=")) {
        state.phase = "value";
        return "operator";
      }
      // Unexpected character before `=`: consume it so the parser advances.
      stream.next();
      return null;
    }

    // Quoted value: consume up to the closing quote, honoring backslash escapes.
    if (ch === '"' || ch === "'") {
      const quote = stream.next();
      let escaped = false;
      while (!stream.eol()) {
        const c = stream.next();
        if (escaped) {
          escaped = false;
          continue;
        }
        if (c === "\\") {
          escaped = true;
          continue;
        }
        if (c === quote) break;
      }
      return "string";
    }

    // Variable interpolation: $VAR or ${VAR}.
    if (
      ch === "$" &&
      stream.match(/^\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)/)
    ) {
      return "variable-2";
    }

    // Booleans / null.
    if (stream.match(/^(?:true|false|null)(?![A-Za-z0-9_.-])/i)) return "bool";

    // Numbers (integers, decimals, negative and scientific notation).
    if (stream.match(/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?![A-Za-z0-9_.-])/)) {
      return "number";
    }

    // Unquoted word.
    if (stream.match(/^[^\s$'"]+/)) return "content";

    // Fallback: consume a single character to guarantee progress.
    stream.next();
    return "content";
  },
});

/** HighlightStyle uses theme-aware CSS variables so dark/light both stay readable. */
const dotenvHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--dotenv-comment)", fontStyle: "italic" },
  { tag: tags.keyword, color: "var(--dotenv-keyword)" },
  { tag: tags.propertyName, color: "var(--dotenv-key)", fontWeight: "600" },
  { tag: tags.operator, color: "var(--dotenv-operator)" },
  { tag: tags.string, color: "var(--dotenv-string)" },
  { tag: tags.content, color: "var(--dotenv-word)" },
  { tag: tags.special(tags.variableName), color: "var(--dotenv-variable)" },
  { tag: tags.number, color: "var(--dotenv-number)" },
  { tag: tags.bool, color: "var(--dotenv-bool)" },
]);

/** Read-only diff views use Lezer's class highlighter; map dotenv tags to matching classes. */
export const dotenvClassHighlighter = tagHighlighter([
  { tag: tags.comment, class: "tok-dotenv-comment" },
  { tag: tags.keyword, class: "tok-dotenv-keyword" },
  { tag: tags.propertyName, class: "tok-dotenv-key" },
  { tag: tags.operator, class: "tok-dotenv-operator" },
  { tag: tags.string, class: "tok-dotenv-string" },
  { tag: tags.content, class: "tok-dotenv-word" },
  { tag: tags.special(tags.variableName), class: "tok-dotenv-variable" },
  { tag: tags.number, class: "tok-dotenv-number" },
  { tag: tags.bool, class: "tok-dotenv-bool" },
]);

export function dotenvSupport(): LanguageSupport {
  return new LanguageSupport(dotenvParser, [syntaxHighlighting(dotenvHighlightStyle)]);
}
