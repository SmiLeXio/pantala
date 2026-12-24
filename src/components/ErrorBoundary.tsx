import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Last-resort UI when rendering throws, so the window never turns into a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Pantala UI error:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const detail = error.stack || error.message || String(error);
    return (
      <div
        data-testid="error-boundary"
        role="alert"
        className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-bg px-8 text-ink"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500/15 text-red-400">
          <svg viewBox="0 0 16 16" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M8 2.2l6 10.8H2z" />
            <path d="M8 6.2v3.2M8 11.5v.1" />
          </svg>
        </div>
        <h1 className="text-base font-medium">界面遇到错误</h1>
        <p className="max-w-md text-center text-[13px] leading-relaxed text-muted">
          应用渲染时发生了未预期的错误。你的文件仍在磁盘上；可以先复制错误信息，然后重新加载界面。
        </p>
        <pre className="max-h-48 w-full max-w-xl overflow-auto rounded border border-line bg-panel px-3 py-2 font-mono text-[11px] whitespace-pre-wrap text-red-300 select-text">
          {detail}
        </pre>
        <div className="flex items-center gap-2 text-[13px]">
          <button
            type="button"
            aria-label="复制错误信息"
            onClick={() => {
              void navigator.clipboard?.writeText(detail).catch(() => {});
            }}
            className="rounded border border-line px-3 py-1.5 text-muted hover:bg-panel hover:text-ink"
          >
            复制错误信息
          </button>
          <button
            type="button"
            aria-label="重新加载界面"
            onClick={() => window.location.reload()}
            className="rounded bg-accent px-3 py-1.5 font-medium text-[#1a1405] hover:bg-accent-2"
          >
            重新加载
          </button>
        </div>
      </div>
    );
  }
}
