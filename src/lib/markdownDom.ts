/** DOM ⇄ Markdown helpers used by the editable Markdown focus view (M19). */

import { parseInline, type InlineNode } from "./markdown";

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeLinkHref(href: string): string {
  const trimmed = href.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  if (/^#/.test(trimmed) || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return "#";
}

export function safeImageSrc(src: string, allowRemote: boolean): string | null {
  const trimmed = src.trim();
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return allowRemote ? trimmed : null;
  return null;
}

function inlineNodeToHtml(node: InlineNode, allowRemote: boolean): string {
  switch (node.type) {
    case "text":
      return escapeHtml(node.text);
    case "code":
      return `<code>${escapeHtml(node.text)}</code>`;
    case "math":
      return `<span data-math-inline="true">${escapeHtml(`$${node.text}$`)}</span>`;
    case "strong":
      return `<strong>${node.children.map((c) => inlineNodeToHtml(c, allowRemote)).join("")}</strong>`;
    case "em":
      return `<em>${node.children.map((c) => inlineNodeToHtml(c, allowRemote)).join("")}</em>`;
    case "del":
      return `<del>${node.children.map((c) => inlineNodeToHtml(c, allowRemote)).join("")}</del>`;
    case "mark":
      return `<mark>${node.children.map((c) => inlineNodeToHtml(c, allowRemote)).join("")}</mark>`;
    case "break":
      return "<br>";
    case "link": {
      const href = safeLinkHref(node.href);
      return `<a href="${escapeHtml(href)}">${node.children
        .map((c) => inlineNodeToHtml(c, allowRemote))
        .join("")}</a>`;
    }
    case "image": {
      const src = safeImageSrc(node.src, allowRemote);
      if (!src) return escapeHtml(`![${node.alt || node.src}](${node.src})`);
      return `<img src="${escapeHtml(src)}" alt="${escapeHtml(node.alt)}" title="${escapeHtml(node.title ?? node.alt)}">`;
    }
  }
}

/** Convert inline Markdown to safe HTML for a contenteditable element. */
export function inlineToHtml(text: string, allowRemote: boolean): string {
  return parseInline(text, true)
    .map((node) => inlineNodeToHtml(node, allowRemote))
    .join("");
}

function serializeChildren(parent: Node): string {
  let out = "";
  parent.childNodes.forEach((child) => {
    out += serializeNode(child);
  });
  if (!out && (parent.textContent ?? "").length > 0) return parent.textContent ?? "";
  return out;
}

function serializeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.nodeValue ?? "").replace(/\u00a0/g, " ");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (tag === "img") {
    const src = el.getAttribute("src") ?? "";
    const alt = el.getAttribute("alt") ?? "";
    return `![${alt}](${src})`;
  }
  const inner = serializeChildren(el);
  switch (tag) {
    case "strong":
    case "b":
      return inner ? `**${inner}**` : inner;
    case "em":
    case "i":
      return inner ? `*${inner}*` : inner;
    case "del":
    case "s":
    case "strike":
      return inner ? `~~${inner}~~` : inner;
    case "mark":
      return inner ? `==${inner}==` : inner;
    case "code":
      return inner ? `\`${inner}\`` : inner;
    case "a": {
      const href = el.getAttribute("href") ?? "https://";
      return `[${inner || href}](${href})`;
    }
    case "div":
    case "p":
      return `${inner}\n`;
    default:
      return inner;
  }
}

/** Serialize the edited DOM of a contenteditable element back to inline Markdown. */
export function htmlToMarkdown(el: HTMLElement): string {
  let out = "";
  el.childNodes.forEach((child) => {
    const tag = child.nodeType === Node.ELEMENT_NODE ? (child as HTMLElement).tagName.toLowerCase() : "";
    if (tag === "div" || tag === "p") {
      const line = serializeChildren(child);
      if (out && !out.endsWith("\n")) out += "\n";
      out += line;
    } else {
      out += serializeNode(child);
    }
  });
  return out.replace(/\n+$/g, "");
}

