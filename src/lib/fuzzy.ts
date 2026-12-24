/** Case-insensitive subsequence match used by the inline sidebar filter. */

export function fuzzyMatch(filter: string, text: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  const t = text.toLowerCase();
  let ti = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return false;
    ti = found + 1;
  }
  return true;
}
