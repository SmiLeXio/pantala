/** Tiny lane layout for drawing a commit graph next to the log list. */

import type { GitCommit } from "./tauri";

export interface GraphRow {
  commit: GitCommit;
  /** Lane of this commit (0-based). */
  lane: number;
  /** Lanes expected before this commit was processed. */
  before: (string | null)[];
  /** Lanes expected after this commit was processed. */
  after: (string | null)[];
  /** Lanes of each parent listed in `commit.parents`. */
  parentLanes: number[];
  /** Whether the commit occupied its lane before processing (false for new roots). */
  continued: boolean;
}

export function computeGraph(commits: GitCommit[]): { rows: GraphRow[]; maxLanes: number } {
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let maxLanes = 1;
  for (const commit of commits) {
    const before = [...lanes];
    let lane = lanes.indexOf(commit.hash);
    const continued = lane >= 0;
    if (lane < 0) {
      lane = lanes.indexOf(null);
      if (lane < 0) {
        lane = lanes.length;
        lanes.push(null);
      }
    }
    const parents = commit.parents;
    lanes[lane] = parents[0] ?? null;
    const parentLanes: number[] = [];
    if (parents[0]) parentLanes.push(lane);
    for (const parent of parents.slice(1)) {
      let pl = lanes.indexOf(parent);
      if (pl < 0) {
        pl = lanes.indexOf(null);
        if (pl < 0) {
          pl = lanes.length;
          lanes.push(null);
        }
        lanes[pl] = parent;
      }
      parentLanes.push(pl);
    }
    const after = [...lanes];
    const width = Math.max(before.length, after.length, lane + 1);
    maxLanes = Math.max(maxLanes, width);
    rows.push({
      commit,
      lane,
      before,
      after,
      parentLanes,
      continued,
    });
  }
  return { rows, maxLanes };
}

export const GRAPH_COLORS = [
  "#f0b429",
  "#6ea8fe",
  "#7ee787",
  "#f78166",
  "#d2a8ff",
  "#56d4dd",
  "#ff9bce",
  "#b5cea8",
];

export function graphColor(lane: number): string {
  return GRAPH_COLORS[lane % GRAPH_COLORS.length];
}