/** Insert plain text at the current selection inside a contenteditable element. */
export function insertTextAtCaret(text: string): void {
  if (typeof document.execCommand === "function") {
    const ok = document.execCommand("insertText", false, text);
    if (ok) return;
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Move the caret backward over `count` characters inside the focused editable. */
export function moveCaretBackward(count: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  for (let i = 0; i < count; i += 1) {
    sel.modify("move", "backward", "character");
  }
}

/** Delete `count` characters before the caret (used to consume a `/query`). */
export function deleteCharsBeforeCaret(count: number): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return;
  const start = findPositionBefore(range.endContainer, range.endOffset, count);
  if (!start) return;
  const del = document.createRange();
  del.setStart(start.node, start.offset);
  del.setEnd(range.endContainer, range.endOffset);
  del.deleteContents();
  sel.removeAllRanges();
  const caret = document.createRange();
  caret.setStart(start.node, start.offset);
  caret.collapse(true);
  sel.addRange(caret);
}

interface TextPoint {
  node: Node;
  offset: number;
}

function findPositionBefore(node: Node, offset: number, count: number): TextPoint | null {
  if (count <= 0) return { node, offset };
  if (node.nodeType === Node.TEXT_NODE) {
    if (offset >= count) return { node, offset: offset - count };
    return stepBackward(node, offset, count);
  }
  // Element node: walk backwards through its children.
  const children = [...node.childNodes];
  let index = offset; // child index for element containers
  let remaining = count;
  while (index > 0) {
    const child = children[index - 1];
    if (!child) break;
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.nodeValue ?? "").length;
      if (len >= remaining) return { node: child, offset: len - remaining };
      remaining -= len;
      index -= 1;
      continue;
    }
    const text = child.textContent ?? "";
    if (text.length >= remaining) return stepBackward(child, text.length, remaining);
    remaining -= text.length;
    index -= 1;
  }
  return { node, offset: 0 };
}

function stepBackward(container: Node, offset: number, count: number): TextPoint | null {
  // Walk text nodes in reverse order preceding (container, offset).
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const points: TextPoint[] = [];
  let current: Node | null = walker.nextNode();
  while (current) {
    points.push({ node: current, offset: 0 });
    current = walker.nextNode();
  }
  // Build end points too.
  const all: { node: Node; start: number; end: number }[] = [];
  for (const p of points) {
    const len = (p.node.nodeValue ?? "").length;
    all.push({ node: p.node, start: 0, end: len });
  }
  let remaining = count;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const item = all[i];
    if (item.node === container && item.end > offset) {
      if (offset >= remaining) return { node: item.node, offset: offset - remaining };
      remaining -= offset;
      continue;
    }
    if (item.end >= remaining) return { node: item.node, offset: item.end - remaining };
    remaining -= item.end;
  }
  return null;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Split path segments, normalizing `..` and `.`. */
export function resolveRelativePath(baseDir: string, rel: string): string {
  const clean = decodeURIComponent(rel.split("#")[0].split("?")[0]);
  if (!clean) return baseDir;
  if (/^[A-Za-z]:[\\/]/.test(clean) || clean.startsWith("/") || clean.startsWith("\\\\")) {
    return clean;
  }
  const sep = baseDir.includes("\\") ? "\\" : "/";
  const parts = baseDir.replace(/[\\/]+$/, "").split(/[\\/]/);
  for (const seg of clean.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join(sep);
}

export function dirnameOf(path: string): string {
  const idx = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return idx <= 0 ? path.slice(0, idx + 1) : path.slice(0, idx);
}

export function basenameNoExt(path: string): string {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function relativePathBetween(fromDir: string, toPath: string): string {
  const a = fromDir.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  const b = toPath.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  // Different drive or case-sensitive root: return absolute.
  if ((a[0] ?? "").toLowerCase() !== (b[0] ?? "").toLowerCase()) return toPath;
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i += 1;
  const up = a.slice(i).map(() => "..");
  return [...up, ...b.slice(i)].join("/") || ".";
}

/** Expand the configured pasted-image directory template. */
export function expandImageDirTemplate(template: string, docPath: string): string {
  const docDir = dirnameOf(docPath);
  const filename = basenameNoExt(docPath);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const raw = (template || "${filename}.assets")
    .replace(/\$\{filename\}/g, filename)
    .replace(/\$\{date\}/g, date)
    .trim();
  if (!raw || raw === ".") return docDir;
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("/")) return raw;
  return resolveRelativePath(docDir, raw);
}
