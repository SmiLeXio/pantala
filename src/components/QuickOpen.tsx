import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Search01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";

import { notify } from "../lib/notify";
import { cancelSearch, formatError, searchFiles, type QuickOpenItem } from "../lib/tauri";
import { useWorkspace } from "../stores/workspace";

function cancelQuickSearch(id: number): void {
  void cancelSearch(id).catch(() => {});
}

interface SearchBatchPayload {
  id: number;
  items: QuickOpenItem[];
}

interface SearchDonePayload {
  id: number;
  cancelled: boolean;
}

const DEBOUNCE_MS = 80;

export function QuickOpen() {
  const open = useWorkspace((s) => s.quickOpenOpen);
  const setOpen = useWorkspace((s) => s.setQuickOpenOpen);
  const roots = useWorkspace((s) => s.roots);
  const settings = useWorkspace((s) => s.settings);
  const openFile = useWorkspace((s) => s.openFile);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuickOpenItem[]>([]);
  const [selected, setSelected] = useState(0);
  const [searching, setSearching] = useState(false);
  const [done, setDone] = useState(true);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<number | null>(null);
  const nextIdRef = useRef<number>(Date.now() % 1_000_000_000);
  const debounceRef = useRef<number | undefined>(undefined);
  const pendingClickRef = useRef<number | undefined>(undefined);

  const cancelPendingClick = useCallback(() => {
    if (pendingClickRef.current) {
      window.clearTimeout(pendingClickRef.current);
      pendingClickRef.current = undefined;
    }
  }, []);

  const close = useCallback(() => {
    cancelPendingClick();
    if (activeIdRef.current !== null) {
      const id = activeIdRef.current;
      activeIdRef.current = null;
      void cancelQuickSearch(id);
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setOpen(false);
  }, [cancelPendingClick, setOpen]);

  // Reset state and focus the input whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setSelected(0);
    setSearching(false);
    setDone(true);
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open]);

  // Listen for streamed search batches for as long as the dialog lives.
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];
    const setup = async () => {
      const unBatch = await listen<SearchBatchPayload>("quickopen://batch", (event) => {
        if (disposed || event.payload.id !== activeIdRef.current) return;
        setResults((prev) => {
          const seen = new Set(prev.map((r) => r.path));
          const merged = [...prev];
          for (const item of event.payload.items) {
            if (!seen.has(item.path)) {
              seen.add(item.path);
              merged.push(item);
            }
          }
          merged.sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));
          return merged;
        });
      });
      const unDone = await listen<SearchDonePayload>("quickopen://done", (event) => {
        if (disposed || event.payload.id !== activeIdRef.current) return;
        activeIdRef.current = null;
        setSearching(false);
        setDone(true);
      });
      if (disposed) {
        unBatch();
        unDone();
      } else {
        unlisteners.push(unBatch, unDone);
      }
    };
    void setup();
    return () => {
      disposed = true;
      for (const un of unlisteners) un();
    };
  }, [open]);

  // Cancel any in-flight search when the component unmounts.
  useEffect(() => {
    return () => {
      if (activeIdRef.current !== null) {
        const id = activeIdRef.current;
        activeIdRef.current = null;
        void cancelQuickSearch(id);
      }
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      if (pendingClickRef.current) window.clearTimeout(pendingClickRef.current);
    };
  }, []);

  const startSearch = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (!q) {
        setResults([]);
        setSearching(false);
        setDone(true);
        return;
      }
      const id = ++nextIdRef.current;
      activeIdRef.current = id;
      setResults([]);
      setSelected(0);
      setSearching(true);
      setDone(false);
      void searchFiles(
        q,
        roots.map((r) => r.path),
        settings,
        id,
      ).catch((err) => {
        if (activeIdRef.current === id) {
          activeIdRef.current = null;
          setSearching(false);
          setDone(true);
        }
        notify.error("快速打开搜索失败", {
          description: formatError(err),
          key: "quick-open-search",
        });
      });
    },
    [roots, settings],
  );

  const onQueryChange = (value: string) => {
    setQuery(value);
    if (activeIdRef.current !== null) {
      const old = activeIdRef.current;
      activeIdRef.current = null;
      void cancelQuickSearch(old);
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setSearching(value.trim().length > 0);
    setDone(value.trim().length === 0);
    if (!value.trim()) {
      setResults([]);
      setSelected(0);
      return;
    }
    debounceRef.current = window.setTimeout(() => startSearch(value), DEBOUNCE_MS);
  };

  const rootColorByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of roots) map.set(r.path, r.color);
    return map;
  }, [roots]);

  // A single click opens a preview tab. Delaying it briefly lets a double click
  // cancel the preview open and promote the file to a regular tab instead.
  const choose = (item: QuickOpenItem | undefined, preview = true, delayMs = 0) => {
    if (!item) return;
    cancelPendingClick();
    const run = () => {
      pendingClickRef.current = undefined;
      close();
      void openFile(item.path, undefined, preview ? { preview: true } : undefined);
    };
    if (delayMs > 0) pendingClickRef.current = window.setTimeout(run, delayMs);
    else run();
  };

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected, open, results]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(results.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[selected]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 pt-[12vh]"
      onMouseDown={close}
    >
      <div
        className="flex w-[580px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <UiIcon icon={Search01Icon} size={16} strokeWidth={1.6} className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="按文件名搜索（跨所有项目）…"
            className="h-10 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/70"
          />
          {searching && (
            <span className="shrink-0 text-[11px] text-muted">搜索中…</span>
          )}
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1">
          {query.trim() === "" ? (
            <div className="px-3 py-6 text-center text-xs text-muted">
              输入文件名模糊匹配，↑↓ 选择，Enter 打开，Esc 关闭
            </div>
          ) : results.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted">
              {done ? "没有匹配的文件" : "搜索中…"}
            </div>
          ) : (
            results.map((item, index) => {
              const root = roots.find((r) => r.path === item.root);
              return (
                <button
                  key={item.path}
                  type="button"
                  data-index={index}
                  data-testid="quick-open-item"
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => choose(item, true, 220)}
                  onDoubleClick={() => choose(item, false, 0)}
                  title={item.path}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] ${
                    index === selected ? "bg-line text-ink" : "text-muted hover:bg-panel"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: rootColorByName.get(item.root) ?? "#5b6472" }}
                  />
                  <span className="shrink-0 font-medium text-ink">
                    <HighlightedName name={item.name} query={query.trim()} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-muted">
                    {root ? `${root.name}/${item.relPath}` : item.relPath}
                  </span>
                </button>
              );
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-1 text-[11px] text-muted">
          <span>{roots.length} 个项目 · 遵循 .gitignore / .ignore</span>
          <span>{results.length > 0 ? `${results.length} 个结果` : ""}</span>
        </div>
      </div>
    </div>
  );
}

/** Highlights the matched characters (subsequence) inside the file name. */
function HighlightedName({ name, query }: { name: string; query: string }) {
  const q = query.toLowerCase();
  const lower = name.toLowerCase();
  const marks = new Array<boolean>(name.length).fill(false);
  let qi = 0;
  for (let i = 0; i < name.length && qi < q.length; i++) {
    if (lower[i] === q[qi]) {
      marks[i] = true;
      qi++;
    }
  }
  if (qi < q.length) return <>{name}</>;
  return (
    <>
      {name.split("").map((ch, i) =>
        marks[i] ? (
          <span key={i} className="text-accent">
            {ch}
          </span>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  );
}
