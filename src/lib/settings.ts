/** Editor settings stored in the user's `settings.json` (one JSON file, shared with the UI). */

export type ThemeMode = "dark" | "light" | "system";

export type GitPullMode = "auto" | "ff-only" | "merge" | "rebase";

export const GIT_PULL_MODES: readonly GitPullMode[] = ["auto", "ff-only", "merge", "rebase"];

export type CursorStyle = "blink" | "smooth" | "phase" | "expand" | "solid";

export const CURSOR_STYLES: readonly CursorStyle[] = [
  "blink",
  "smooth",
  "phase",
  "expand",
  "solid",
];

/** User overrides for keybindings: a combo string, or null to unbind. Missing key = default. */
export type KeybindingOverride = string | null;
export type KeybindingsMap = Record<string, KeybindingOverride>;

export type SettingsCategory =
  | "appearance"
  | "editor"
  | "files"
  | "git"
  | "terminal"
  | "database"
  | "keybindings"
  | "about";

export interface EditorSettings {
  theme: ThemeMode;
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  lineNumbers: boolean;
  wordWrap: boolean;
  /** Cursor blink / animation style drawn on the CodeMirror selection layer. */
  cursorStyle: CursorStyle;
  /** Smoothly slide the caret between positions while typing / moving. Default on. */
  cursorSmoothCaretAnimation: boolean;
  /** Save the active tab automatically after `autoSaveDelay` ms without edits. */
  autoSave: boolean;
  autoSaveDelay: number;
  /** Strip trailing spaces/tabs on every line when saving. */
  trimTrailingWhitespace: boolean;
  showHidden: boolean;
  showIgnored: boolean;
  /** Allow mutating SQL / DDL in the database module. Default off (read-only). */
  dbAllowWrite: boolean;
  /** Maximum rows pulled per query result in the SQL editor. */
  dbMaxRows: number;
  /** Per-statement timeout for SQL queries, in milliseconds. */
  dbQueryTimeoutMs: number;
  /** How `git pull` reconciles local and remote work (auto follows git config). */
  gitPullMode: GitPullMode;
  /** Terminal font size in pixels. */
  terminalFontSize: number;
  /** Per-command overrides for the keybinding registry (missing = default). */
  keybindings: KeybindingsMap;
}

export const DEFAULT_FONT_FAMILY =
  '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace';

export const DEFAULT_SETTINGS: EditorSettings = {
  theme: "dark",
  fontSize: 13.5,
  fontFamily: DEFAULT_FONT_FAMILY,
  tabSize: 2,
  lineNumbers: true,
  wordWrap: false,
  cursorStyle: "blink",
  cursorSmoothCaretAnimation: true,
  autoSave: false,
  autoSaveDelay: 800,
  trimTrailingWhitespace: false,
  showHidden: true,
  showIgnored: true,
  dbAllowWrite: false,
  dbMaxRows: 1000,
  dbQueryTimeoutMs: 30000,
  gitPullMode: "auto",
  terminalFontSize: 13,
  keybindings: {},
};

/** Version written to settings.json; bumped when defaults need a one-time migration. */
export const SETTINGS_VERSION = 2;

/** localStorage key used by M1 for explorer options; migrated into settings.json. */
const LEGACY_KEY = "pantala-settings-v1";

export function loadLegacySettings(): Partial<EditorSettings> {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<EditorSettings> = {};
    if (typeof data.showHidden === "boolean") out.showHidden = data.showHidden;
    if (typeof data.showIgnored === "boolean") out.showIgnored = data.showIgnored;
    return out;
  } catch {
    return {};
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Merge arbitrary JSON into a complete, validated settings object. */
export function parseSettings(raw: unknown): EditorSettings {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const theme =
    data.theme === "light" || data.theme === "dark" || data.theme === "system"
      ? data.theme
      : d.theme;
  const fontSize =
    typeof data.fontSize === "number" && Number.isFinite(data.fontSize)
      ? clamp(data.fontSize, 8, 48)
      : d.fontSize;
  const fontFamily =
    typeof data.fontFamily === "string" && data.fontFamily.trim()
      ? data.fontFamily
      : d.fontFamily;
  const cursorStyle =
    typeof data.cursorStyle === "string" &&
    (CURSOR_STYLES as readonly string[]).includes(data.cursorStyle)
      ? (data.cursorStyle as CursorStyle)
      : d.cursorStyle;
  const tabSize =
    typeof data.tabSize === "number" && Number.isFinite(data.tabSize)
      ? clamp(Math.round(data.tabSize), 1, 8)
      : d.tabSize;
  const autoSaveDelay =
    typeof data.autoSaveDelay === "number" && Number.isFinite(data.autoSaveDelay)
      ? clamp(Math.round(data.autoSaveDelay), 200, 10_000)
      : d.autoSaveDelay;
  const dbMaxRows =
    typeof data.dbMaxRows === "number" && Number.isFinite(data.dbMaxRows)
      ? clamp(Math.round(data.dbMaxRows), 10, 100000)
      : d.dbMaxRows;
  const dbQueryTimeoutMs =
    typeof data.dbQueryTimeoutMs === "number" && Number.isFinite(data.dbQueryTimeoutMs)
      ? clamp(Math.round(data.dbQueryTimeoutMs), 1000, 600000)
      : d.dbQueryTimeoutMs;
  const bool = (key: keyof EditorSettings): boolean =>
    typeof data[key] === "boolean" ? (data[key] as boolean) : (d[key] as boolean);
  const gitPullMode =
    typeof data.gitPullMode === "string" &&
    (GIT_PULL_MODES as readonly string[]).includes(data.gitPullMode)
      ? (data.gitPullMode as GitPullMode)
      : d.gitPullMode;
  const terminalFontSize =
    typeof data.terminalFontSize === "number" && Number.isFinite(data.terminalFontSize)
      ? clamp(Math.round(data.terminalFontSize), 10, 24)
      : d.terminalFontSize;
  const keybindings: KeybindingsMap = {};
  if (data.keybindings && typeof data.keybindings === "object" && !Array.isArray(data.keybindings)) {
    for (const [id, value] of Object.entries(data.keybindings as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) keybindings[id] = value.trim();
      else if (value === null) keybindings[id] = null;
    }
  }
  return {
    theme,
    fontSize,
    fontFamily,
    tabSize,
    lineNumbers: bool("lineNumbers"),
    wordWrap: bool("wordWrap"),
    cursorStyle,
    cursorSmoothCaretAnimation: bool("cursorSmoothCaretAnimation"),
    autoSave: bool("autoSave"),
    autoSaveDelay,
    trimTrailingWhitespace: bool("trimTrailingWhitespace"),
    showHidden: bool("showHidden"),
    showIgnored: bool("showIgnored"),
    dbAllowWrite: bool("dbAllowWrite"),
    dbMaxRows,
    dbQueryTimeoutMs,
    gitPullMode,
    terminalFontSize,
    keybindings,
  };
}

export function serializeSettings(settings: EditorSettings): string {
  return JSON.stringify({ settingsVersion: SETTINGS_VERSION, ...settings }, null, 2) + "\n";
}

/** Read-only view of the settings for the explorer tree (kept separate from editor options). */
export interface ListOptions {
  showHidden: boolean;
  showIgnored: boolean;
}
