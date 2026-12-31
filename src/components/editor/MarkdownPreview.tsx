import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  parseInline,
  parseMarkdown,
  type InlineNode,
  type MarkdownAlign,
  type MarkdownBlock,
} from "../../lib/markdown";
import {
  deleteCharsBeforeCaret,
  dirnameOf,
  expandImageDirTemplate,
  htmlToMarkdown,
  inlineToHtml,
  insertTextAtCaret,
  moveCaretBackward,
  relativePathBetween,
  resolveRelativePath,
  safeLinkHref,
} from "../../lib/markdownDom";
import {
  filterSlashCommands,
  isMarkdownWritingCommand,
  markdownCommandForEvent,
  runMarkdownWorkspaceCommand,
  type SlashCommand,
} from "../../lib/markdownCommands";
import { copyText, formatError, openExternalUrl, readBinaryFile, writeBinaryFile } from "../../lib/tauri";
import { notify } from "../../lib/notify";
import type { EditorSettings } from "../../lib/settings";
import { useWorkspace } from "../../stores/workspace";
import { MarkdownMath } from "./MarkdownMath";
import { MarkdownMermaid } from "./MarkdownMermaid";

type PreviewMode = "read" | "split";

type EditTarget =
  | { kind: "inline"; index: number }
  | { kind: "listItem"; index: number; item: number }
  | { kind: "quote"; index: number }
  | { kind: "code"; index: number }
  | { kind: "raw"; index: number }
  | { kind: "tableCell"; index: number; row: number; col: number };

interface RenderOptions {
  allowRemoteImages: boolean;
  tabPath?: string;
  onLinkClick: (href: string, event: React.MouseEvent) => void;
  onLinkContext?: (href: string, event: React.MouseEvent) => void;
}

const markdownScrollTops = new Map<string, number>();
const imageUrlCache = new Map<string, string>();

function scrollKey(tabId: string | undefined, mode: PreviewMode): string {
  return `${tabId ?? "doc"}:${mode}`;
}

function mimeForPath(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  return "application/octet-stream";
}

function isExternalHttp(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function isLocalLink(href: string): boolean {
  const trimmed = href.trim();
  return (
    !!trimmed &&
    !trimmed.startsWith("#") &&
    !/^(?:https?:|mailto:|data:|javascript:)/i.test(trimmed)
  );
}

function MarkdownImage({
  src,
  alt,
  title,
  allowRemote,
  tabPath,
}: {
  src: string;
  alt: string;
  title: string | null;
  allowRemote: boolean;
  tabPath?: string;
}) {
  const trimmed = src.trim();
  const [url, setUrl] = useState<string | null>(() => {
    if (/^data:image\//i.test(trimmed)) return trimmed;
    if (/^https?:\/\//i.test(trimmed)) return allowRemote ? trimmed : null;
    return null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (/^data:image\//i.test(trimmed)) {
      setUrl(trimmed);
      return;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      setUrl(allowRemote ? trimmed : null);
      return;
    }
    if (!tabPath || !trimmed) {
      setUrl(null);
      return;
    }
    const abs = resolveRelativePath(dirnameOf(tabPath), trimmed);
    const cached = imageUrlCache.get(abs);
    if (cached) {
      setUrl(cached);
      return;
    }
    let cancelled = false;
    readBinaryFile(abs)
      .then((bytes) => {
        const blob = new Blob([new Uint8Array(bytes)], { type: mimeForPath(abs) });
        const objectUrl = URL.createObjectURL(blob);
        imageUrlCache.set(abs, objectUrl);
        if (!cancelled) setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setUrl(null);
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [trimmed, allowRemote, tabPath]);

  if (!url) {
    return (
      <span className="md-image-fallback" title={src}>
        {failed ? `[图片无法加载：${alt || src}]` : `[图片：${alt || src}]`}
      </span>
    );
  }
  return (
    <img
      className="md-image"
      src={url}
      alt={alt}
      title={title ?? alt}
      loading="lazy"
      onClick={(e) => e.stopPropagation()}
    />
  );
}

function renderInline(nodes: InlineNode[], keyPrefix: string, opts: RenderOptions): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return node.text;
      case "code":
        return (
          <code key={key} className="md-inline-code">
            {node.text}
          </code>
        );
      case "math":
        return <MarkdownMath key={key} formula={node.text} display={false} />;
      case "strong":
        return <strong key={key}>{renderInline(node.children, key, opts)}</strong>;
      case "em":
        return <em key={key}>{renderInline(node.children, key, opts)}</em>;
      case "del":
        return <del key={key}>{renderInline(node.children, key, opts)}</del>;
      case "mark":
        return (
          <mark key={key} className="md-mark">
            {renderInline(node.children, key, opts)}
          </mark>
        );
      case "break":
        return <br key={key} />;
      case "link": {
        const href = safeLinkHref(node.href);
        const local = isLocalLink(node.href);
        return (
          <a
            key={key}
            className={`md-link ${local ? "md-link-local" : ""}`}
            href={href}
            title={
              local
                ? `${node.href}（右键：复制路径 / 打开 / 在文件树中定位）`
                : node.title ?? node.href
            }
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              opts.onLinkClick(node.href, e);
            }}
            onContextMenu={(e) => {
              if (!local || !opts.onLinkContext) return;
              e.preventDefault();
              e.stopPropagation();
              opts.onLinkContext(node.href, e);
            }}
          >
            {renderInline(node.children, key, opts)}
          </a>
        );
      }
      case "image": {
        const isRemote = isExternalHttp(node.src);
        if (isRemote && !opts.allowRemoteImages) {
          return (
            <span key={key} className="md-image-fallback" title={node.src}>
              [网络图片已禁用：{node.alt || node.src}]
            </span>
          );
        }
        const trimmed = node.src.trim();
        if (!/^(?:https?:|data:image\/)/i.test(trimmed) && !opts.tabPath) {
          return (
            <span key={key} className="md-image-fallback" title={node.src}>
              [图片：{node.alt || node.src}]
            </span>
          );
        }
        return (
          <MarkdownImage
            key={key}
            src={node.src}
            alt={node.alt}
            title={node.title}
            allowRemote={opts.allowRemoteImages}
            tabPath={opts.tabPath}
          />
        );
      }
    }
  });
}

function alignStyle(align: MarkdownAlign): { textAlign?: "left" | "center" | "right" } {
  return align ? { textAlign: align } : {};
}

function tableSeparatorCell(align: MarkdownAlign): string {
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  if (align === "left") return ":---";
  return "---";
}

function tableRaw(headers: string[], aligns: MarkdownAlign[], rows: string[][]): string {
  const headerLine = `| ${headers.join(" | ")} |`;
  const sepLine = `| ${headers.map((_, i) => tableSeparatorCell(aligns[i] ?? null)).join(" | ")} |`;
  const bodyLines = rows.map((row) => `| ${row.join(" | ")} |`);
  return [headerLine, sepLine, ...bodyLines].join("\n");
}

function listItemRaw(block: Extract<MarkdownBlock, { type: "list" }>, itemIndex: number, text: string): string {
  return block.items
    .map((item, idx) => {
      const value = idx === itemIndex ? text : item.text;
      const continuation = value.replace(/\n/g, "\n  ");
      if (item.checked !== null) {
        const checked = idx === itemIndex ? item.checked : item.checked;
        return `- [${checked ? "x" : " "}] ${continuation}`;
      }
      const marker = block.ordered ? `${block.start + idx}. ` : "- ";
      return `${marker}${continuation}`;
    })
    .join("\n");
}

function parseFrontMatter(text: string): { key: string; value: string }[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(":");
      if (idx <= 0) return { key: line, value: "" };
      return {
        key: line.slice(0, idx).trim(),
        value: line
          .slice(idx + 1)
          .trim()
          .replace(/^["']|["']$/g, ""),
      };
    });
}

const CALLOUT_LABELS: Record<string, string> = {
  NOTE: "说明",
  TIP: "技巧",
  IMPORTANT: "重要",
  WARNING: "警告",
  CAUTION: "注意",
};

