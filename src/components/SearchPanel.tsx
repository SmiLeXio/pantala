import { useEffect, useRef } from "react";

import { gotoLineInPane } from "../lib/editorStates";
import { useGit } from "../stores/git";
import { useSearch, type ContentSearchMatch } from "../stores/search";
import { useWorkspace } from "../stores/workspace";

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function dirName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
}

function MatchPreview({ match }: { match: ContentSearchMatch }) {
  const chars = Array.from(match.text);
  const start = Math.max(0, Math.min(chars.length, match.column - 1));
  const end = Math.max(start, Math.min(chars.length, start + match.length));
  const before = chars.slice(0, start).join("");
  const hit = chars.slice(start, end).join("");
  const after = chars.slice(end).join("");
  return (
    <span
      className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-pre font-mono text-[11px] text-ink/90"
      title={match.text}
    >
      {before}
      {hit && <mark className="rounded-[2px] bg-accent/30 px-0 text-accent-2">{hit}</mark>}
      {after}
    </span>
  );
}

export function SearchPanel() {
  const query = useSearch((s) => s.query);
  const regex = useSearch((s) => s.regex);
  const caseSensitive = useSearch((s) => s.caseSensitive);
  const wholeWord = useSearch((s) => s.wholeWord);
  const files = useSearch((s) => s.files);
  const totalMatches = useSearch((s) => s.totalMatches);
  const searching = useSearch((s) => s.searching);
  const cancelling = useSearch((s) => s.cancelling);
  const done = useSearch((s) => s.done);
  const cancelled = useSearch((s) => s.cancelled);
  const limited = useSearch((s) => s.limited);
  const error = useSearch((s) => s.error);
  const focusToken = useSearch((s) => s.focusToken);
  const collapsed = useSearch((s) => s.collapsed);
  const roots = useWorkspace((s) => s.roots);
  const settings = useWorkspace((s) => s.settings);
  const sidebarVisible = useWorkspace((s) => s.sidebarVisible);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const options = { showHidden: settings.showHidden, showIgnored: settings.showIgnored };
  const rootPaths = roots.map((r) => r.path);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [focusToken]);

  useEffect(() => {
    if (!sidebarVisible) return;
    // Focus when the search view first mounts as well.
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [sidebarVisible]);

  const run = () => {
    void useSearch.getState().start(rootPaths, options);
  };

  const toggleFlag = (flag: "regex" | "caseSensitive" | "wholeWord") => {
    const store = useSearch.getState();
    const next = !store[flag];
    store.setFlag(flag, next);
    if (store.query.trim()) {
      void useSearch.getState().start(rootPaths, options);
    }
  };

  const jump = async (path: string, match: ContentSearchMatch) => {
    await useWorkspace.getState().openFile(path);
    const pane = useWorkspace.getState().activePane;
    let attempts = 0;
    const focus = () => {
      if (gotoLineInPane(pane, match.line, match.column)) return;
      attempts += 1;
      if (attempts <= 40) requestAnimationFrame(focus);
    };
    requestAnimationFrame(focus);
  };

  const flagClass = (active: boolean) =>
    `flex h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-[11px] ${
      active ? "bg-panel-2 font-semibold text-ink" : "text-muted hover:bg-panel-2 hover:text-ink"
    }`;

  return (
    <aside
      className="relative flex w-72 shrink-0 flex-col border-r border-line bg-panel"
      data-testid="search-panel"
      aria-label="内容搜索面板"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">搜索</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="切换到资源管理器"
            title="资源管理器"
            onClick={() => useGit.getState().setSidebarMode("explorer")}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.7l1.3 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="切换到源代码管理"
            title="源代码管理"
            onClick={() => useGit.getState().setSidebarMode("git")}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4">
              <circle cx="4.5" cy="3.5" r="1.5" />
              <circle cx="4.5" cy="12.5" r="1.5" />
              <circle cx="11.5" cy="6" r="1.5" />
              <path d="M4.5 5v6M6 6h2.5a3 3 0 0 0 3-3" />
            </svg>
          </button>
        </div>
      </div>

      <div className="shrink-0 border-b border-line p-2">
        <div className="relative">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => useSearch.getState().setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                run();
              } else if (e.key === "Escape") {
                if (searching) useSearch.getState().cancel();
              }
            }}
            aria-label="内容搜索"
            placeholder="搜索内容（Enter 搜索）"
            spellCheck={false}
            className="h-7 w-full rounded border border-line bg-bg px-2 pr-7 text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              title="清空"
              onClick={() => useSearch.getState().setQuery("")}
              className="absolute top-1/2 right-1.5 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
            >
              <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-1">
          <button
            type="button"
            aria-label="区分大小写"
            title="区分大小写"
            aria-pressed={caseSensitive}
            onClick={() => toggleFlag("caseSensitive")}
            className={flagClass(caseSensitive)}
          >
            Aa
          </button>
          <button
            type="button"
            aria-label="全词匹配"
            title="全词匹配"
            aria-pressed={wholeWord}
            onClick={() => toggleFlag("wholeWord")}
            className={flagClass(wholeWord)}
          >
            <span className="underline decoration-1 underline-offset-2">ab</span>
          </button>
          <button
            type="button"
            aria-label="使用正则表达式"
            title="使用正则表达式"
            aria-pressed={regex}
            onClick={() => toggleFlag("regex")}
            className={flagClass(regex)}
          >
            .*
          </button>
          <div className="ml-auto flex items-center gap-1">
            {searching ? (
              <button
                type="button"
                aria-label="取消搜索"
                title="取消搜索"
                disabled={cancelling}
                onClick={() => useSearch.getState().cancel()}
                className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-50"
              >
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor">
                  <rect x="4" y="4" width="8" height="8" rx="1" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                aria-label="执行搜索"
                title="搜索 (Enter)"
                onClick={run}
                className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-panel-2 hover:text-ink"
              >
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <circle cx="7" cy="7" r="4.2" />
                  <path d="M10.2 10.2L14 14" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <p className="mt-1.5 px-0.5 text-[10px] text-muted" data-testid="search-summary">
          {searching
            ? cancelling
              ? "正在取消…"
              : `正在搜索… ${totalMatches} 处匹配`
            : error
              ? "搜索失败"
              : done
                ? `${files.length} 个文件 · ${totalMatches} 处匹配${cancelled ? "（已取消）" : ""}${limited ? "，结果过多已截断" : ""}`
                : "搜索所有工作区文件"}
        </p>
      </div>

      {error && (
        <div className="shrink-0 border-b border-line bg-red-500/10 px-3 py-1.5 text-[11px] break-words text-red-400">
          {error}
        </div>
      )}

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {roots.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs leading-relaxed text-muted">
            尚未添加文件夹
            <br />
            添加工作区文件夹后即可跨项目搜索内容。
          </p>
        ) : !done && !searching && files.length === 0 && !error ? (
          <p className="px-4 py-8 text-center text-xs leading-relaxed text-muted">
            输入关键词后按 Enter 搜索
            <br />
            支持正则、大小写与全词匹配
          </p>
        ) : done && files.length === 0 && !error ? (
          <p className="px-4 py-8 text-center text-xs leading-relaxed text-muted">
            {cancelled ? "搜索已取消。" : "没有找到匹配结果。"}
          </p>
        ) : null}

        {files.map((file) => {
          const isCollapsed = !!collapsed[file.path];
          const dir = dirName(file.relPath || file.path);
          return (
            <div key={file.path} className="mt-1">
              <button
                type="button"
                aria-label={`文件结果 ${file.relPath || file.name}`}
                aria-expanded={!isCollapsed}
                onClick={() => useSearch.getState().toggleFile(file.path)}
                title={file.path}
                className="flex w-full items-center gap-1.5 px-2 py-1 text-left hover:bg-panel-2"
              >
                <svg
                  viewBox="0 0 16 16"
                  className={`h-3 w-3 shrink-0 text-muted transition-transform ${isCollapsed ? "-rotate-90" : ""}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
                <span className="min-w-0 truncate text-[12px] font-medium text-ink">
                  {file.name}
                </span>
                {dir && <span className="min-w-0 flex-1 truncate text-[10px] text-muted">{dir}</span>}
                {roots.length > 1 && (
                  <span className="max-w-20 shrink-0 truncate rounded bg-panel-2 px-1 text-[9px] text-muted">
                    {baseName(file.root)}
                  </span>
                )}
                <span className="ml-auto shrink-0 rounded bg-accent/20 px-1 text-[10px] text-accent-2">
                  {file.matches.length}
                </span>
              </button>
              {!isCollapsed && (
                <div className="pb-0.5">
                  {file.matches.map((match, mi) => (
                    <button
                      key={`${match.line}-${match.column}-${mi}`}
                      type="button"
                      aria-label={`跳转到 ${file.relPath || file.name}:${match.line}:${match.column}`}
                      data-search-match={file.path}
                      data-line={match.line}
                      data-column={match.column}
                      onClick={() => void jump(file.path, match)}
                      className="flex w-full items-start gap-2 py-0.5 pr-2 pl-5 text-left hover:bg-panel-2"
                    >
                      <span className="w-8 shrink-0 pt-0.5 text-right font-mono text-[10px] text-muted">
                        {match.line}
                      </span>
                      <MatchPreview match={match} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
