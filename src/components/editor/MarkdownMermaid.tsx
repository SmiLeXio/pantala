import { useEffect, useId, useRef, useState } from "react";

import { useResolvedDark } from "../../lib/theme";
import { useWorkspace } from "../../stores/workspace";

let mermaidPromise: Promise<typeof import("mermaid").default> | null = null;

function loadMermaid(): Promise<typeof import("mermaid").default> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => mod.default);
  }
  return mermaidPromise;
}

let renderSeq = 0;

/** Renders a ```mermaid code block lazily; collapsed by default with expand/collapse. */
export function MarkdownMermaid({ code }: { code: string }) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const theme = useWorkspace((s) => s.settings.theme);
  const dark = useResolvedDark(theme);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const idRef = useRef(`mmd-${reactId}-${++renderSeq}`);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: dark ? "dark" : "default",
          fontFamily: '"Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
        });
        try {
          const result = await mermaid.render(`${idRef.current}-${++renderSeq}`, code);
          if (!cancelled) setSvg(result.svg);
        } catch (err) {
          if (!cancelled) {
            setSvg("");
            setError(err instanceof Error ? err.message : String(err));
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [code, dark]);

  if (error) {
    return (
      <div className="md-mermaid md-mermaid-error" data-testid="markdown-mermaid">
        <div className="md-mermaid-head">
          <span>Mermaid 渲染失败</span>
        </div>
        <pre className="md-mermaid-source">{code}</pre>
        <pre className="md-mermaid-error-detail">{error}</pre>
      </div>
    );
  }

  return (
    <div className="md-mermaid" data-testid="markdown-mermaid" data-expanded={expanded ? "true" : "false"}>
      <div className="md-mermaid-head">
        <span>Mermaid</span>
        <button
          type="button"
          className="md-mini-btn"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
        >
          {expanded ? "收起" : "展开全部"}
        </button>
      </div>
      <div
        className={`md-mermaid-canvas ${expanded ? "md-mermaid-expanded" : ""}`}
        onClick={(e) => e.stopPropagation()}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}