function parseCallout(block: MarkdownBlock): { type: string; title: string; body: string } | null {
  if (block.type !== "blockquote") return null;
  const first = block.raw.split("\n")[0] ?? "";
  const match = /^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i.exec(first);
  if (!match) return null;
  const type = match[1].toUpperCase();
  const inner = block.raw
    .split("\n")
    .map((line) => line.replace(/^ {0,3}> ?/, ""));
  const body = [match[2], ...inner.slice(1)].join("\n").trim();
  return { type, title: match[2] || CALLOUT_LABELS[type] || type, body };
}

function quoteInner(block: MarkdownBlock): string {
  return block.raw
    .split("\n")
    .map((line) => line.replace(/^ {0,3}> ?/, ""))
    .join("\n");
}

function placeCaretAtEnd(el: HTMLElement): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function isCaretAtStart(el: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().length === 0;
}

function wrapSelectionWithTag(tag: "code" | "mark"): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (range.collapsed) {
    const placeholder = tag === "code" ? "代码" : "高亮文本";
    const node = document.createTextNode(placeholder);
    range.insertNode(node);
    const next = document.createRange();
    next.selectNodeContents(node);
    sel.removeAllRanges();
    sel.addRange(next);
    return;
  }
  const wrapper = document.createElement(tag);
  const frag = range.extractContents();
  wrapper.appendChild(frag);
  range.insertNode(wrapper);
  const next = document.createRange();
  next.selectNodeContents(wrapper);
  sel.removeAllRanges();
  sel.addRange(next);
}

function InlineEditable({
  tag,
  initialHtml,
  className,
  ariaLabel,
  testId,
  onInput,
  onKeyDown,
  onKeyUp,
  onFocus,
  onClick,
}: {
  tag: string;
  initialHtml: string;
  className?: string;
  ariaLabel: string;
  testId?: string;
  onInput: (el: HTMLElement) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>, el: HTMLElement) => void;
  onKeyUp?: (el: HTMLElement) => void;
  onFocus?: () => void;
  onClick?: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = initialHtml;
    el.focus();
    placeCaretAtEnd(el);
    // Only on mount: while editing, the DOM is uncontrolled so React re-renders
    // from live source updates never reset the caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const Tag = tag as any;
  return (
    <Tag
      ref={ref}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-label={ariaLabel}
      data-testid={testId}
      data-markdown-editable="true"
      className={`md-inline-editable ${className ?? ""}`}
      onInput={(e: React.FormEvent<HTMLElement>) => onInput(e.currentTarget)}
      onKeyDown={(e: ReactKeyboardEvent<HTMLElement>) => onKeyDown(e, e.currentTarget)}
      onKeyUp={(e: ReactKeyboardEvent<HTMLElement>) => onKeyUp?.(e.currentTarget)}
      onFocus={onFocus}
      onClick={(e: React.MouseEvent) => {
        e.stopPropagation();
        onClick?.(e);
      }}
    />
  );
}

function RawBlockEditor({
  value,
  ariaLabel,
  className,
  onChange,
  onExit,
}: {
  value: string;
  ariaLabel: string;
  className?: string;
  onChange: (value: string) => void;
  onExit: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  return (
    <textarea
      ref={ref}
      data-testid="markdown-source"
      data-editing="true"
      value={draft}
      rows={Math.max(2, draft.split("\n").length)}
      spellCheck={false}
      aria-label={ariaLabel}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        onChange(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onExit();
        } else if (e.key === "Tab") {
          e.preventDefault();
          const el = e.currentTarget;
          const start = el.selectionStart;
          const end = el.selectionEnd;
          const next = `${draft.slice(0, start)}  ${draft.slice(end)}`;
          setDraft(next);
          onChange(next);
          requestAnimationFrame(() => {
            el.selectionStart = el.selectionEnd = start + 2;
          });
        } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          onExit();
        }
      }}
      className={`md-focus-editor ${className ?? ""}`}
    />
  );
}

function splitEditableAtCaret(el: HTMLElement): { before: string; after: string } {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    const all = htmlToMarkdown(el);
    return { before: all, after: "" };
  }
  const range = sel.getRangeAt(0);
  try {
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(el);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const afterRange = document.createRange();
    afterRange.selectNodeContents(el);
    afterRange.setStart(range.endContainer, range.endOffset);
    const beforeDiv = document.createElement("div");
    beforeDiv.appendChild(beforeRange.cloneContents());
    const afterDiv = document.createElement("div");
    afterDiv.appendChild(afterRange.cloneContents());
    return { before: htmlToMarkdown(beforeDiv), after: htmlToMarkdown(afterDiv) };
  } catch {
    const all = htmlToMarkdown(el);
    return { before: all, after: "" };
  }
}

