import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  CheckIcon,
  GitMergeIcon,
  PencilEdit02Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  alignConflictLines,
  applyConflictBlock,
  conflictSideLabels,
  parseConflictText,
  type BlockChoice,
  type ConflictBlock,
} from "../../lib/conflict";
import { notify } from "../../lib/notify";
import { useGit, type ConflictChoice, type GitDiffTarget } from "../../stores/git";
import { useWorkspace } from "../../stores/workspace";

const OP_LABEL: Record<string, string> = {
  merge: "合并",
  rebase: "变基",
  "cherry-pick": "拣选",
};

function CodeLines({
  lines,
  side,
  sameRows,
  showNumbers = true,
}: {
  lines: (string | null)[];
  side: "left" | "right";
  sameRows: boolean[];
  showNumbers?: boolean;
}) {
  return (
    <div className="min-w-0 font-mono text-[12px] leading-5">
      {lines.map((line, i) => {
        const missing = line === null;
        const cls = missing
          ? "border-l-2 border-line/40 bg-panel/30"
          : sameRows[i]
            ? "border-l-2 border-transparent"
            : side === "left"
              ? "border-l-2 border-sky-400/60 bg-sky-500/[0.07]"
              : "border-l-2 border-amber-400/60 bg-amber-500/[0.07]";
        return (
          <div key={i} className={`flex min-h-5 min-w-0 items-start ${cls}`}>
            {showNumbers && (
              <span className="w-9 shrink-0 select-none pr-2 text-right text-[10.5px] text-muted/50">
                {missing ? "" : i + 1}
              </span>
            )}
            <span
              className={`min-w-0 flex-1 whitespace-pre-wrap break-words pr-2 ${
                missing ? "" : "text-ink/90"
              }`}
            >
              {line ?? " "}
            </span>
          </div>
        );
      })}
      {lines.length === 0 && (
        <div className="px-2 py-1 text-[11px] text-muted italic">（此侧没有内容）</div>
      )}
    </div>
  );
}

function ConflictBlockCard({
  block,
  active,
  operation,
  busy,
  cardRef,
  onActivate,
  onChoose,
}: {
  block: ConflictBlock;
  active: boolean;
  operation: string | null;
  busy: boolean;
  cardRef: (el: HTMLElement | null) => void;
  onActivate: () => void;
  onChoose: (choice: BlockChoice) => void;
}) {
  const sides = useMemo(() => {
    const rebase = operation === "rebase";
    return {
      current: rebase ? block.theirs : block.ours,
      incoming: rebase ? block.ours : block.theirs,
    };
  }, [block, operation]);
  const labels = conflictSideLabels(block, operation);
  const rows = useMemo(
    () => alignConflictLines(sides.current, sides.incoming),
    [sides.current, sides.incoming],
  );
  const sameRows = useMemo(() => rows.map((r) => r.same), [rows]);
  const leftLines = useMemo(() => rows.map((r) => r.left), [rows]);
  const rightLines = useMemo(() => rows.map((r) => r.right), [rows]);

  const btnBase =
    "flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <section
      ref={cardRef}
      data-testid="conflict-block"
      data-index={block.index}
      data-active={active ? "true" : "false"}
      onClick={onActivate}
      className={`scroll-mt-4 overflow-hidden rounded-lg border bg-panel shadow-sm transition-shadow ${
        active
          ? "border-accent/60 shadow-[0_0_0_1px_rgba(240,180,41,0.25)]"
          : "border-line"
      }`}
    >
      <header className="flex flex-wrap items-center gap-1.5 border-b border-line bg-panel-2/70 px-2.5 py-1.5">
        <span className="flex h-5 items-center rounded bg-red-500/15 px-1.5 text-[10.5px] font-semibold text-red-300">
          冲突 {block.index + 1}
        </span>
        <span className="font-mono text-[10.5px] text-muted">第 {block.lineNo} 行起</span>
        <span className="text-[10.5px] text-muted/80">
          当前 {sides.current.length} 行 · 传入 {sides.incoming.length} 行
        </span>
        <span className="min-w-0 flex-1" />
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="conflict-block-current"
            aria-label={`冲突 ${block.index + 1} 保留当前分支的版本`}
            title="保留当前分支的版本（Alt+1；合并/拣选：git ours，变基：正在重放的本地提交 git theirs）"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onChoose("current");
            }}
            className={`${btnBase} border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20`}
          >
            保留当前分支
          </button>
          <button
            type="button"
            data-testid="conflict-block-incoming"
            aria-label={`冲突 ${block.index + 1} 保留传入的版本`}
            title="保留传入的版本（Alt+2；合并/拣选：git theirs，变基：上游分支 git ours）"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onChoose("incoming");
            }}
            className={`${btnBase} border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20`}
          >
            保留传入
          </button>
          <button
            type="button"
            data-testid="conflict-block-both"
            aria-label={`冲突 ${block.index + 1} 两者都保留`}
            title="先保留当前分支，再拼接传入版本（Alt+3）"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onChoose("both");
            }}
            className={`${btnBase} border-line bg-panel-2 text-ink hover:bg-line/50`}
          >
            两者都保留
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2">
        <div className="min-w-0 border-b border-line/70 md:border-r md:border-b-0">
          <div className="flex h-7 items-center gap-1.5 border-b border-line/70 bg-sky-500/[0.06] px-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />
            <span className="shrink-0 text-[11px] font-semibold text-sky-300">
              当前分支的版本
            </span>
            <span className="min-w-0 truncate font-mono text-[10px] text-muted" title={labels.current}>
              {labels.current}
            </span>
          </div>
          <div className="max-h-80 overflow-auto py-1">
            <CodeLines lines={leftLines} side="left" sameRows={sameRows} />
          </div>
        </div>
        <div className="min-w-0">
          <div className="flex h-7 items-center gap-1.5 border-b border-line/70 bg-amber-500/[0.06] px-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span className="shrink-0 text-[11px] font-semibold text-amber-300">
              传入的版本
            </span>
            <span className="min-w-0 truncate font-mono text-[10px] text-muted" title={labels.incoming}>
              {labels.incoming}
            </span>
          </div>
          <div className="max-h-80 overflow-auto py-1">
            <CodeLines lines={rightLines} side="right" sameRows={sameRows} />
          </div>
        </div>
      </div>

      {block.base && block.base.length > 0 && (
        <details className="border-t border-line/70 bg-panel-2/40 px-2.5 py-1 text-[11px] text-muted">
          <summary className="cursor-pointer select-none">查看共同祖先（base）</summary>
          <pre className="mt-1 mb-1 overflow-auto rounded bg-panel p-2 font-mono text-[11px] leading-5 text-muted">
            {block.base.join("\n")}
          </pre>
        </details>
      )}
    </section>
  );
}

