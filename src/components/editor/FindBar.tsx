import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  AsteriskIcon,
  Cancel01Icon,
  CaseSensitiveIcon,
  TextSelectIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { subscribeTabChange } from "../../lib/editorStates";
import {
  findNext,
  replaceAllMatches,
  replaceCurrent,
  summarizeMatches,
  type MatchSummary,
  type SearchQueryState,
} from "../../lib/search";
import { useWorkspace } from "../../stores/workspace";

export type FindOptions = SearchQueryState;

interface FindBarProps {
  tabId: string;
  replace: boolean;
  options: FindOptions;
  /** Incremented whenever a shortcut asks the bar to take focus. */
  focusSeq: number;
  onChange: (options: FindOptions) => void;
  onToggleReplace: () => void;
  onClose: () => void;
  getView: () => EditorView | null;
}

const EMPTY_SUMMARY: MatchSummary = { total: 0, index: 0, invalid: false, truncated: false };

export function FindBar({
  tabId,
  replace,
  options,
  focusSeq,
  onChange,
  onToggleReplace,
  onClose,
  getView,
}: FindBarProps) {
  const [replacement, setReplacement] = useState("");
  const [summary, setSummary] = useState<MatchSummary>(EMPTY_SUMMARY);
  const findInputRef = useRef<HTMLInputElement>(null);
  const setStatus = useWorkspace((s) => s.setStatus);

  const recompute = useCallback(() => {
    const view = getView();
    if (!view) return;
    if (!options.query) {
      setSummary(EMPTY_SUMMARY);
      return;
    }
    setSummary(summarizeMatches(view.state, options));
  }, [getView, options]);

  // Focus & select the query when opened or re-triggered by Ctrl+F / Ctrl+H.
  useEffect(() => {
    const input = findInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusSeq]);

  // Recompute the match count whenever the query, options, tab or document changes.
  useEffect(() => {
    const timer = window.setTimeout(recompute, 40);
    return () => window.clearTimeout(timer);
  }, [recompute, tabId]);

  useEffect(() => {
    return subscribeTabChange(tabId, recompute);
  }, [tabId, recompute]);

  const update = (patch: Partial<FindOptions>) => onChange({ ...options, ...patch });

  const go = (reverse: boolean) => {
    const view = getView();
    if (!view || !options.query) return;
    if (options.regex) {
      try {
        new RegExp(options.query);
      } catch {
        setSummary({ total: 0, index: 0, invalid: true, truncated: false });
        return;
      }
    }
    const result = findNext(view, options, reverse);
    setSummary({ total: result.total, index: result.index, invalid: result.invalid, truncated: result.truncated });
  };

  const replaceOne = () => {
    const view = getView();
    if (!view || !options.query) return;
    const result = replaceCurrent(view, options, replacement);
    setSummary({
      total: result.total,
      index: result.index,
      invalid: result.invalid,
      truncated: result.truncated,
    });
  };

  const replaceAll = () => {
    const view = getView();
    if (!view || !options.query) return;
    const result = replaceAllMatches(view, options, replacement);
    setSummary({ total: result.total, index: 0, invalid: result.invalid, truncated: false });
    if (result.invalid) {
      setStatus({ kind: "error", text: "正则表达式无效" });
    } else {
      setStatus({ kind: "info", text: `已替换 ${result.replaced} 处` });
    }
  };

  const onFindKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go(e.shiftKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const onReplaceKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      replaceOne();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const countText = summary.invalid
    ? "无效正则"
    : summary.total === 0
      ? "0/0"
      : `${summary.index > 0 ? summary.index : "?"}/${summary.total}${summary.truncated ? "+" : ""}`;

  const toggleClass = (active: boolean) =>
    `flex h-6 w-6 items-center justify-center rounded ${
      active
        ? "bg-accent/25 text-accent-2 ring-1 ring-accent/50"
        : "text-muted hover:bg-panel hover:text-ink"
    }`;

  const toolButton =
    "flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink";

  return (
    <div
      className="absolute top-2 right-3 z-30 w-[420px] max-w-[calc(100%-1.5rem)] rounded-lg border border-line bg-panel-2 p-1.5 shadow-xl text-[12px] text-ink"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          title={replace ? "隐藏替换" : "显示替换"}
          aria-label="切换替换"
          aria-pressed={replace}
          onClick={onToggleReplace}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
        >
          <UiIcon
            icon={ArrowRight01Icon}
            size={14}
            strokeWidth={1.7}
            className={`transition-transform ${replace ? "rotate-90" : ""}`}
          />
        </button>
        <div className="relative min-w-0 flex-1">
          <input
            ref={findInputRef}
            value={options.query}
            onChange={(e) => update({ query: e.target.value })}
            onKeyDown={onFindKeyDown}
            aria-label="查找"
            placeholder="查找"
            spellCheck={false}
            className={`h-6 w-full rounded border bg-bg px-2 pr-14 text-[12px] text-ink outline-none placeholder:text-muted/70 focus:border-accent/70 ${
              summary.invalid ? "border-red-500/70" : "border-line"
            }`}
          />
          <span
            aria-label="匹配数"
            className={`pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] ${
              summary.invalid ? "text-red-400" : "text-muted"
            }`}
          >
            {countText}
          </span>
        </div>
        <button
          type="button"
          title="区分大小写"
          aria-label="区分大小写"
          aria-pressed={options.caseSensitive}
          onClick={() => update({ caseSensitive: !options.caseSensitive })}
          className={toggleClass(options.caseSensitive)}
        >
          <UiIcon icon={CaseSensitiveIcon} size={15} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          title="全词匹配"
          aria-label="全词匹配"
          aria-pressed={options.wholeWord}
          onClick={() => update({ wholeWord: !options.wholeWord })}
          className={toggleClass(options.wholeWord)}
        >
          <UiIcon icon={TextSelectIcon} size={15} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          title="正则表达式"
          aria-label="正则表达式"
          aria-pressed={options.regex}
          onClick={() => update({ regex: !options.regex })}
          className={toggleClass(options.regex)}
        >
          <UiIcon icon={AsteriskIcon} size={15} strokeWidth={1.7} />
        </button>
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button type="button" title="上一个 (Shift+Enter)" aria-label="上一个" onClick={() => go(true)} className={toolButton}>
          <UiIcon icon={ArrowUp01Icon} size={15} strokeWidth={1.7} />
        </button>
        <button type="button" title="下一个 (Enter)" aria-label="下一个" onClick={() => go(false)} className={toolButton}>
          <UiIcon icon={ArrowDown01Icon} size={15} strokeWidth={1.7} />
        </button>
        <button type="button" title="关闭 (Esc)" aria-label="关闭查找" onClick={onClose} className={toolButton}>
          <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.7} />
        </button>
      </div>
      {replace && (
        <div className="mt-1.5 flex items-center gap-1 pl-6">
          <input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={onReplaceKeyDown}
            aria-label="替换"
            placeholder="替换为"
            spellCheck={false}
            className="h-6 min-w-0 flex-1 rounded border border-line bg-bg px-2 text-[12px] text-ink outline-none placeholder:text-muted/70 focus:border-accent/70"
          />
          <button
            type="button"
            onClick={replaceOne}
            title="替换 (Enter)"
            className="h-6 shrink-0 rounded border border-line px-2 text-[11px] text-ink hover:bg-panel"
          >
            替换
          </button>
          <button
            type="button"
            onClick={replaceAll}
            title="全部替换"
            className="h-6 shrink-0 rounded border border-line px-2 text-[11px] text-ink hover:bg-panel"
          >
            全部替换
          </button>
        </div>
      )}
    </div>
  );
}
