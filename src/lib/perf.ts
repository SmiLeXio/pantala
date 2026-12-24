/** Lightweight performance marks/stats shared by the app and the `?perf` panel. */

export interface PerfMark {
  name: string;
  at: number;
  duration: number | null;
}

export interface PerfStat {
  name: string;
  last: number;
  max: number;
  count: number;
}

const marks = new Map<string, PerfMark>();
const stats = new Map<string, PerfStat>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function subscribePerf(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Record the first time a named startup milestone is reached. */
export function perfMark(name: string): void {
  if (marks.has(name)) return;
  marks.set(name, { name, at: performance.now(), duration: null });
  notify();
}

/** Record a one-off duration in milliseconds (milliseconds since `performance.now() === 0`). */
export function perfDuration(name: string, ms: number): void {
  marks.set(name, { name, at: performance.now(), duration: ms });
  notify();
}

/** Feed a sample into a rolling "last / max / count" stat. */
export function perfStat(name: string, ms: number): void {
  const prev = stats.get(name);
  if (prev) {
    prev.last = ms;
    prev.max = Math.max(prev.max, ms);
    prev.count += 1;
  } else {
    stats.set(name, { name, last: ms, max: ms, count: 1 });
  }
  notify();
}

export function getPerfSnapshot(): { marks: PerfMark[]; stats: PerfStat[] } {
  return {
    marks: [...marks.values()].sort((a, b) => a.at - b.at),
    stats: [...stats.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function resetPerfStats(): void {
  for (const stat of stats.values()) {
    stat.last = 0;
    stat.max = 0;
    stat.count = 0;
  }
  notify();
}

/** True when the app was opened with `?perf` in the URL. */
export function isPerfRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("perf");
  } catch {
    return false;
  }
}

// Small diagnostics hook (used by the perf panel and performance benchmarks).
if (typeof window !== "undefined") {
  (window as unknown as {
    __pantalaPerf?: {
      snapshot: typeof getPerfSnapshot;
      reset: typeof resetPerfStats;
      mark: typeof perfMark;
    };
  }).__pantalaPerf = {
    snapshot: getPerfSnapshot,
    reset: resetPerfStats,
    mark: perfMark,
  };
}