export function ConflictMergeView({
  target,
  initialText,
  binary = false,
}: {
  target: GitDiffTarget;
  initialText: string;
  binary?: boolean;
}) {
  const operation = useGit((s) => s.repos[target.repo]?.operation ?? null);
  const busy = useGit((s) => s.busy);
  const applyConflictText = useGit((s) => s.applyConflictText);
  const resolveConflict = useGit((s) => s.resolveConflict);

  const [text, setText] = useState(initialText);
  const [activeBlock, setActiveBlock] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const blockRefs = useRef<(HTMLElement | null)[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastInitialRef = useRef(initialText);

  useEffect(() => {
    if (lastInitialRef.current !== initialText) {
      lastInitialRef.current = initialText;
      setText(initialText);
    }
  }, [initialText]);

  useEffect(() => {
    setActiveBlock(0);
    setHistory([]);
    blockRefs.current = [];
  }, [target.path, target.repo]);

  const parsed = useMemo(() => parseConflictText(text), [text]);
  const blocks = binary ? [] : parsed.blocks;
  const opLabel = operation ? (OP_LABEL[operation] ?? operation) : "冲突";
  const rebase = operation === "rebase";

  const scrollToBlock = (index: number) => {
    const clamped = blocks.length > 0 ? Math.max(0, Math.min(blocks.length - 1, index)) : 0;
    setActiveBlock(clamped);
    requestAnimationFrame(() => {
      blockRefs.current[clamped]?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  useEffect(() => {
    if (binary || blocks.length <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      if (document.querySelector('[aria-label="确认丢弃此块"]')) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setActiveBlock((current) => {
        const next = Math.max(0, Math.min(blocks.length - 1, current + dir));
        requestAnimationFrame(() => {
          blockRefs.current[next]?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
        return next;
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [binary, blocks.length]);

  const chooseBlock = async (block: ConflictBlock, choice: BlockChoice) => {
    const result = applyConflictBlock(parseConflictText(text), block.index, choice, operation);
    if (!result) return;
    const label =
      choice === "current" ? "当前分支版本" : choice === "incoming" ? "传入版本" : "双方内容";
    const ok = await applyConflictText(target, result.text);
    if (!ok) return;
    setHistory((prev) => [...prev, text]);
    setText(result.text);
    notify.success(`已保留${label}`, {
      description:
        result.remaining > 0
          ? `剩余 ${result.remaining} 处冲突待处理`
          : "全部冲突块已处理，点击顶部「标记为已解决并暂存」完成",
      key: `conflict-block-${target.repo}-${target.path}`,
      duration: 2400,
    });
    if (result.remaining > 0) {
      setActiveBlock(Math.min(block.index, result.remaining - 1));
    }
  };

  const undoChoice = async () => {
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    const ok = await applyConflictText(target, previous);
    if (!ok) return;
    setHistory((prev) => prev.slice(0, -1));
    setText(previous);
    setActiveBlock(0);
    notify.info("已撤销上一次冲突选择");
  };

  useEffect(() => {
    if (binary || blocks.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const block = blocks[activeBlock];
      if (!block) return;
      if (e.key === "1") {
        e.preventDefault();
        e.stopPropagation();
        void chooseBlock(block, "current");
      } else if (e.key === "2") {
        e.preventDefault();
        e.stopPropagation();
        void chooseBlock(block, "incoming");
      } else if (e.key === "3") {
        e.preventDefault();
        e.stopPropagation();
        void chooseBlock(block, "both");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const resolveFile = async (choice: ConflictChoice) => {
    await resolveConflict(target.repo, target.path, choice);
  };

  const conflictFilesBlockAction = (
    label: string,
    testId: string,
    choice: ConflictChoice,
    className: string,
  ) => (
    <button
      type="button"
      data-testid={testId}
      aria-label={`整文件${label}`}
      title={`对整个文件${label}`}
      disabled={!!busy}
      onClick={() => void resolveFile(choice)}
      className={`flex h-6 items-center rounded-md border px-2 text-[11px] transition-colors disabled:opacity-40 ${className}`}
    >
      {label}
    </button>
  );

  return (
    <div
      ref={rootRef}
      className="flex min-h-0 flex-col"
      data-testid="conflict-merge-view"
      data-path={target.path}
      data-operation={operation ?? "none"}
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1.5 border-b border-line bg-panel/95 px-3 py-2 backdrop-blur">
        <span className="flex h-6 items-center gap-1 rounded-md bg-red-500/15 px-2 text-[11px] font-semibold text-red-300">
          <UiIcon icon={GitMergeIcon} size={13} strokeWidth={1.8} />
          {opLabel}冲突
        </span>
        {binary ? (
          <span className="text-[12px] text-amber-300">二进制文件无法按块合并，请使用整文件解决</span>
        ) : blocks.length > 0 ? (
          <>
            <span className="text-[12px] text-ink" data-testid="conflict-progress">
              剩余 <span className="font-semibold text-red-300">{blocks.length}</span> 处冲突块
            </span>
            <span className="flex items-center gap-0.5">
              <button
                type="button"
                data-testid="conflict-prev"
                aria-label="上一处冲突"
                title="上一处冲突（Alt+↑）"
                disabled={blocks.length <= 1}
                onClick={() => scrollToBlock(activeBlock - 1)}
                className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
              >
                <UiIcon icon={ArrowUp01Icon} size={14} strokeWidth={1.8} />
              </button>
              <span className="min-w-12 text-center font-mono text-[11px] text-muted">
                {Math.min(activeBlock, blocks.length - 1) + 1} / {blocks.length}
              </span>
              <button
                type="button"
                data-testid="conflict-next"
                aria-label="下一处冲突"
                title="下一处冲突（Alt+↓）"
                disabled={blocks.length <= 1}
                onClick={() => scrollToBlock(activeBlock + 1)}
                className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
              >
                <UiIcon icon={ArrowDown01Icon} size={14} strokeWidth={1.8} />
              </button>
            </span>
            <span className="min-w-0 flex-1" />
            <button
              type="button"
              data-testid="conflict-undo"
              aria-label="撤销上一次冲突选择"
              title="撤销上一次冲突块选择"
              disabled={history.length === 0 || !!busy}
              onClick={() => void undoChoice()}
              className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
            >
              <UiIcon icon={Undo02Icon} size={12} strokeWidth={1.7} />
              撤销
            </button>
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-0.5 text-[10.5px] text-muted">整文件：</span>
              {conflictFilesBlockAction(
                "当前分支",
                "conflict-file-current",
                "current",
                "border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20",
              )}
              {conflictFilesBlockAction(
                "传入",
                "conflict-file-incoming",
                "incoming",
                "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20",
              )}
              {conflictFilesBlockAction(
                "两者都保留",
                "conflict-file-both",
                "both",
                "border-line bg-panel-2 text-ink hover:bg-line/50",
              )}
            </div>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1 text-[12px] text-emerald-300">
              <UiIcon icon={CheckIcon} size={14} strokeWidth={2} />
              没有冲突标记，文件已可标记为已解决
            </span>
            <span className="min-w-0 flex-1" />
            <button
              type="button"
              data-testid="conflict-undo"
              aria-label="撤销上一次冲突选择"
              title="撤销上一次冲突块选择"
              disabled={history.length === 0 || !!busy}
              onClick={() => void undoChoice()}
              className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
            >
              <UiIcon icon={Undo02Icon} size={12} strokeWidth={1.7} />
              撤销
            </button>
            <button
              type="button"
              data-testid="conflict-mark-resolved"
              aria-label="标记为已解决并暂存"
              disabled={!!busy}
              onClick={() => void resolveConflict(target.repo, target.path, "mark")}
              className="flex h-6 items-center gap-1 rounded-md bg-emerald-500/20 px-2.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
            >
              <UiIcon icon={CheckIcon} size={13} strokeWidth={2} />
              标记为已解决并暂存
            </button>
          </>
        )}
        <button
          type="button"
          data-testid="conflict-open-editor"
          aria-label="在编辑器中打开"
          title="在编辑器中打开并手动编辑"
          onClick={() => void useWorkspace.getState().openFile(target.absPath)}
          className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={PencilEdit02Icon} size={12} strokeWidth={1.7} />
          编辑器
        </button>
      </div>

      {rebase && (
        <div
          className="mx-3 mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-200/90"
          data-testid="conflict-merge-rebase-note"
        >
          变基时 git 的 <span className="font-mono">ours</span> 是上游分支（传入版本），
          <span className="font-mono">theirs</span> 是正在重放的本地提交（当前分支版本）。
          上方按钮已按「当前分支 / 传入」语义对应，直接选择要保留的内容即可。
        </div>
      )}

      <div className="flex flex-col gap-3 p-3">
        {!binary && blocks.length > 0 && (
          <>
            {blocks.map((block) => (
              <ConflictBlockCard
                key={`${block.startLine}-${block.oursLabel}-${block.index}`}
                block={block}
                active={block.index === activeBlock}
                operation={operation}
                busy={!!busy}
                cardRef={(el) => {
                  blockRefs.current[block.index] = el;
                }}
                onActivate={() => setActiveBlock(block.index)}
                onChoose={(choice) => void chooseBlock(block, choice)}
              />
            ))}
            <div className="flex items-center justify-between rounded-md border border-line/70 bg-panel/50 px-3 py-2 text-[11px] text-muted">
              <span>
                逐块选择会立即改写工作区文件并保留撤销记录；全部处理后点击顶部「标记为已解决并暂存」完成合并。
              </span>
              <span className="flex items-center gap-1 font-mono text-[10.5px] text-muted/70">
                <UiIcon icon={ArrowUp01Icon} size={11} strokeWidth={1.8} />
                <UiIcon icon={ArrowDown01Icon} size={11} strokeWidth={1.8} />
                Alt+1/2/3 选择 · Alt+↑/↓ 切换
              </span>
            </div>
          </>
        )}
        {!binary && blocks.length === 0 && text.trim().length > 0 && (
          <details className="rounded-md border border-line bg-panel/50 px-3 py-2 text-[12px] text-muted">
            <summary className="cursor-pointer select-none">
              查看已合并的文件内容（{parsed.lines.length} 行）
            </summary>
            <pre className="mt-2 max-h-96 overflow-auto rounded bg-bg p-2 font-mono text-[11.5px] leading-5 text-ink/90">
              {text}
            </pre>
          </details>
        )}
        {!binary && blocks.length === 0 && text.trim().length === 0 && (
          <div className="rounded-md border border-line bg-panel/50 px-3 py-4 text-center text-[12px] text-muted">
            文件当前没有内容。可以标记为已解决，或打开编辑器继续修改。
          </div>
        )}
      </div>
    </div>
  );
}
