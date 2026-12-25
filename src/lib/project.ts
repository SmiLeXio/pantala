/** Helpers for project root lookup and name-derived project icons. */

export interface ProjectLike {
  path: string;
  name: string;
  color: string;
}

export function normProjectPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Find the project root containing `path` (longest matching root wins). */
export function rootForPath<T extends ProjectLike>(
  roots: T[],
  path: string | null | undefined,
): T | null {
  if (!path) return null;
  const target = normProjectPath(path);
  let best: T | null = null;
  let bestLen = -1;
  for (const root of roots) {
    const r = normProjectPath(root.path);
    if ((target === r || target.startsWith(r + "/")) && r.length > bestLen) {
      best = root;
      bestLen = r.length;
    }
  }
  return best;
}

/** Return the active project, falling back to the first root when unset or stale. */
export function activeRootOf<T extends ProjectLike>(
  roots: T[],
  activeRootPath: string | null | undefined,
): T | null {
  if (roots.length === 0) return null;
  if (activeRootPath) {
    const wanted = normProjectPath(activeRootPath);
    const hit = roots.find((root) => normProjectPath(root.path) === wanted);
    if (hit) return hit;
  }
  return roots[0];
}

/** Derive a compact badge label from a project folder name (e.g. "admap-pmp-service" -> "AS"). */
export function projectInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/[\s._\-+/\\]+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = Array.from(parts[0])[0] ?? "";
    const last = Array.from(parts[parts.length - 1])[0] ?? "";
    return (first + last).toUpperCase();
  }
  const chars = Array.from(trimmed);
  return chars.slice(0, 2).join("").toUpperCase();
}
