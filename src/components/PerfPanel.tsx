import { useEffect, useRef, useState } from "react";

import {
  getPerfSnapshot,
  perfStat,
  resetPerfStats,
  subscribePerf,
  type PerfMark,
  type PerfStat,
} from "../lib/perf";

interface FrameStats {
  fps: number;
  worstFrame: number;
  longFrames: number;
}

interface InputStats {
  last: number | null;
  max: number | null;
  count: number;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms >= 100) return `${ms.toFixed(0)} ms`;
  return `${ms.toFixed(1)} ms`;
}

function formatMemory(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PerfPanel({ onClose }: { onClose: () => void }) {
  const [frames, setFrames] = useState<FrameStats>({ fps: 0, worstFrame: 0, longFrames: 0 });
  const [input, setInput] = useState<InputStats>({ last: null, max: null, count: 0 });
  const [snapshot, setSnapshot] = useState<{ marks: PerfMark[]; stats: PerfStat[] }>(() =>
    getPerfSnapshot(),
  );
  const [memory, setMemory] = useState<{ used: number; total: number } | null>(null);
  const [domNodes, setDomNodes] = useState(0);

  const frameRef = useRef({ last: 0, count: 0, windowStart: 0, worst: 0, longFrames: 0 });
  const inputRef = useRef<InputStats>({ last: null, max: null, count: 0 });

  useEffect(() => subscribePerf(() => setSnapshot(getPerfSnapshot())), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const start = e.timeStamp || performance.now();
      // One rAF = the next frame; the zero-delay task runs after that frame's
      // paint, approximating keydown → pixels on screen (single-frame latency).
      requestAnimationFrame(() => {
        window.setTimeout(() => {
          const sample = Math.max(0, performance.now() - start);
          const prev = inputRef.current;
          inputRef.current = {
            last: sample,
            max: prev.max === null ? sample : Math.max(prev.max, sample),
            count: prev.count + 1,
          };
          perfStat("input-latency", sample);
        }, 0);
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    let raf = 0;
    let timer = 0;
    const tick = (now: number) => {
      const f = frameRef.current;
      if (f.last > 0) {
        const delta = now - f.last;
        if (delta > 0) {
          f.count += 1;
          if (delta > f.worst) f.worst = delta;
          if (delta > 50) f.longFrames += 1;
        }
      }
      f.last = now;
      if (f.windowStart === 0) f.windowStart = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    timer = window.setInterval(() => {
      const f = frameRef.current;
      const now = performance.now();
      const elapsed = now - f.windowStart;
      if (elapsed > 0) {
        setFrames({
          fps: (f.count * 1000) / elapsed,
          worstFrame: f.worst,
          longFrames: f.longFrames,
        });
      }
      f.windowStart = now;
      f.count = 0;
      f.worst = 0;
      f.longFrames = 0;
      setInput(inputRef.current);
      const perfMemory = (
        performance as unknown as {
          memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
        }
      ).memory;
      if (perfMemory) {
        setMemory({ used: perfMemory.usedJSHeapSize, total: perfMemory.totalJSHeapSize });
      }
      setDomNodes(document.getElementsByTagName("*").length);
    }, 400);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
    };
  }, []);

  const worstInput = input.max;
  const inputOk = worstInput !== null && worstInput < 16;

  return (
    <div
      data-testid="perf-panel"
      role="dialog"
      aria-label="性能面板"
      className="fixed top-10 right-3 z-[90] w-72 overflow-hidden rounded-lg border border-line bg-panel-2/95 text-[11px] shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-semibold tracking-wide text-ink">性能面板 · ?perf</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="重置性能统计"
            title="重置采样"
            onClick={() => {
              resetPerfStats();
              inputRef.current = { last: null, max: null, count: 0 };
              setInput(inputRef.current);
            }}
            className="rounded px-1.5 py-0.5 text-[10px] text-muted hover:bg-panel hover:text-ink"
          >
            重置
          </button>
          <button
            type="button"
            aria-label="关闭性能面板"
            title="关闭"
            onClick={onClose}
            className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      </div>
      <div className="space-y-1.5 px-3 py-2 font-mono">
        <div className="flex items-center justify-between">
          <span className="text-muted">FPS</span>
          <span className={frames.fps >= 55 || frames.fps === 0 ? "text-emerald-400" : "text-accent-2"}>
            {frames.fps.toFixed(1)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">最长帧</span>
          <span className={frames.worstFrame > 33 ? "text-red-400" : "text-ink"}>
            {formatMs(frames.worstFrame)} · 卡顿 {frames.longFrames}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">输入延迟</span>
          <span className={inputOk ? "text-emerald-400" : "text-ink"}>
            {formatMs(input.last)} / 峰值 {formatMs(input.max)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">JS 堆内存</span>
          <span className="text-ink">
            {memory ? `${formatMemory(memory.used)} / ${formatMemory(memory.total)}` : "—"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">DOM 节点</span>
          <span className="text-ink">{domNodes}</span>
        </div>

        {snapshot.stats.length > 0 && (
          <div className="border-t border-line pt-1.5">
            {snapshot.stats.map((s) => (
              <div key={s.name} className="flex items-center justify-between gap-2">
                <span className="truncate text-muted" title={s.name}>
                  {s.name}
                </span>
                <span className="shrink-0 text-ink">
                  {formatMs(s.last)}
                  {s.count > 1 ? ` · max ${formatMs(s.max)}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {snapshot.marks.length > 0 && (
          <div className="border-t border-line pt-1.5">
            {snapshot.marks.map((m) => (
              <div key={m.name} className="flex items-center justify-between gap-2">
                <span className="truncate text-muted" title={m.name}>
                  {m.name}
                </span>
                <span className="shrink-0 text-ink">
                  {m.duration !== null ? formatMs(m.duration) : `@${(m.at / 1000).toFixed(2)}s`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
