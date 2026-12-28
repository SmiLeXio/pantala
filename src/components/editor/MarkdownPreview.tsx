import { useMemo, type ReactNode } from "react";

import {
  parseInline,
  parseMarkdown,
  type InlineNode,
  type MarkdownAlign,
  type MarkdownBlock,
} from "../../lib/markdown";
import { openExternalUrl } from "../../lib/tauri";

type PreviewMode = "read" | "split";

function isExternalHttp(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function safeImageSrc(src: string): string | null {
  const trimmed = src.trim();
  if (/^(?:https?:|data:image\/)/i.test(trimmed)) return trimmed;
  return null;
}

function safeLinkHref(href: string): string {
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Internal anchors and relative links are allowed; other schemes (javascript:, etc.) are not.
  if (/^#/.test(trimmed) || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return "#";
}

function renderInline(nodes: InlineNode[], keyPrefix = "i"): ReactNode[] {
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
      case "strong":
        return <strong key={key}>{renderInline(node.children, key)}</strong>;
      case "em":
        return <em key={key}>{renderInline(node.children, key)}</em>;
      case "del":
        return <del key={key}>{renderInline(node.children, key)}</del>;
      case "break":
        return <br key={key} />;
      case "link": {
        const external = isExternalHttp(node.href);
        const href = safeLinkHref(node.href);
        return (
          <a
            key={key}
            className="md-link"
            href={href}
            title={node.title ?? node.href}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (external) void openExternalUrl(node.href).catch(() => {});
            }}
          >
            {renderInline(node.children, key)}
          </a>
        );
      }
      case "image": {
        const src = safeImageSrc(node.src);
        if (!src) {
          return (
            <span key={key} className="md-image-fallback" title={node.src}>
              [图片：{node.alt || node.src}]
            </span>
          );
        }
        return (
          <img
            key={key}
            className="md-image"
            src={src}
            alt={node.alt}
            title={node.title ?? node.alt}
            loading="lazy"
          />
        );
      }
    }
  });
}

function alignStyle(align: MarkdownAlign): { textAlign?: "left" | "center" | "right" } {
  return align ? { textAlign: align } : {};
}

function renderBlockBody(block: MarkdownBlock): ReactNode {
  switch (block.type) {
    case "heading": {
      const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return <Tag className={`md-heading md-h${block.level}`}>{renderInline(parseInline(block.text))}</Tag>;
    }
    case "paragraph":
      return <p className="md-paragraph">{renderInline(parseInline(block.text))}</p>;
    case "code":
      return (
        <div className="md-code-block" data-lang={block.lang || "text"}>
          <div className="md-code-head">{block.lang || "code"}</div>
          <pre className="md-code-pre">
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case "blockquote":
      return (
        <blockquote className="md-blockquote">
          {block.children.length === 0 ? (
            <p className="md-paragraph" />
          ) : (
            block.children.map((child, idx) => <div key={idx}>{renderBlockBody(child)}</div>)
          )}
        </blockquote>
      );
    case "list":
      return block.ordered ? (
        <ol className="md-list md-ol" start={block.start}>
          {block.items.map((item, idx) => (
            <li key={idx} className={item.checked !== null ? "md-task-item" : undefined}>
              {item.checked !== null && (
                <input
                  type="checkbox"
                  className="md-task-checkbox"
                  checked={item.checked}
                  disabled
                  aria-label={item.checked ? "已完成" : "未完成"}
                />
              )}
              <span>{renderInline(parseInline(item.text), `li${idx}`)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <ul className="md-list md-ul">
          {block.items.map((item, idx) => (
            <li key={idx} className={item.checked !== null ? "md-task-item" : undefined}>
              {item.checked !== null && (
                <input
                  type="checkbox"
                  className="md-task-checkbox"
                  checked={item.checked}
                  disabled
                  aria-label={item.checked ? "已完成" : "未完成"}
                />
              )}
              <span>{renderInline(parseInline(item.text), `li${idx}`)}</span>
            </li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {block.headers.map((cell, idx) => (
                  <th key={idx} style={alignStyle(block.aligns[idx] ?? null)}>
                    {renderInline(parseInline(cell), `th${idx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {row.map((cell, cellIdx) => (
                    <td key={cellIdx} style={alignStyle(block.aligns[cellIdx] ?? null)}>
                      {renderInline(parseInline(cell), `td${rowIdx}-${cellIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "hr":
      return <hr className="md-hr" />;
  }
}

export function MarkdownPreview({
  content,
  mode,
}: {
  content: string;
  mode: PreviewMode;
}) {
  const blocks = useMemo(() => parseMarkdown(content), [content]);

  return (
    <div
      className="md-preview h-full overflow-auto"
      data-testid="markdown-preview"
      data-mode={mode}
      title={mode === "read" ? "鼠标悬停在任意行可查看 Markdown 源码" : undefined}
    >
      <div className={`md-document ${mode === "split" ? "md-document-split" : ""}`}>
        {blocks.length === 0 ? (
          <p className="md-empty">（空文档）</p>
        ) : (
          blocks.map((block, index) => (
            <div
              key={`${block.startLine}-${block.type}-${index}`}
              className="md-block"
              data-testid="markdown-block"
              data-reveal={mode === "read" ? "true" : undefined}
              data-md-type={block.type}
              data-md-line={block.startLine}
              data-md-source={block.raw}
            >
              <div className="md-rendered">{renderBlockBody(block)}</div>
              {mode === "read" && (
                <pre className="md-source" data-testid="markdown-source">
                  {block.raw}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
