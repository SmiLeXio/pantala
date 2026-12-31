import { useEffect, useState } from "react";

let katexPromise: Promise<typeof import("katex").default> | null = null;
let katexCssLoaded = false;

function loadKatex(): Promise<typeof import("katex").default> {
  if (!katexPromise) {
    katexPromise = (async () => {
      if (!katexCssLoaded) {
        katexCssLoaded = true;
        // Loaded on demand together with the KaTeX JS chunk (M19).
        void import("katex/dist/katex.min.css").catch(() => {});
      }
      const mod = await import("katex");
      return mod.default;
    })();
  }
  return katexPromise;
}

/** Renders LaTeX with KaTeX, loading the library lazily on first use. */
export function MarkdownMath({ formula, display }: { formula: string; display: boolean }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    loadKatex()
      .then((katex) => {
        if (cancelled) return;
        try {
          const rendered = katex.renderToString(formula, {
            displayMode: display,
            throwOnError: false,
            strict: "ignore",
            output: "html",
          });
          setHtml(rendered);
        } catch {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [formula, display]);

  if (failed) {
    return (
      <code className="md-math-error" title="公式渲染失败">
        {display ? `$$${formula}$$` : `$${formula}$`}
      </code>
    );
  }
  if (html === null) {
    return (
      <span className="md-math-pending" data-testid="markdown-math">
        {display ? formula : `$${formula}$`}
      </span>
    );
  }
  if (display) {
    return (
      <div
        className="md-math-block"
        data-testid="markdown-math"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return (
    <span
      className="md-math-inline"
      data-testid="markdown-math"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
