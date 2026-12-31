import { useEffect, useMemo, useState } from "react";
import { Alert02Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";

import { gotoLineInPane } from "../lib/editorStates";
import { repoForPath, useGit } from "../stores/git";
import { useWorkspace, type PaneId } from "../stores/workspace";

function norm(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

const MARKER_RE = /^(<{7}|={7}|>{7})/;

function findMarkerLines(content: string): number[] {
  if (!content.includes("<<<<<<<") && !content.includes(">>>>>>>")) {
    return [];
  }
  const lines = content.split("\n");
  const result: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (MARKER_RE.test(lines[i])) result.push(i + 1);
  }
  return result;
}

function jumpToLine(paneId: PaneId, line: number) {
  let attempts = 0;
  const run = () => {
    if (gotoLineInPane(paneId, line, 1)) return;
    attempts += 1;
    if (attempts <= 30) requestAnimationFrame(run);
  };
  requestAnimationFrame(run);
}

/** Inline guidance shown above the editor when the active file has conflict markers. */
export function ConflictBanner({ paneId }: { paneId: PaneId }) {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === s.paneActive[paneId]) ?? null);
  const repos = useGit((s) => s.repos);
  const resolveConflict = useGit((s) => s.resolveConflict);
  const busy = useGit((s) => s.busy);
  const gitEnabled = useWorkspace((s) => s.settings.modules.git);
  const [index, setIndex] = useState(0);

  const conflict = useMemo(() => {
    if (!tab) return null;
    const target = norm(tab.path);
    for (const [root, status] of Object.entries(repos)) {
      const hit = status.conflicted.find((c) => norm(c.absPath) === norm(target));
      if (hit) return { repo: root, path: hit.path };
    }
    return null;
  }, [repos, tab]);

  const markers = useMemo(() => (tab ? findMarkerLines(tab.content) : []), [tab]);
  const blockStarts = useMemo(
    () => markers.filter((line) => tab?.content.split("\n")[line - 1]?.startsWith("<<<<<<<")).length,
    [markers, tab],
  );

  useEffect(() => {
    setIndex(0);
  }, [tab?.path]);

  if (!gitEnabled || !tab || (!conflict && markers.length === 0)) return null;

  const currentIndex = markers.length > 0 ? Math.min(index, markers.length - 1) : 0;
  const step = (dir: 1 | -1) => {
    if (markers.length === 0) return;
    const next = (currentIndex + dir + markers.length) % markers.length;
    setIndex(next);
    jumpToLine(paneId, markers[next]);
  };
  const blocks = blockStarts > 0 ? blockStarts : Math.ceil(markers.length / 3) || 1;
  const resolved = markers.length === 0;
  const canMarkResolved = !!conflict && resolved && !busy;
  const repoKey = tab ? (conflict?.repo ?? repoForPath(repos, tab.path)) : null;
  const operation = conflict ? (repos[conflict.repo]?.operation ?? null) : null;

  return (
    <div
      data-testid="conflict-banner"
      role="status"
      className={`flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-[11px] ${
        resolved
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-red-500/35 bg-red-500/10 text-red-300"
      }`}
    >
      <UiIcon icon={Alert02Icon} size={14} strokeWidth={1.7} className="shrink-0" />
      {resolved ? (
        <span>冲突标记已清除。确认内容无误后，标记为已解决以暂存文件。</span>
      ) : (
        <span>
          检测到 {blocks} 处未解决的合并冲突。编辑并删除冲突标记，或直接采用一侧的版本，再暂存文件完成解决。
        </span>
      )}
      {conflict && operation === "rebase" && (
        <span className="text-[10px] text-amber-300/90" data-testid="conflict-banner-rebase-note">
          变基时「当前分支版本」指正在重放的本地提交（git theirs），「传入版本」指上游分支（git ours）。
        </span>
      )}
      {markers.length > 0 && (
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label="上一处冲突标记"
            title="上一处冲突标记"
            onClick={() => step(-1)}
            className="rounded border border-current/30 px-1.5 py-0.5 hover:bg-black/10"
          >
            上一处
          </button>
          <button
            type="button"
            aria-label="下一处冲突标记"
            title="下一处冲突标记"
            onClick={() => step(1)}
            className="rounded border border-current/30 px-1.5 py-0.5 hover:bg-black/10"
          >
            下一处
          </button>
          <span className="font-mono text-[10px] opacity-80">
            {currentIndex + 1}/{markers.length}
          </span>
        </span>
      )}
      {conflict && (
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="conflict-banner-current"
            aria-label="采用当前分支的版本"
            title={
              operation === "rebase"
                ? "采用当前分支的版本（变基时对应 git --theirs，即正在重放的本地提交）"
                : "采用当前分支的版本（git --ours）"
            }
            disabled={!!busy}
            onClick={() => {
              if (repoKey) void resolveConflict(repoKey, conflict.path, "current");
            }}
            className="rounded border border-current/30 px-1.5 py-0.5 hover:bg-black/10 disabled:opacity-40"
          >
            当前分支版本
          </button>
          <button
            type="button"
            data-testid="conflict-banner-incoming"
            aria-label="采用传入的版本"
            title={
              operation === "rebase"
                ? "采用传入的版本（变基时对应 git --ours，即上游分支）"
                : "采用传入的版本（git --theirs）"
            }
            disabled={!!busy}
            onClick={() => {
              if (repoKey) void resolveConflict(repoKey, conflict.path, "incoming");
            }}
            className="rounded border border-current/30 px-1.5 py-0.5 hover:bg-black/10 disabled:opacity-40"
          >
            传入版本
          </button>
          <button
            type="button"
            data-testid="conflict-banner-both"
            aria-label="两者都保留"
            title="保留双方内容并移除冲突标记"
            disabled={!!busy}
            onClick={() => {
              if (repoKey) void resolveConflict(repoKey, conflict.path, "both");
            }}
            className="rounded border border-current/30 px-1.5 py-0.5 hover:bg-black/10 disabled:opacity-40"
          >
            两者都保留
          </button>
          <button
            type="button"
            aria-label="标记冲突已解决"
            title={resolved ? "暂存该文件并标记为已解决" : "请先清除文件中的冲突标记"}
            disabled={!canMarkResolved}
            onClick={() => {
              if (repoKey) void resolveConflict(repoKey, conflict.path, "mark");
            }}
            className="rounded bg-emerald-500/20 px-2 py-0.5 font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            标记为已解决
          </button>
        </span>
      )}
    </div>
  );
}
