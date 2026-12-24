/** Stable per-root colour palette. The colour travels with the root through session data. */

export const ROOT_COLORS = [
  "#f0b429", // amber
  "#5aa2f0", // blue
  "#7bd88f", // green
  "#e8775a", // coral
  "#b98cf0", // violet
  "#e86ba8", // pink
  "#4ec9b0", // teal
  "#d7a45a", // sand
];

export function pickRootColor(used: string[]): string {
  for (const color of ROOT_COLORS) {
    if (!used.includes(color)) return color;
  }
  return ROOT_COLORS[used.length % ROOT_COLORS.length];
}