export function MarkdownPreview({
  content,
  mode,
  onChange,
  settings,
  tabId,
  tabPath,
}: {
  content: string;
  mode: PreviewMode;
  onChange?: (content: string) => void;
  settings: EditorSettings;
  tabId?: string;
  tabPath?: string;
}) {
  const strictLineBreaks = settings.markdownStrictLineBreaks;
  const blocks = useMemo(
    () => parseMarkdown(content, { strictLineBreaks }),
    [content, strictLineBreaks],
  );
  const canEdit = mode === "read" && !!onChange;
  const allowRemoteImages = settings.markdownRemoteImages;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef(content);
  contentRef.current = content;
  const composingRef = useRef(false);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;

  const [editing, setEditing] = useState<EditTarget | null>(null);
  const editingRef = useRef<EditTarget | null>(null);
  editingRef.current = editing;
  const [activeBlock, setActiveBlock] = useState<number | null>(null);
  const [toolbar, setToolbar] = useState<{ x: number; y: number } | null>(null);
  const [slash, setSlash] = useState<{ query: string; index: number; x: number; y: number } | null>(null);
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const [headingHistory, setHeadingHistory] = useState<number[]>([]);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; href: string; absPath: string } | null>(null);
  const [tableHover, setTableHover] = useState<{ index: number; row: number; col: number } | null>(null);
  const [copiedCode, setCopiedCode] = useState<number | null>(null);
  const [codeWrap, setCodeWrap] = useState(() => {
    try {
      return localStorage.getItem("pantala.mdCodeWrap") === "1";
    } catch {
      return false;
    }
  });
  const [tocWidth, setTocWidth] = useState(() => {
    try {
      const raw = Number(localStorage.getItem("pantala.mdTocWidth"));
      if (Number.isFinite(raw) && raw >= 120 && raw <= 360) return raw;
    } catch {
      // ignore
    }
    return 200;
  });
  const [tocPinned, setTocPinned] = useState(() => {
    try {
      return localStorage.getItem("pantala.mdTocPinned") !== "0";
    } catch {
      return true;
    }
  });
  const tocDragRef = useRef<{ startX: number; startW: number } | null>(null);
  const previewKey = scrollKey(tabId, mode);

  // Restore / persist reading position per tab (focus mode re-open restores it).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = markdownScrollTops.get(previewKey) ?? 0;
    el.scrollTop = saved;
    const onScroll = () => {
      markdownScrollTops.set(previewKey, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      onScroll();
      el.removeEventListener("scroll", onScroll);
    };
  }, [previewKey]);

  const commitContent = useCallback(
    (next: string) => {
      contentRef.current = next;
      onChange?.(next);
    },
    [onChange],
  );

  const freshBlocks = useCallback(
    () => parseMarkdown(contentRef.current, { strictLineBreaks }),
    [strictLineBreaks],
  );

  const replaceBlockRaw = useCallback(
    (index: number, raw: string, blockOverride?: MarkdownBlock) => {
      const current = contentRef.current.replace(/\r\n?/g, "\n");
      const block = blockOverride ?? parseMarkdown(current, { strictLineBreaks })[index];
      if (!block) return;
      const lines = current.split("\n");
      const next = [
        ...lines.slice(0, block.startLine - 1),
        ...raw.split("\n"),
        ...lines.slice(block.endLine),
      ];
      commitContent(next.join("\n"));
    },
    [commitContent, strictLineBreaks],
  );

  const removeBlock = useCallback(
    (index: number, blockOverride?: MarkdownBlock) => {
      const current = contentRef.current.replace(/\r\n?/g, "\n");
      const block = blockOverride ?? parseMarkdown(current, { strictLineBreaks })[index];
      if (!block) return;
      const lines = current.split("\n");
      const next = [...lines.slice(0, block.startLine - 1), ...lines.slice(block.endLine)];
      commitContent(next.join("\n").replace(/^\n+/, ""));
    },
    [commitContent, strictLineBreaks],
  );

  const insertBlockAt = useCallback(
    (index: number, raw: string) => {
      const list = freshBlocks();
      const block = list[index];
      const current = contentRef.current.replace(/\r\n?/g, "\n");
      const lines = current.split("\n");
      if (!block) {
        const trimmed = current.replace(/\n+$/, "");
        commitContent(`${trimmed}${trimmed ? "\n\n" : ""}${raw}`);
        return;
      }
      const next = [
        ...lines.slice(0, block.endLine),
        "",
        ...raw.split("\n"),
        ...lines.slice(block.endLine),
      ];
      commitContent(next.join("\n"));
    },
    [commitContent, freshBlocks],
  );

  const applyEditMarkdown = useCallback(
    (target: EditTarget, markdownText: string) => {
      const list = parseMarkdown(contentRef.current, { strictLineBreaks });
      const block = list[target.index];
      if (!block) {
        if (target.kind === "inline" && target.index >= list.length) {
          const current = contentRef.current.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
          commitContent(`${current}${current ? "\n\n" : ""}${markdownText}`);
        }
        return;
      }
      if (target.kind === "inline") {
        if (block.type === "heading") {
          replaceBlockRaw(target.index, `${"#".repeat(block.level)} ${markdownText}`, block);
        } else {
          replaceBlockRaw(target.index, markdownText, block);
        }
        return;
      }
      if (target.kind === "listItem" && block.type === "list") {
        replaceBlockRaw(target.index, listItemRaw(block, target.item, markdownText), block);
        return;
      }
      if (target.kind === "quote") {
        const raw = markdownText
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n");
        replaceBlockRaw(target.index, raw, block);
        return;
      }
      if (target.kind === "tableCell" && block.type === "table") {
        const headers = [...block.headers];
        const rows = block.rows.map((row) => [...row]);
        if (target.row < 0) headers[target.col] = markdownText;
        else if (rows[target.row]) rows[target.row][target.col] = markdownText;
        else headers[target.col] = markdownText;
        replaceBlockRaw(target.index, tableRaw(headers, block.aligns, rows), block);
      }
    },
    [strictLineBreaks, replaceBlockRaw],
  );

  const applyCodeMarkdown = useCallback(
    (index: number, lang: string, code: string) => {
      replaceBlockRaw(index, "```" + lang + "\n" + code + "\n```");
    },
    [replaceBlockRaw],
  );

  const syncElement = useCallback(
    (el: HTMLElement, target: EditTarget) => {
      if (composingRef.current) return;
      applyEditMarkdown(target, htmlToMarkdown(el));
    },
    [applyEditMarkdown],
  );

  const startEditing = useCallback(
    (target: EditTarget) => {
      if (!canEdit) return;
      setSlash(null);
      setEditing(target);
      setActiveBlock(target.index);
      if (settings.markdownTypewriterMode) {
        requestAnimationFrame(() => {
          scrollRef.current
            ?.querySelector(`[data-block-index="${target.index}"]`)
            ?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
      }
    },
    [canEdit, settings.markdownTypewriterMode],
  );

  // Typewriter mode keeps the active block vertically centered.
  useEffect(() => {
    if (mode !== "read" || !settings.markdownTypewriterMode || activeBlock === null) return;
    const el = scrollRef.current?.querySelector(`[data-block-index="${activeBlock}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeBlock, mode, settings.markdownTypewriterMode]);

  // Floating format toolbar follows the current selection inside focus editing.
  useEffect(() => {
    if (!settings.markdownFormatToolbar || mode !== "read" || !editing) {
      setToolbar(null);
      return;
    }
    const update = () => {
      const sel = window.getSelection();
      const root = rootRef.current;
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !root) {
        setToolbar(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const anchorNode = range.commonAncestorContainer;
      const anchorEl = anchorNode instanceof HTMLElement ? anchorNode : anchorNode.parentElement;
      if (!anchorEl || !root.contains(anchorEl) || !anchorEl.closest("[data-markdown-editable]")) {
        setToolbar(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      setToolbar({
        x: rect.left - rootRect.left + rect.width / 2,
        y: Math.max(6, rect.top - rootRect.top - 38),
      });
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [editing, mode, settings.markdownFormatToolbar]);

  // Close the local-link context menu on outside interaction.
  useEffect(() => {
    if (!linkMenu) return;
    const close = () => setLinkMenu(null);
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("scroll", close, true);
    };
  }, [linkMenu]);

  const scrollToBlock = useCallback(
    (index: number, smooth = true) => {
      const el = scrollRef.current?.querySelector(`[data-block-index="${index}"]`);
      el?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
      setActiveBlock(index);
    },
    [],
  );

  const jumpToAnchor = useCallback(
    (anchor: string) => {
      const decoded = decodeURIComponent(anchor).trim().toLowerCase();
      const slug = (text: string) =>
        text
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s-]/gu, "")
          .trim()
          .replace(/\s+/g, "-");
      const list = blocksRef.current;
      let target = -1;
      for (let i = 0; i < list.length; i += 1) {
        const block = list[i];
        if (block.type === "heading" && (slug(block.text) === decoded || block.text.toLowerCase() === decoded)) {
          target = i;
          break;
        }
      }
      if (target < 0) return;
      setHeadingHistory((prev) => [...prev.slice(-19), activeBlock ?? 0]);
      scrollToBlock(target);
    },
    [activeBlock, scrollToBlock],
  );

  const goBackHeading = useCallback(() => {
    setHeadingHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      scrollToBlock(last);
      return prev.slice(0, -1);
    });
  }, [scrollToBlock]);

  const handleLinkClick = useCallback(
    (href: string, _event: React.MouseEvent) => {
      if (href.startsWith("#")) {
        jumpToAnchor(href.slice(1));
        return;
      }
      if (isExternalHttp(href) || /^mailto:/i.test(href)) {
        void openExternalUrl(href).catch((err) => {
          notify.error("无法打开链接", { description: formatError(err) });
        });
        return;
      }
      if (tabPath) {
        const abs = resolveRelativePath(dirnameOf(tabPath), href);
        void useWorkspace.getState().openFile(abs).catch(() => {});
      }
    },
    [jumpToAnchor, tabPath],
  );

  const handleLinkContext = useCallback(
    (href: string, event: React.MouseEvent) => {
      if (!tabPath) return;
      const absPath = resolveRelativePath(dirnameOf(tabPath), href);
      setLinkMenu({
        x: event.clientX,
        y: event.clientY,
        href,
        absPath,
      });
    },
    [tabPath],
  );

  const renderOpts: RenderOptions = useMemo(
    () => ({
      allowRemoteImages,
      tabPath,
      onLinkClick: handleLinkClick,
      onLinkContext: handleLinkContext,
    }),
    [allowRemoteImages, tabPath, handleLinkClick, handleLinkContext],
  );

  // Heading numbering (1, 1.1, 1.2, 2 ...).
  const headingNumbers = useMemo(() => {
    const map = new Map<number, string>();
    if (!settings.markdownHeadingNumbers) return map;
    const counters = [0, 0, 0, 0, 0, 0];
    blocks.forEach((block, index) => {
      if (block.type !== "heading") return;
      const level = Math.max(1, Math.min(6, block.level));
      counters[level - 1] += 1;
      for (let i = level; i < 6; i += 1) counters[i] = 0;
      map.set(index, counters.slice(0, level).join("."));
    });
    return map;
  }, [blocks, settings.markdownHeadingNumbers]);

  const headings = useMemo(
    () =>
      blocks
        .map((block, index) => ({ block, index }))
        .filter((item): item is { block: Extract<MarkdownBlock, { type: "heading" }>; index: number } => item.block.type === "heading"),
    [blocks],
  );

  // --- Focus editing helpers -------------------------------------------------

  const handleEditableInput = useCallback(
    (el: HTMLElement, target: EditTarget) => {
      if (composingRef.current) return;
      syncElement(el, target);
      // Slash menu detection (line start or after whitespace).
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
        setSlash(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(el);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      const beforeText = beforeRange.toString();
      const match = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(beforeText);
      if (!match) {
        setSlash(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const rootRect = rootRef.current?.getBoundingClientRect();
      if (!rootRect) return;
      setSlash((prev) => ({
        query: match[1],
        index: Math.min(prev?.query === match[1] ? prev.index : 0, Math.max(0, filterSlashCommands(match[1]).length - 1)),
        x: Math.max(8, rect.left - rootRect.left),
        y: rect.bottom - rootRect.top + 6,
      }));
    },
    [syncElement],
  );

  const updateSlashAfterCaret = useCallback((el: HTMLElement) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setSlash(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(el);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const match = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(beforeRange.toString());
    if (!match) {
      setSlash(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (!rootRect) return;
    setSlash({ query: match[1], index: 0, x: Math.max(8, rect.left - rootRect.left), y: rect.bottom - rootRect.top + 6 });
  }, []);

  const handleEnter = useCallback(
    (el: HTMLElement, target: EditTarget) => {
      if (target.kind === "inline" && target.index === -1) return;
      const list = parseMarkdown(contentRef.current, { strictLineBreaks });
      const block = list[target.index];
      if (!block) {
        if (target.kind === "inline") {
          // Keep editing the same virtual paragraph slot; empty blocks are not
          // represented in Markdown source until the user types something.
          setEditing({ kind: "inline", index: list.length });
          setActiveBlock(list.length);
        }
        return;
      }
      const { before, after } = splitEditableAtCaret(el);
      if (target.kind === "inline") {
        const beforeRaw =
          block.type === "heading"
            ? `${"#".repeat(block.level)} ${before}`
            : before;
        const afterRaw = after;
        replaceBlockRaw(target.index, `${beforeRaw}\n\n${afterRaw}`, block);
        setEditing({ kind: "inline", index: target.index + 1 });
        setActiveBlock(target.index + 1);
        return;
      }
      if (target.kind === "listItem" && block.type === "list") {
        const items = block.items.map((item, idx) =>
          idx === target.item ? { ...item, text: before } : item,
        );
        const baseItem = block.items[target.item];
        items.splice(target.item + 1, 0, { text: after, checked: baseItem.checked });
        const raw = items
          .map((item, idx) => {
            const value = item.text.replace(/\n/g, "\n  ");
            if (item.checked !== null) return `- [${item.checked ? "x" : " "}] ${value}`;
            return `${block.ordered ? `${block.start + idx}. ` : "- "}${value}`;
          })
          .join("\n");
        replaceBlockRaw(target.index, raw, block);
        setEditing({ kind: "listItem", index: target.index, item: target.item + 1 });
        return;
      }
      if (target.kind === "quote") {
        const quoteRaw = (text: string) =>
          text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n");
        replaceBlockRaw(
          target.index,
          `${quoteRaw(before)}\n\n${quoteRaw(after)}`,
          block,
        );
        setEditing({ kind: "inline", index: target.index + 1 });
      }
    },
    [replaceBlockRaw, strictLineBreaks],
  );

  const handleBackspaceMerge = useCallback(
    (target: EditTarget): boolean => {
      const list = parseMarkdown(contentRef.current, { strictLineBreaks });
      const block = list[target.index];
      if (!block) return false;
      if (target.kind === "listItem" && block.type === "list") {
        if (target.item > 0) {
          const items = block.items.map((item) => ({ ...item }));
          items[target.item - 1].text = `${items[target.item - 1].text}${items[target.item].text}`;
          items.splice(target.item, 1);
          const raw = items
            .map((item, idx) => {
              const value = item.text.replace(/\n/g, "\n  ");
              if (item.checked !== null) return `- [${item.checked ? "x" : " "}] ${value}`;
              return `${block.ordered ? `${block.start + idx}. ` : "- "}${value}`;
            })
            .join("\n");
          replaceBlockRaw(target.index, raw, block);
          setEditing({ kind: "listItem", index: target.index, item: target.item - 1 });
          return true;
        }
        if (block.items.length === 1 && block.items[0].text === "") {
          removeBlock(target.index, block);
          setEditing(null);
          return true;
        }
        return false;
      }
      if (target.kind !== "inline" || target.index === 0) return false;
      const prev = list[target.index - 1];
      const currentText = htmlToMarkdown(document.activeElement as HTMLElement);
      if (prev.type === "paragraph") {
        const current = contentRef.current.replace(/\r\n?/g, "\n");
        const lines = current.split("\n");
        const merged = [
          ...lines.slice(0, prev.startLine - 1),
          `${prev.text}${currentText}`,
          ...lines.slice(block.endLine),
        ];
        commitContent(merged.join("\n"));
        setEditing({ kind: "inline", index: target.index - 1 });
        setActiveBlock(target.index - 1);
        return true;
      }
      if (prev.type === "heading") {
        const current = contentRef.current.replace(/\r\n?/g, "\n");
        const lines = current.split("\n");
        const merged = [
          ...lines.slice(0, prev.startLine - 1),
          `${"#".repeat(prev.level)} ${prev.text}${currentText}`,
          ...lines.slice(block.endLine),
        ];
        commitContent(merged.join("\n"));
        setEditing({ kind: "inline", index: target.index - 1 });
        setActiveBlock(target.index - 1);
        return true;
      }
      return false;
    },
    [commitContent, removeBlock, replaceBlockRaw, strictLineBreaks],
  );

  const transformActiveBlock = useCallback(
    (index: number, commandId: string) => {
      const list = parseMarkdown(contentRef.current, { strictLineBreaks });
      const block = list[index];
      if (!block) return;
      const lines = block.raw.split("\n");
      const strip = (line: string) =>
        line
          .replace(/^ {0,3}(?:#{1,6}[ \t]+)?/, "")
          .replace(/^ {0,3}> ?/, "")
          .replace(/^\s*(?:[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "");
      let nextLines: string[] | null = null;
      if (commandId.startsWith("markdown.h") || commandId === "markdown.paragraph") {
        const level = commandId === "markdown.paragraph" ? 0 : Number(commandId.replace("markdown.h", ""));
        nextLines = lines.map((line) => {
          const body = strip(line);
          return level === 0 ? body : `${"#".repeat(level)} ${body}`;
        });
      } else if (commandId === "markdown.quote") {
        const allQuoted = lines.every((line) => /^ {0,3}> ?/.test(line));
        nextLines = lines.map((line) => (allQuoted ? strip(line) : `> ${strip(line)}`));
      } else if (commandId === "markdown.ul" || commandId === "markdown.ol" || commandId === "markdown.task") {
        const patterns: Record<string, RegExp> = {
          "markdown.ul": /^\s*[-+*]\s+(?!\[[ xX]\])/,
          "markdown.ol": /^\s*\d+[.)]\s+/,
          "markdown.task": /^\s*[-+*]\s+\[[ xX]\]\s+/,
        };
        const re = patterns[commandId];
        const all = lines.every((line) => re.test(line));
        nextLines = lines.map((line, idx) => {
          const body = strip(line);
          if (all) return body;
          if (commandId === "markdown.ul") return `- ${body}`;
          if (commandId === "markdown.ol") return `${idx + 1}. ${body}`;
          return `- [ ] ${body}`;
        });
      }
      if (nextLines) {
        replaceBlockRaw(index, nextLines.join("\n"), block);
        setEditing(null);
        setActiveBlock(index);
      }
    },
    [replaceBlockRaw, strictLineBreaks],
  );

  const runFocusCommand = useCallback(
    (commandId: string, target: EditTarget | null) => {
      if (runMarkdownWorkspaceCommand(commandId)) return true;
      if (!isMarkdownWritingCommand(commandId)) return false;
      const activeIndex = target?.index ?? activeBlock;
      const editableEl = document.activeElement;
      const inEditable =
        editableEl instanceof HTMLElement && !!editableEl.closest("[data-markdown-editable]");

      const inlineLike =
        commandId === "markdown.bold" ||
        commandId === "markdown.italic" ||
        commandId === "markdown.inlineCode" ||
        commandId === "markdown.strikethrough" ||
        commandId === "markdown.link";

      if (inlineLike) {
        if (inEditable) {
          if (commandId === "markdown.bold") document.execCommand("bold");
          else if (commandId === "markdown.italic") document.execCommand("italic");
          else if (commandId === "markdown.strikethrough") document.execCommand("strikeThrough");
          else if (commandId === "markdown.link") {
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed) {
              document.execCommand("createLink", false, "https://");
            } else {
              insertTextAtCaret("[链接文字](https://)");
              moveCaretBackward(3);
            }
          } else if (commandId === "markdown.inlineCode") wrapSelectionWithTag("code");
          // Trigger a sync after the DOM mutation.
          if (target) {
            const el = document.activeElement;
            if (el instanceof HTMLElement && el.closest("[data-markdown-editable]")) {
              syncElement(el, target);
            }
          }
          return true;
        }
        if (activeIndex != null) {
          const list = parseMarkdown(contentRef.current, { strictLineBreaks });
          const block = list[activeIndex];
          if (block && (block.type === "heading" || block.type === "paragraph")) {
            const text = block.type === "heading" ? block.text : block.text;
            const wrap: Record<string, [string, string]> = {
              "markdown.bold": ["**", "**"],
              "markdown.italic": ["*", "*"],
              "markdown.inlineCode": ["`", "`"],
              "markdown.strikethrough": ["~~", "~~"],
              "markdown.link": ["[", "](https://)"],
            };
            const [before, after] = wrap[commandId] ?? ["", ""];
            if (before) {
              const nextText = `${before}${text}${after}`;
              replaceBlockRaw(
                activeIndex,
                block.type === "heading"
                  ? `${"#".repeat(block.level)} ${nextText}`
                  : nextText,
                block,
              );
            }
            return true;
          }
        }
        return false;
      }

      if (
        commandId === "markdown.table" ||
        commandId === "markdown.codeBlock" ||
        commandId === "markdown.mathBlock" ||
        commandId === "markdown.image"
      ) {
        const snippet =
          commandId === "markdown.table"
            ? "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |"
            : commandId === "markdown.codeBlock"
              ? "```\n代码\n```"
              : commandId === "markdown.mathBlock"
                ? "$$\nE = mc^2\n$$"
                : "![图片说明](path)";
        if (activeIndex != null) {
          insertBlockAt(activeIndex, snippet);
          setActiveBlock(activeIndex + 1);
        } else {
          const current = contentRef.current.replace(/\n+$/, "");
          commitContent(`${current}${current ? "\n\n" : ""}${snippet}`);
        }
        setEditing(null);
        return true;
      }

      if (activeIndex != null) {
        transformActiveBlock(activeIndex, commandId);
        return true;
      }
      return false;
    },
    [
      activeBlock,
      commitContent,
      insertBlockAt,
      replaceBlockRaw,
      strictLineBreaks,
      syncElement,
      transformActiveBlock,
    ],
  );

  const chooseFocusSlash = useCallback(
    (item: SlashCommand) => {
      const slashState = slashRef.current;
      const target = editingRef.current;
      setSlash(null);
      if (!slashState || !target) return;
      const blockLevel =
        item.insert.includes("\n") ||
        /^(?:#{1,6}\s|>\s|[-*+]\s|\d+[.)]\s|---|\$\$|\|)/.test(item.insert);
      if (blockLevel) {
        const list = parseMarkdown(contentRef.current, { strictLineBreaks });
        const block = list[target.index];
        setEditing(null);
        if (target.kind === "inline" && block && (block.type === "paragraph" || block.type === "heading")) {
          replaceBlockRaw(target.index, item.insert, block);
          setActiveBlock(target.index);
        } else if (target.kind === "listItem") {
          insertBlockAt(target.index, item.insert);
          setActiveBlock(target.index + 1);
        } else if (target.kind === "quote") {
          replaceBlockRaw(target.index, item.insert, block);
        } else {
          insertBlockAt(target.index, item.insert);
        }
        return;
      }
      deleteCharsBeforeCaret(slashState.query.length + 1);
      insertTextAtCaret(item.insert);
      const cursor = item.cursor ?? item.insert.length;
      const back = Math.max(0, item.insert.length - cursor);
      if (back > 0) moveCaretBackward(back);
      const el = document.activeElement;
      if (el instanceof HTMLElement && el.closest("[data-markdown-editable]")) {
        syncElement(el, target);
      }
    },
    [insertBlockAt, replaceBlockRaw, strictLineBreaks, syncElement],
  );

  const handleEditableKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>, el: HTMLElement, target: EditTarget) => {
      if (e.nativeEvent.isComposing) return;
      const slashState = slashRef.current;
      if (slashState) {
        const items = filterSlashCommands(slashState.query);
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          setSlash({ ...slashState, index: (slashState.index + 1) % Math.max(1, items.length) });
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          setSlash({ ...slashState, index: (slashState.index - 1 + Math.max(1, items.length)) % Math.max(1, items.length) });
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          const item = items[slashState.index] ?? items[0];
          if (item) chooseFocusSlash(item);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setSlash(null);
          return;
        }
      }
      const commandId = markdownCommandForEvent(e.nativeEvent);
      if (commandId) {
        e.preventDefault();
        e.stopPropagation();
        runFocusCommand(commandId, target);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (target.kind === "inline" || target.kind === "listItem" || target.kind === "quote") {
          e.preventDefault();
          e.stopPropagation();
          handleEnter(el, target);
        }
        return;
      }
      if (e.key === "Backspace" && isCaretAtStart(el)) {
        if (handleBackspaceMerge(target)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === "Tab" && target.kind === "listItem" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        insertTextAtCaret("  ");
        syncElement(el, target);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setEditing(null);
        setSlash(null);
        setToolbar(null);
      }
    },
    [chooseFocusSlash, handleBackspaceMerge, handleEnter, runFocusCommand, syncElement],
  );

  const handleToolbarAction = useCallback(
    (action: "bold" | "italic" | "strike" | "code" | "mark" | "link") => {
      const target = editingRef.current;
      if (!target) return;
      const mapping: Record<string, string> = {
        bold: "markdown.bold",
        italic: "markdown.italic",
        strike: "markdown.strikethrough",
        code: "markdown.inlineCode",
        link: "markdown.link",
      };
      if (action === "mark") {
        wrapSelectionWithTag("mark");
        const el = document.activeElement;
        if (el instanceof HTMLElement && el.closest("[data-markdown-editable]")) {
          syncElement(el, target);
        }
        return;
      }
      runFocusCommand(mapping[action], target);
    },
    [runFocusCommand, syncElement],
  );

  // --- Paste images / drop files --------------------------------------------

  const insertBlockOrText = useCallback(
    (text: string) => {
      const target = editingRef.current;
      const el = document.activeElement;
      if (target && el instanceof HTMLElement && el.closest("[data-markdown-editable]")) {
        insertTextAtCaret(text);
        syncElement(el, target);
        return;
      }
      const activeIndex = activeBlock;
      if (activeIndex != null) insertBlockAt(activeIndex, text);
      else {
        const current = contentRef.current.replace(/\n+$/, "");
        commitContent(`${current}${current ? "\n\n" : ""}${text}`);
      }
    },
    [activeBlock, commitContent, insertBlockAt, syncElement],
  );

  const saveAndInsertImages = useCallback(
    async (files: File[]) => {
      if (!onChange || !tabPath) return;
      for (const file of files) {
        try {
          const dir = expandImageDirTemplate(settings.markdownImageDirTemplate, tabPath);
          const extFromType: Record<string, string> = {
            "image/png": "png",
            "image/jpeg": "jpg",
            "image/gif": "gif",
            "image/webp": "webp",
            "image/svg+xml": "svg",
          };
          const ext =
            extFromType[file.type] ??
            (file.name.split(".").pop()?.toLowerCase() || "png");
          const name = `image-${Date.now()}.${ext}`;
          const sep = dir.includes("\\") ? "\\" : "/";
          const absPath = `${dir.replace(/[\\/]+$/, "")}${sep}${name}`;
          const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
          await writeBinaryFile(absPath, bytes);
          const rel = relativePathBetween(dirnameOf(tabPath), absPath);
          insertBlockOrText(`![${file.name || name}](${rel})`);
        } catch (err) {
          notify.error("粘贴图片失败", { description: formatError(err) });
        }
      }
    },
    [insertBlockOrText, onChange, settings.markdownImageDirTemplate, tabPath],
  );

  const handlePaste = useCallback(
    (e: ReactClipboardEvent<HTMLDivElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void saveAndInsertImages(files);
        return;
      }
      if (canEdit && editingRef.current) {
        const text = e.clipboardData.getData("text/plain");
        if (text) {
          e.preventDefault();
          e.stopPropagation();
          insertTextAtCaret(text);
          const el = document.activeElement;
          if (el instanceof HTMLElement && editingRef.current) {
            syncElement(el, editingRef.current);
          }
        }
      }
    },
    [canEdit, saveAndInsertImages, syncElement],
  );

  // --- Table operations ------------------------------------------------------

  const updateTableAt = useCallback(
    (
      index: number,
      fn: (table: { headers: string[]; aligns: MarkdownAlign[]; rows: string[][] }) => {
        headers: string[];
        aligns: MarkdownAlign[];
        rows: string[][];
      } | null,
    ) => {
      const list = parseMarkdown(contentRef.current, { strictLineBreaks });
      const block = list[index];
      if (!block || block.type !== "table") return;
      const next = fn({
        headers: [...block.headers],
        aligns: [...block.aligns],
        rows: block.rows.map((row) => [...row]),
      });
      if (!next) {
        removeBlock(index, block);
        setEditing(null);
        return;
      }
      replaceBlockRaw(index, tableRaw(next.headers, next.aligns, next.rows), block);
    },
    [removeBlock, replaceBlockRaw, strictLineBreaks],
  );

  // --- Rendering blocks ------------------------------------------------------

  const renderBlockBody = (block: MarkdownBlock, index: number, keyPrefix: string): ReactNode => {
    switch (block.type) {
      case "frontmatter": {
        if (settings.markdownFrontMatterVertical) {
          return (
            <div className="md-frontmatter" data-testid="markdown-frontmatter">
              {parseFrontMatter(block.text).map((row, idx) => (
                <div key={idx} className="md-frontmatter-row">
                  <span className="md-frontmatter-key">{row.key}</span>
                  <span className="md-frontmatter-value">{row.value}</span>
                </div>
              ))}
            </div>
          );
        }
        return <pre className="md-frontmatter-raw">{block.raw}</pre>;
      }
      case "math":
        return <MarkdownMath formula={block.formula} display />;
      case "heading": {
        const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        const number = headingNumbers.get(index);
        const isEditing = editing?.kind === "inline" && editing.index === index;
        if (isEditing && canEdit) {
          return (
            <InlineEditable
              key={`edit-inline-${index}`}
              tag={Tag}
              initialHtml={inlineToHtml(block.text, allowRemoteImages)}
              className={`md-heading md-h${block.level}`}
              ariaLabel={`编辑标题（源码第 ${block.startLine} 行）`}
              testId="markdown-heading-editable"
              onInput={(el) => handleEditableInput(el, { kind: "inline", index })}
              onKeyDown={(e, el) => handleEditableKeyDown(e, el, { kind: "inline", index })}
              onKeyUp={(el) => updateSlashAfterCaret(el)}
              onFocus={() => setActiveBlock(index)}
            />
          );
        }
        return (
          <Tag className={`md-heading md-h${block.level}`} data-md-heading="true">
            {number && <span className="md-heading-number">{number} </span>}
            {renderInline(parseInline(block.text, strictLineBreaks), keyPrefix, renderOpts)}
          </Tag>
        );
      }
      case "paragraph": {
        const isEditing = editing?.kind === "inline" && editing.index === index;
        if (isEditing && canEdit) {
          return (
            <InlineEditable
              key={`edit-inline-${index}`}
              tag="p"
              initialHtml={inlineToHtml(block.text, allowRemoteImages)}
              className="md-paragraph"
              ariaLabel={`编辑段落（源码第 ${block.startLine} 行）`}
              testId="markdown-paragraph-editable"
              onInput={(el) => handleEditableInput(el, { kind: "inline", index })}
              onKeyDown={(e, el) => handleEditableKeyDown(e, el, { kind: "inline", index })}
              onKeyUp={(el) => updateSlashAfterCaret(el)}
              onFocus={() => setActiveBlock(index)}
            />
          );
        }
        return (
          <p className="md-paragraph">
            {renderInline(parseInline(block.text, strictLineBreaks), keyPrefix, renderOpts)}
          </p>
        );
      }
      case "code": {
        if (block.lang.toLowerCase() === "mermaid" && mode === "split") {
          return <MarkdownMermaid code={block.code} />;
        }
        if (block.lang.toLowerCase() === "mermaid" && mode === "read" && editing?.kind !== "code") {
          return <MarkdownMermaid code={block.code} />;
        }
        const isEditing = editing?.kind === "code" && editing.index === index;
        return (
          <div className="md-code-block" data-lang={block.lang || "text"}>
            <div className="md-code-head">
              <span>{block.lang || "code"}</span>
              <div className="md-code-actions">
                <button
                  type="button"
                  className="md-mini-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyText(block.code)
                      .then(() => {
                        setCopiedCode(index);
                        window.setTimeout(() => {
                          setCopiedCode((cur) => (cur === index ? null : cur));
                        }, 1400);
                      })
                      .catch((err) => notify.error("复制失败", { description: formatError(err) }));
                  }}
                >
                  {copiedCode === index ? "已复制" : "复制代码"}
                </button>
                <button
                  type="button"
                  className="md-mini-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCodeWrap((prev) => {
                      const next = !prev;
                      try {
                        localStorage.setItem("pantala.mdCodeWrap", next ? "1" : "0");
                      } catch {
                        // ignore
                      }
                      return next;
                    });
                  }}
                >
                  {codeWrap ? "横向滚动" : "自动换行"}
                </button>
              </div>
            </div>
            {isEditing && canEdit ? (
              <RawBlockEditor
                value={block.code}
                ariaLabel="编辑代码块"
                className="md-code-editor"
                onChange={(value) => applyCodeMarkdown(index, block.lang, value)}
                onExit={() => setEditing(null)}
              />
            ) : (
              <pre className={`md-code-pre ${codeWrap ? "md-code-pre-wrap" : ""}`}>
                <code>{block.code}</code>
              </pre>
            )}
          </div>
        );
      }
      case "blockquote": {
        const isEditing = editing?.kind === "quote" && editing.index === index;
        if (isEditing && canEdit) {
          return (
            <blockquote className="md-blockquote">
              <InlineEditable
                key={`edit-quote-${index}`}
                tag="div"
                initialHtml={inlineToHtml(quoteInner(block), allowRemoteImages)}
                className="md-quote-editor"
                ariaLabel={`编辑引用（源码第 ${block.startLine} 行）`}
                onInput={(el) => handleEditableInput(el, { kind: "quote", index })}
                onKeyDown={(e, el) => handleEditableKeyDown(e, el, { kind: "quote", index })}
                onKeyUp={(el) => updateSlashAfterCaret(el)}
                onFocus={() => setActiveBlock(index)}
              />
            </blockquote>
          );
        }
        const callout = parseCallout(block);
        if (callout) {
          const bodyBlocks = parseMarkdown(callout.body, { strictLineBreaks });
          return (
            <div className={`md-callout md-callout-${callout.type.toLowerCase()}`}>
              <div className="md-callout-title">
                {CALLOUT_LABELS[callout.type] ?? callout.type}
                {callout.title && callout.title !== CALLOUT_LABELS[callout.type]
                  ? `：${callout.title}`
                  : ""}
              </div>
              {bodyBlocks.map((child, idx) => (
                <div key={idx}>{renderBlockBody(child, -1, `${keyPrefix}-callout-${idx}`)}</div>
              ))}
            </div>
          );
        }
        return (
          <blockquote className="md-blockquote">
            {block.children.length === 0 ? (
              <p className="md-paragraph" />
            ) : (
              block.children.map((child, idx) => (
                <div key={idx}>{renderBlockBody(child, -1, `${keyPrefix}-bq-${idx}`)}</div>
              ))
            )}
          </blockquote>
        );
      }
      case "list": {
        const listItems = block.items.map((item, itemIdx) => {
          const isEditing = editing?.kind === "listItem" && editing.index === index && editing.item === itemIdx;
          return (
            <li key={itemIdx} className={item.checked !== null ? "md-task-item" : undefined}>
              {item.checked !== null && (
                <input
                  type="checkbox"
                  className="md-task-checkbox"
                  checked={item.checked}
                  disabled={!canEdit}
                  aria-label={item.checked ? "已完成" : "未完成"}
                  onChange={(e) => {
                    if (!canEdit) return;
                    const list = parseMarkdown(contentRef.current, { strictLineBreaks });
                    const fresh = list[index];
                    if (!fresh || fresh.type !== "list") return;
                    const items = fresh.items.map((entry) => ({ ...entry }));
                    items[itemIdx].checked = e.target.checked;
                    const raw = items
                      .map((entry, idx) => {
                        const value = entry.text.replace(/\n/g, "\n  ");
                        if (entry.checked !== null) return `- [${entry.checked ? "x" : " "}] ${value}`;
                        return `${fresh.ordered ? `${fresh.start + idx}. ` : "- "}${value}`;
                      })
                      .join("\n");
                    replaceBlockRaw(index, raw, fresh);
                  }}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
              {isEditing && canEdit ? (
                <InlineEditable
                  key={`edit-list-${index}-${itemIdx}`}
                  tag="span"
                  initialHtml={inlineToHtml(item.text, allowRemoteImages)}
                  className="md-list-item-editable"
                  ariaLabel={`编辑列表项（源码第 ${block.startLine} 行）`}
                  onInput={(el) => handleEditableInput(el, { kind: "listItem", index, item: itemIdx })}
                  onKeyDown={(e, el) =>
                    handleEditableKeyDown(e, el, { kind: "listItem", index, item: itemIdx })
                  }
                  onKeyUp={(el) => updateSlashAfterCaret(el)}
                  onFocus={() => setActiveBlock(index)}
                />
              ) : (
                <span>{renderInline(parseInline(item.text, strictLineBreaks), `${keyPrefix}-li${itemIdx}`, renderOpts)}</span>
              )}
            </li>
          );
        });
        return block.ordered ? (
          <ol className="md-list md-ol" start={block.start}>
            {listItems}
          </ol>
        ) : (
          <ul className="md-list md-ul">{listItems}</ul>
        );
      }
      case "table": {
        const hover = tableHover?.index === index ? tableHover : null;
        return (
          <div className="md-table-wrap group md-table-wrap-fit">
            {canEdit && index >= 0 && (
              <div className="md-table-toolbar" data-testid="markdown-table-toolbar">
                <button
                  type="button"
                  className="md-mini-btn"
                  title="在选中行下方插入一行"
                  onClick={(e) => {
                    e.stopPropagation();
                    const row = hover?.row ?? block.rows.length - 1;
                    updateTableAt(index, (t) => {
                      t.rows.splice(row + 1, 0, t.headers.map(() => ""));
                      return t;
                    });
                  }}
                >
                  ＋行
                </button>
                <button
                  type="button"
                  className="md-mini-btn"
                  title="删除选中行"
                  disabled={block.rows.length === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    const row = hover?.row ?? block.rows.length - 1;
                    updateTableAt(index, (t) => {
                      if (t.rows.length > 0) t.rows.splice(Math.min(row, t.rows.length - 1), 1);
                      return t;
                    });
                  }}
                >
                  －行
                </button>
                <button
                  type="button"
                  className="md-mini-btn"
                  title="在选中列右侧插入一列"
                  onClick={(e) => {
                    e.stopPropagation();
                    const col = hover?.col ?? block.headers.length - 1;
                    updateTableAt(index, (t) => {
                      t.headers.splice(col + 1, 0, "新列");
                      t.aligns.splice(col + 1, 0, null);
                      t.rows.forEach((r) => r.splice(col + 1, 0, ""));
                      return t;
                    });
                  }}
                >
                  ＋列
                </button>
                <button
                  type="button"
                  className="md-mini-btn"
                  title="删除选中列"
                  disabled={block.headers.length <= 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    const col = hover?.col ?? block.headers.length - 1;
                    updateTableAt(index, (t) => {
                      if (t.headers.length > 1) {
                        t.headers.splice(col, 1);
                        t.aligns.splice(col, 1);
                        t.rows.forEach((r) => r.splice(col, 1));
                      }
                      return t;
                    });
                  }}
                >
                  －列
                </button>
                <button
                  type="button"
                  className="md-mini-btn md-mini-danger"
                  title="删除整个表格"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateTableAt(index, () => null);
                  }}
                >
                  删除表格
                </button>
              </div>
            )}
            <table className={`md-table ${settings.markdownTableFit ? "md-table-fit" : ""}`}>
              <thead>
                <tr>
                  {block.headers.map((cell, colIdx) => {
                    const isEditing =
                      editing?.kind === "tableCell" &&
                      editing.index === index &&
                      editing.row < 0 &&
                      editing.col === colIdx;
                    return (
                      <th
                        key={colIdx}
                        style={alignStyle(block.aligns[colIdx] ?? null)}
                        onMouseEnter={() => setTableHover({ index, row: -1, col: colIdx })}
                        onClick={(e) => {
                          if (!canEdit || isEditing) return;
                          e.stopPropagation();
                          startEditing({ kind: "tableCell", index, row: -1, col: colIdx });
                        }}
                      >
                        {isEditing && canEdit ? (
                          <InlineEditable
                            key={`edit-cell-${index}-h-${colIdx}`}
                            tag="div"
                            initialHtml={inlineToHtml(cell, allowRemoteImages)}
                            className="md-cell-editable"
                            ariaLabel="编辑表头单元格"
                            onInput={(el) =>
                              handleEditableInput(el, { kind: "tableCell", index, row: -1, col: colIdx })
                            }
                            onKeyDown={(e, el) =>
                              handleEditableKeyDown(e, el, {
                                kind: "tableCell",
                                index,
                                row: -1,
                                col: colIdx,
                              })
                            }
                            onKeyUp={(el) => updateSlashAfterCaret(el)}
                          />
                        ) : (
                          renderInline(parseInline(cell, strictLineBreaks), `${keyPrefix}-th${colIdx}`, renderOpts)
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIdx) => (
                  <tr key={rowIdx}>
                    {block.headers.map((_, colIdx) => {
                      const cell = row[colIdx] ?? "";
                      const isEditing =
                        editing?.kind === "tableCell" &&
                        editing.index === index &&
                        editing.row === rowIdx &&
                        editing.col === colIdx;
                      return (
                        <td
                          key={colIdx}
                          style={alignStyle(block.aligns[colIdx] ?? null)}
                          onMouseEnter={() => setTableHover({ index, row: rowIdx, col: colIdx })}
                          onClick={(e) => {
                            if (!canEdit || isEditing) return;
                            e.stopPropagation();
                            startEditing({ kind: "tableCell", index, row: rowIdx, col: colIdx });
                          }}
                        >
                          {isEditing && canEdit ? (
                            <InlineEditable
                              key={`edit-cell-${index}-${rowIdx}-${colIdx}`}
                              tag="div"
                              initialHtml={inlineToHtml(cell, allowRemoteImages)}
                              className="md-cell-editable"
                              ariaLabel="编辑单元格"
                              onInput={(el) =>
                                handleEditableInput(el, {
                                  kind: "tableCell",
                                  index,
                                  row: rowIdx,
                                  col: colIdx,
                                })
                              }
                              onKeyDown={(e, el) =>
                                handleEditableKeyDown(e, el, {
                                  kind: "tableCell",
                                  index,
                                  row: rowIdx,
                                  col: colIdx,
                                })
                              }
                              onKeyUp={(el) => updateSlashAfterCaret(el)}
                            />
                          ) : (
                            renderInline(
                              parseInline(cell, strictLineBreaks),
                              `${keyPrefix}-td${rowIdx}-${colIdx}`,
                              renderOpts,
                            )
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "hr":
        return <hr className="md-hr" />;
    }
  };

  const slashItems = slash ? filterSlashCommands(slash.query) : [];

  const docStyle = {
    "--md-font-size": `${settings.markdownFontSize}px`,
    "--md-font-family":
      settings.markdownFontFamily ||
      '"Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
  } as CSSProperties;

  const startTocDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    tocDragRef.current = { startX: e.clientX, startW: tocWidth };
    const onMove = (ev: PointerEvent) => {
      const drag = tocDragRef.current;
      if (!drag) return;
      const next = Math.max(120, Math.min(360, drag.startW + ev.clientX - drag.startX));
      setTocWidth(next);
    };
    const onUp = () => {
      tocDragRef.current = null;
      setTocWidth((w) => {
        try {
          localStorage.setItem("pantala.mdTocWidth", String(w));
        } catch {
          // ignore
        }
        return w;
      });
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const showToc = settings.markdownToc && headings.length > 0;

  return (
    <div
      ref={rootRef}
      className={`md-preview ${mode === "read" ? "md-preview-focus" : "md-preview-split"} md-width-${settings.markdownWidth}`}
      data-testid="markdown-preview"
      data-mode={mode}
      data-focus-mode={settings.markdownFocusMode ? "true" : "false"}
      data-typewriter={settings.markdownTypewriterMode ? "true" : "false"}
      style={docStyle}
      onPaste={handlePaste}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setEditing(null);
          setActiveBlock(null);
        }
      }}
    >
      {showToc && (
        <aside
          className={`md-toc ${tocPinned ? "md-toc-pinned" : "md-toc-auto"}`}
          style={{ width: tocWidth }}
          data-testid="markdown-toc"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="md-toc-head">
            <span>目录</span>
            <button
              type="button"
              className="md-mini-btn"
              onClick={() => {
                setTocPinned((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem("pantala.mdTocPinned", next ? "1" : "0");
                  } catch {
                    // ignore
                  }
                  return next;
                });
              }}
            >
              {tocPinned ? "取消钉住" : "钉住"}
            </button>
          </div>
          <div className="md-toc-list">
            {headings.map(({ block, index }) => (
              <button
                key={index}
                type="button"
                className="md-toc-item"
                style={{ paddingLeft: 8 + (block.level - 1) * 10 }}
                title={block.text}
                onClick={() => jumpToAnchor(block.text)}
              >
                {block.text || "（无标题）"}
              </button>
            ))}
          </div>
          <div
            className="md-toc-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整目录宽度"
            onPointerDown={startTocDrag}
          />
        </aside>
      )}
      <div
        ref={scrollRef}
        className="md-preview-scroll"
        data-testid="markdown-preview-scroll"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setEditing(null);
            setActiveBlock(null);
          }
        }}
      >
        <div
          className={`md-document ${mode === "split" ? "md-document-split" : ""} ${
            settings.markdownLineNumbers && mode === "read" ? "md-document-line-numbers" : ""
          }`}
        >
          {headingHistory.length > 0 && mode === "read" && (
            <button
              type="button"
              className="md-back-btn"
              data-testid="markdown-back"
              onClick={(e) => {
                e.stopPropagation();
                goBackHeading();
              }}
            >
              ← 后退
            </button>
          )}
          {blocks.length === 0 ? (
            <p className="md-empty">（空文档）</p>
          ) : (
            blocks.map((block, index) => {
              const isEditing = editing?.index === index;
              const dimmed =
                mode === "read" &&
                settings.markdownFocusMode &&
                activeBlock !== null &&
                activeBlock !== index;
              return (
                <div
                  key={`${block.startLine}-${block.type}-${index}`}
                  className={`md-block ${isEditing ? "md-block-editing" : ""} ${
                    dimmed ? "md-block-dimmed" : ""
                  } ${mode === "read" && canEdit ? "md-block-focus-editable" : ""}`}
                  data-testid="markdown-block"
                  data-block-index={index}
                  data-reveal={mode === "read" ? "true" : undefined}
                  data-editing={isEditing ? "true" : undefined}
                  data-md-type={block.type}
                  data-md-line={block.startLine}
                  data-md-source={block.raw}
                  onClick={(e) => {
                    if (!canEdit) return;
                    if (isEditing) return;
                    const target = e.target instanceof HTMLElement ? e.target : null;
                    if (target?.closest("a, button, input, textarea, .md-mermaid, .md-table-toolbar")) return;
                    setActiveBlock(index);
                    // Clicking text while a selection is being made should not switch blocks.
                    if (window.getSelection()?.toString()) return;
                    if (block.type === "heading" || block.type === "paragraph") {
                      startEditing({ kind: "inline", index });
                    } else if (block.type === "list") {
                      // Find the clicked <li> index.
                      const li = target?.closest("li");
                      const listEl = target?.closest("ul, ol");
                      if (li && listEl) {
                        const itemIdx = [...listEl.children].indexOf(li);
                        if (itemIdx >= 0) startEditing({ kind: "listItem", index, item: itemIdx });
                      }
                    } else if (block.type === "blockquote") {
                      startEditing({ kind: "quote", index });
                    } else if (block.type === "code") {
                      startEditing({ kind: "code", index });
                    } else if (block.type === "table") {
                      // Table cells start their own editing on click.
                      return;
                    } else {
                      startEditing({ kind: "raw", index });
                    }
                  }}
                >
                  {mode === "read" && settings.markdownLineNumbers && (
                    <span className="md-line-number" aria-hidden>
                      {block.startLine}
                    </span>
                  )}
                  {isEditing &&
                  (block.type === "hr" || block.type === "math" || block.type === "frontmatter") &&
                  canEdit ? (
                    <RawBlockEditor
                      value={block.raw}
                      ariaLabel="编辑块源码"
                      onChange={(value) => replaceBlockRaw(index, value, block)}
                      onExit={() => setEditing(null)}
                    />
                  ) : (
                    <div className="md-rendered">{renderBlockBody(block, index, `b${index}`)}</div>
                  )}
                </div>
              );
            })
          )}
          {canEdit && editing?.kind === "inline" && editing.index >= blocks.length && (
            <div
              key={`virtual-${editing.index}`}
              className="md-block md-block-editing"
              data-testid="markdown-block"
              data-block-index={editing.index}
              data-editing="true"
              data-md-type="paragraph"
              data-reveal="true"
            >
              <InlineEditable
                key={`edit-virtual-${editing.index}`}
                tag="p"
                initialHtml=""
                className="md-paragraph"
                ariaLabel="新段落"
                testId="markdown-paragraph-editable"
                onInput={(el) =>
                  handleEditableInput(el, { kind: "inline", index: editing.index })
                }
                onKeyDown={(e, el) =>
                  handleEditableKeyDown(e, el, { kind: "inline", index: editing.index })
                }
                onKeyUp={(el) => updateSlashAfterCaret(el)}
                onFocus={() => setActiveBlock(editing.index)}
              />
            </div>
          )}
        </div>
      </div>

      {toolbar && canEdit && settings.markdownFormatToolbar && (
        <div
          className="md-format-toolbar"
          data-testid="markdown-format-toolbar"
          style={{ left: toolbar.x, top: toolbar.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" title="粗体 (Ctrl+B)" onClick={() => handleToolbarAction("bold")}>
            <b>B</b>
          </button>
          <button type="button" title="斜体 (Ctrl+I)" onClick={() => handleToolbarAction("italic")}>
            <i>I</i>
          </button>
          <button type="button" title="删除线" onClick={() => handleToolbarAction("strike")}>
            <s>S</s>
          </button>
          <button type="button" title="行内代码" onClick={() => handleToolbarAction("code")}>
            {"</>"}
          </button>
          <button type="button" title="高亮" onClick={() => handleToolbarAction("mark")}>
            ==
          </button>
          <button type="button" title="链接 (Ctrl+K)" onClick={() => handleToolbarAction("link")}>
            链接
          </button>
        </div>
      )}

      {slash && slashItems.length > 0 && canEdit && (
        <div
          className="md-slash-menu"
          data-testid="markdown-slash-menu"
          style={{ left: slash.x, top: slash.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          {slashItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`md-slash-item ${idx === slash.index ? "md-slash-item-active" : ""}`}
              onMouseEnter={() => setSlash({ ...slash, index: idx })}
              onClick={() => chooseFocusSlash(item)}
            >
              <span className="md-slash-label">{item.label}</span>
              <span className="md-slash-hint">{item.hint}</span>
            </button>
          ))}
        </div>
      )}

      {linkMenu && (
        <div
          className="md-link-menu"
          data-testid="markdown-link-menu"
          style={{ left: linkMenu.x, top: linkMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              void copyText(linkMenu.absPath).then(() => {
                notify.info("已复制路径", { description: linkMenu.absPath });
                setLinkMenu(null);
              });
            }}
          >
            复制路径
          </button>
          <button
            type="button"
            onClick={() => {
              void useWorkspace.getState().openFile(linkMenu.absPath).catch(() => {});
              setLinkMenu(null);
            }}
          >
            打开
          </button>
          <button
            type="button"
            onClick={() => {
              void useWorkspace.getState().revealInExplorerView(linkMenu.absPath);
              setLinkMenu(null);
            }}
          >
            在文件树中定位
          </button>
        </div>
      )}
    </div>
  );
}
