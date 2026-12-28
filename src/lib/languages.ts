/** Lazy-loads CodeMirror language support by file extension (each becomes its own chunk). */

import type { LanguageSupport } from "@codemirror/language";

function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot < 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/** `.env`, `.env.*`, `*.env`, `.envrc`, `dotenv`, `*.dotenv` and similar files. */
export function isDotenvPath(path: string): boolean {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (!base) return false;
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".env") ||
    base === ".envrc" ||
    base.startsWith(".envrc.") ||
    base === "dotenv" ||
    base.startsWith("dotenv.") ||
    base.startsWith("dotenv-") ||
    base.endsWith(".dotenv")
  );
}

export function isMarkdownPath(path: string): boolean {
  return /^(?:md|markdown|mdown|mkd|mdx)$/.test(extensionOf(path));
}

export function languageLabel(path: string): string {
  if (isDotenvPath(path)) return "Dotenv";
  const ext = extensionOf(path);
  const labels: Record<string, string> = {
    js: "JavaScript",
    mjs: "JavaScript",
    cjs: "JavaScript",
    jsx: "JavaScript (JSX)",
    ts: "TypeScript",
    tsx: "TypeScript (TSX)",
    json: "JSON",
    html: "HTML",
    htm: "HTML",
    css: "CSS",
    md: "Markdown",
    markdown: "Markdown",
    mdown: "Markdown",
    mkd: "Markdown",
    mdx: "Markdown",
    py: "Python",
    pyw: "Python",
    rs: "Rust",
    c: "C",
    h: "C",
    cc: "C++",
    cpp: "C++",
    cxx: "C++",
    hpp: "C++",
    java: "Java",
    sql: "SQL",
    xml: "XML",
    svg: "XML",
    yaml: "YAML",
    yml: "YAML",
  };
  return labels[ext] ?? "Plain Text";
}

export async function loadLanguageFor(path: string): Promise<LanguageSupport | null> {
  if (isDotenvPath(path)) {
    const { dotenvSupport } = await import("./dotenv");
    return dotenvSupport();
  }
  const ext = extensionOf(path);
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript();
    }
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true });
    }
    case "ts": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true });
    }
    case "tsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true, jsx: true });
    }
    case "json": {
      const { json } = await import("@codemirror/lang-json");
      return json();
    }
    case "html":
    case "htm": {
      const { html } = await import("@codemirror/lang-html");
      return html();
    }
    case "css": {
      const { css } = await import("@codemirror/lang-css");
      return css();
    }
    case "md":
    case "markdown":
    case "mdown":
    case "mkd":
    case "mdx": {
      const { markdown } = await import("@codemirror/lang-markdown");
      return markdown();
    }
    case "py":
    case "pyw": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "rs": {
      const { rust } = await import("@codemirror/lang-rust");
      return rust();
    }
    case "c":
    case "h":
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp": {
      const { cpp } = await import("@codemirror/lang-cpp");
      return cpp();
    }
    case "java": {
      const { java } = await import("@codemirror/lang-java");
      return java();
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      return sql();
    }
    case "xml":
    case "svg": {
      const { xml } = await import("@codemirror/lang-xml");
      return xml();
    }
    case "yaml":
    case "yml": {
      const { yaml } = await import("@codemirror/lang-yaml");
      return yaml();
    }
    default:
      return null;
  }
}
