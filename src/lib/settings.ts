/** Editor settings stored in the user's `settings.json` (one JSON file, shared with the UI). */

export type ThemeMode = "dark" | "light" | "system";

export type GitPullMode = "auto" | "ff-only" | "merge" | "rebase";

export const GIT_PULL_MODES: readonly GitPullMode[] = ["auto", "ff-only", "merge", "rebase"];

export type CursorStyle = "blink" | "smooth" | "phase" | "expand" | "solid";

export type MarkdownSplitPosition = "right" | "left" | "top" | "bottom";
export type MarkdownWidth = "standard" | "wide" | "full";

export const MARKDOWN_SPLIT_POSITIONS: readonly MarkdownSplitPosition[] = ["right", "left", "top", "bottom"];
export const MARKDOWN_WIDTHS: readonly MarkdownWidth[] = ["standard", "wide", "full"];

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

/** Optional feature modules; disabled modules hide their entry points and load no code. */
export type ModuleKey = "git" | "terminal" | "database" | "remote";

export interface ModuleSettings {
  git: boolean;
  terminal: boolean;
  database: boolean;
  remote: boolean;
}

export const DEFAULT_MODULES: ModuleSettings = {
  git: true,
  terminal: true,
  database: false,
  remote: false,
};

export const MODULE_KEYS: readonly ModuleKey[] = ["git", "terminal", "database", "remote"];

export const MODULE_LABELS: Record<ModuleKey, string> = {
  git: "Git",
  terminal: "终端",
  database: "数据库",
  remote: "SSH 远程",
};

export const MODULE_DESCRIPTIONS: Record<ModuleKey, string> = {
  git: "源代码管理入口、Git 面板与状态栏分支信息",
  terminal: "内嵌终端面板与底部 Git 输出",
  database: "SQL 编辑、数据浏览与连接导入",
  remote: "主机库、SFTP 文件传输与脚本",
};

export type SettingsCategory =
  | "appearance"
  | "editor"
  | "markdown"
  | "files"
  | "git"
  | "terminal"
  | "database"
  | "modules"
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
  /** Position of the rendered preview relative to the source in Markdown split mode. */
  markdownSplitPosition: MarkdownSplitPosition;
  /** Body font family in Markdown reading view; empty = follow UI font. */
  markdownFontFamily: string;
  /** Body font size in the Markdown reading view (px). */
  markdownFontSize: number;
  /** Document width in the Markdown reading view. */
  markdownWidth: MarkdownWidth;
  /** Wrap wide tables to the body width, falling back to horizontal scroll inside the table. */
  markdownTableFit: boolean;
  /** Dim everything except the active block in Markdown focus mode (F8). */
  markdownFocusMode: boolean;
  /** Keep the active block vertically centered in Markdown focus mode (F9). */
  markdownTypewriterMode: boolean;
  /** Allow loading remote http(s) images in Markdown previews. */
  markdownRemoteImages: boolean;
  /** Show the floating inline formatting toolbar when text is selected. */
  markdownFormatToolbar: boolean;
  /** Enable Markdown writing shortcuts (Ctrl+B / I / 1-6 etc). */
  markdownWritingShortcuts: boolean;
  /** Floating outline (TOC) beside the Markdown preview. */
  markdownToc: boolean;
  /** Show source line numbers beside blocks in Markdown focus mode. */
  markdownLineNumbers: boolean;
  /** Treat single newlines as hard line breaks. */
  markdownStrictLineBreaks: boolean;
  /** Render YAML front matter as a vertical property list. */
  markdownFrontMatterVertical: boolean;
  /** Prefix rendered headings with hierarchical numbers. */
  markdownHeadingNumbers: boolean;
  /** Directory template for pasted images (`${filename}`, `${date}` supported). */
  markdownImageDirTemplate: string;
  /** Per-command overrides for the keybinding registry (missing = default). */
  keybindings: KeybindingsMap;
  /** Feature modules that can be turned on or off from onboarding / settings. */
  modules: ModuleSettings;
  /** Whether the first-run setup wizard has been completed. */
  onboarded: boolean;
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
  markdownSplitPosition: "right",
  markdownFontFamily: "",
  markdownFontSize: 15,
  markdownWidth: "standard",
  markdownTableFit: true,
  markdownFocusMode: false,
  markdownTypewriterMode: false,
  markdownRemoteImages: true,
  markdownFormatToolbar: true,
  markdownWritingShortcuts: true,
  markdownToc: false,
  markdownLineNumbers: false,
  markdownStrictLineBreaks: false,
  markdownFrontMatterVertical: false,
  markdownHeadingNumbers: false,
  markdownImageDirTemplate: "${filename}.assets",
  keybindings: {},
  modules: { ...DEFAULT_MODULES },
  onboarded: false,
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
  const markdownSplitPosition =
    typeof data.markdownSplitPosition === "string" &&
    (MARKDOWN_SPLIT_POSITIONS as readonly string[]).includes(data.markdownSplitPosition)
      ? (data.markdownSplitPosition as MarkdownSplitPosition)
      : d.markdownSplitPosition;
  const markdownFontFamily =
    typeof data.markdownFontFamily === "string" ? data.markdownFontFamily.trim() : d.markdownFontFamily;
  const markdownFontSize =
    typeof data.markdownFontSize === "number" && Number.isFinite(data.markdownFontSize)
      ? clamp(Math.round(data.markdownFontSize), 12, 32)
      : d.markdownFontSize;
  const markdownWidth =
    typeof data.markdownWidth === "string" &&
    (MARKDOWN_WIDTHS as readonly string[]).includes(data.markdownWidth)
      ? (data.markdownWidth as MarkdownWidth)
      : d.markdownWidth;
  const markdownImageDirTemplate =
    typeof data.markdownImageDirTemplate === "string" && data.markdownImageDirTemplate.trim()
      ? data.markdownImageDirTemplate.trim()
      : d.markdownImageDirTemplate;
  const keybindings: KeybindingsMap = {};
  if (data.keybindings && typeof data.keybindings === "object" && !Array.isArray(data.keybindings)) {
    for (const [id, value] of Object.entries(data.keybindings as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) keybindings[id] = value.trim();
      else if (value === null) keybindings[id] = null;
    }
  }
  const modulesRaw =
    data.modules && typeof data.modules === "object" && !Array.isArray(data.modules)
      ? (data.modules as Record<string, unknown>)
      : {};
  const modules: ModuleSettings = {
    git: typeof modulesRaw.git === "boolean" ? modulesRaw.git : d.modules.git,
    terminal: typeof modulesRaw.terminal === "boolean" ? modulesRaw.terminal : d.modules.terminal,
    database: typeof modulesRaw.database === "boolean" ? modulesRaw.database : d.modules.database,
    remote: typeof modulesRaw.remote === "boolean" ? modulesRaw.remote : d.modules.remote,
  };
  const onboarded = typeof data.onboarded === "boolean" ? data.onboarded : d.onboarded;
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
    markdownSplitPosition,
    markdownFontFamily,
    markdownFontSize,
    markdownWidth,
    markdownTableFit: bool("markdownTableFit"),
    markdownFocusMode: bool("markdownFocusMode"),
    markdownTypewriterMode: bool("markdownTypewriterMode"),
    markdownRemoteImages: bool("markdownRemoteImages"),
    markdownFormatToolbar: bool("markdownFormatToolbar"),
    markdownWritingShortcuts: bool("markdownWritingShortcuts"),
    markdownToc: bool("markdownToc"),
    markdownLineNumbers: bool("markdownLineNumbers"),
    markdownStrictLineBreaks: bool("markdownStrictLineBreaks"),
    markdownFrontMatterVertical: bool("markdownFrontMatterVertical"),
    markdownHeadingNumbers: bool("markdownHeadingNumbers"),
    markdownImageDirTemplate,
    keybindings,
    modules,
    onboarded,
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
