/**
 * Settings schema: a single source of truth for setting rows, search, modified
 * markers, reset-to-default and command-palette entries.
 */

import {
  ComputerTerminal01Icon,
  Database01Icon,
  Edit02Icon,
  FileSearchIcon,
  GitBranchIcon,
  InformationCircleIcon,
  KeyboardIcon,
  PaintBoardIcon,
  PuzzleIcon,
} from "@hugeicons/core-free-icons";

import {
  DEFAULT_SETTINGS,
  type CursorStyle,
  type EditorSettings,
  type GitPullMode,
  type SettingsCategory,
  type ThemeMode,
  MODULE_DESCRIPTIONS,
  MODULE_LABELS,
  type ModuleKey,
} from "./settings";

import type { IconSvgElement } from "../components/icons";

export type SettingControl =
  | "toggle"
  | "text"
  | "select"
  | "number"
  | "slider"
  | "theme"
  | "cursor"
  | "font";

export type SettingKey =
  | Exclude<keyof EditorSettings, "keybindings" | "onboarded" | "modules">
  | `modules.${ModuleKey}`;

export interface SettingOption {
  value: string;
  label: string;
}

export interface SettingDef {
  key: SettingKey;
  group: SettingsCategory;
  section?: string;
  label: string;
  description: string;
  keywords: string[];
  control: SettingControl;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: SettingOption[];
}

export interface SettingsGroupDef {
  id: SettingsCategory;
  label: string;
  icon: IconSvgElement;
  description?: string;
}

export const SETTINGS_GROUPS: SettingsGroupDef[] = [
  {
    id: "appearance",
    label: "外观",
    icon: PaintBoardIcon,
    description: "主题、字号、字体与编辑器光标外观。",
  },
  {
    id: "editor",
    label: "编辑器",
    icon: Edit02Icon,
    description: "编辑行为、缩进与自动保存。",
  },
  {
    id: "files",
    label: "文件与搜索",
    icon: FileSearchIcon,
    description: "资源管理器显示选项。",
  },
  {
    id: "git",
    label: "Git",
    icon: GitBranchIcon,
    description: "源代码管理与远程同步行为。",
  },
  {
    id: "terminal",
    label: "终端",
    icon: ComputerTerminal01Icon,
    description: "内嵌终端面板。",
  },
  {
    id: "database",
    label: "数据库",
    icon: Database01Icon,
    description: "SQL 编辑与数据浏览的安全与查询限制。",
  },
  {
    id: "modules",
    label: "模块",
    icon: PuzzleIcon,
    description: "按需开启功能模块；关闭后隐藏入口且不加载相关代码。",
  },
  {
    id: "keybindings",
    label: "快捷键",
    icon: KeyboardIcon,
    description: "查看、录制与恢复键盘快捷键。",
  },
  {
    id: "about",
    label: "更新与关于",
    icon: InformationCircleIcon,
    description: "版本、更新与应用信息。",
  },
];

export const THEME_OPTIONS: SettingOption[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

export const CURSOR_OPTIONS: SettingOption[] = [
  { value: "blink", label: "blink · 闪烁（默认）" },
  { value: "smooth", label: "smooth · 平滑呼吸" },
  { value: "phase", label: "phase · 相位渐隐" },
  { value: "expand", label: "expand · 伸缩" },
  { value: "solid", label: "solid · 常亮" },
];

export const GIT_PULL_OPTIONS: SettingOption[] = [
  { value: "auto", label: "自动（跟随 Git 配置）" },
  { value: "ff-only", label: "仅快进（ff-only）" },
  { value: "merge", label: "合并（merge）" },
  { value: "rebase", label: "变基（rebase）" },
];

export const SETTINGS_SCHEMA: SettingDef[] = [
  // 外观
  {
    key: "theme",
    group: "appearance",
    section: "主题与字体",
    label: "主题",
    description: "界面与编辑器配色；选择跟随系统时随系统深浅色切换。",
    keywords: ["theme", "主题", "外观", "深色", "浅色", "跟随系统", "dark", "light", "system"],
    control: "theme",
  },
  {
    key: "fontSize",
    group: "appearance",
    section: "主题与字体",
    label: "字号",
    description: "编辑器文字大小（像素）。",
    keywords: ["font", "size", "字号", "字体大小", "fontSize"],
    control: "number",
    min: 8,
    max: 48,
    step: 0.5,
    unit: "px",
  },
  {
    key: "fontFamily",
    group: "appearance",
    section: "主题与字体",
    label: "字体",
    description: "编辑器字体列表（CSS font-family 格式，按顺序回退）。",
    keywords: ["font", "family", "字体", "字体族", "fontFamily"],
    control: "font",
  },
  {
    key: "cursorStyle",
    group: "appearance",
    section: "主题与字体",
    label: "光标样式",
    description: "编辑器光标的动画样式，右侧实时预览。",
    keywords: ["cursor", "caret", "光标", "光标样式", "动画", "blink", "smooth", "phase", "expand", "solid"],
    control: "cursor",
    options: CURSOR_OPTIONS,
  },

  // 编辑器
  {
    key: "tabSize",
    group: "editor",
    section: "编辑",
    label: "Tab 宽度",
    description: "按 Tab 键时缩进的空格数。",
    keywords: ["tab", "indent", "缩进", "制表符", "tabSize"],
    control: "number",
    min: 1,
    max: 8,
    step: 1,
  },
  {
    key: "cursorSmoothCaretAnimation",
    group: "editor",
    section: "编辑",
    label: "光标平滑插入动画",
    description: "移动或输入时让光标平滑滑动到新位置。",
    keywords: ["cursor", "smooth", "caret", "光标", "平滑", "动画"],
    control: "toggle",
  },
  {
    key: "lineNumbers",
    group: "editor",
    section: "编辑",
    label: "显示行号",
    description: "在编辑器左侧显示行号栏。",
    keywords: ["line", "numbers", "gutter", "行号"],
    control: "toggle",
  },
  {
    key: "wordWrap",
    group: "editor",
    section: "编辑",
    label: "自动换行",
    description: "长行在编辑器宽度处自动折行。",
    keywords: ["wrap", "换行", "自动换行", "折行"],
    control: "toggle",
  },
  {
    key: "autoSave",
    group: "editor",
    section: "保存",
    label: "自动保存",
    description: "停止编辑后自动保存未保存的文件。",
    keywords: ["save", "auto", "自动保存"],
    control: "toggle",
  },
  {
    key: "autoSaveDelay",
    group: "editor",
    section: "保存",
    label: "自动保存延迟",
    description: "自动保存前等待的时间（毫秒）。",
    keywords: ["save", "delay", "自动保存", "延迟", "毫秒"],
    control: "number",
    min: 200,
    max: 10000,
    step: 100,
    unit: "ms",
  },
  {
    key: "trimTrailingWhitespace",
    group: "editor",
    section: "保存",
    label: "保存时清理行尾空白",
    description: "每次保存时删除每行末尾多余的空格与 Tab。",
    keywords: ["trim", "whitespace", "行尾", "空白", "清理"],
    control: "toggle",
  },

  // 文件与搜索
  {
    key: "showHidden",
    group: "files",
    section: "资源管理器",
    label: "显示隐藏文件",
    description: "在文件树中显示以点开头的隐藏文件（.git 目录始终隐藏）。",
    keywords: ["hidden", "dotfile", "隐藏文件", "资源管理器"],
    control: "toggle",
  },
  {
    key: "showIgnored",
    group: "files",
    section: "资源管理器",
    label: "显示被忽略文件",
    description: "显示被 .gitignore / .ignore 忽略的文件与目录。",
    keywords: ["ignored", "gitignore", "忽略文件", "资源管理器"],
    control: "toggle",
  },

  // Git
  {
    key: "gitPullMode",
    group: "git",
    section: "远程与拉取",
    label: "拉取策略",
    description: "拉取时如何整合远端提交；自动模式遵循 pull.rebase / pull.ff，分叉时弹窗选择。",
    keywords: ["git", "pull", "拉取", "合并", "变基", "rebase", "merge", "ff-only", "策略"],
    control: "select",
    options: GIT_PULL_OPTIONS,
  },

  // 终端
  {
    key: "terminalFontSize",
    group: "terminal",
    section: "终端",
    label: "终端字号",
    description: "内嵌终端文字大小（像素）。",
    keywords: ["terminal", "font", "size", "终端", "字号"],
    control: "number",
    min: 10,
    max: 24,
    step: 1,
    unit: "px",
  },

  // 数据库
  {
    key: "dbAllowWrite",
    group: "database",
    section: "写入安全",
    label: "允许数据库写操作",
    description: "默认只读。开启后 UPDATE / DELETE / DDL 仍需逐次确认，无 WHERE 的修改会额外警告。",
    keywords: ["database", "sql", "write", "数据库", "写操作", "只读", "只读模式"],
    control: "toggle",
  },
  {
    key: "dbMaxRows",
    group: "database",
    section: "查询限制",
    label: "查询结果行数上限",
    description: "单次查询最多返回的行数。",
    keywords: ["database", "rows", "limit", "数据库", "行数", "上限"],
    control: "number",
    min: 10,
    max: 100000,
    step: 100,
    unit: "行",
  },
  {
    key: "dbQueryTimeoutMs",
    group: "database",
    section: "查询限制",
    label: "查询超时",
    description: "单条 SQL 语句的最长执行时间（毫秒）。",
    keywords: ["database", "timeout", "数据库", "超时", "毫秒"],
    control: "number",
    min: 1000,
    max: 600000,
    step: 1000,
    unit: "ms",
  },

  // 模块
  ...(["git", "terminal", "database", "remote"] as ModuleKey[]).map(
    (module): SettingDef => ({
      key: `modules.${module}`,
      group: "modules",
      section: "功能模块",
      label: MODULE_LABELS[module],
      description: MODULE_DESCRIPTIONS[module],
      keywords: ["module", "模块", "开关", "启用", module, MODULE_LABELS[module]],
      control: "toggle",
    }),
  ),
];

/** Read a top-level or dotted-path setting value. */
export function getSettingValue(settings: EditorSettings, key: string): unknown {
  const parts = key.split(".");
  let current: unknown = settings;
  for (const part of parts) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** Build a settings patch for a top-level or dotted-path key (nested objects are merged). */
export function settingPatch(
  settings: EditorSettings,
  key: string,
  value: unknown,
): Partial<EditorSettings> {
  const parts = key.split(".");
  if (parts.length === 1) return { [parts[0]]: value } as Partial<EditorSettings>;
  const head = parts[0];
  const current = (settings as unknown as Record<string, unknown>)[head];
  const base = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
  return { [head]: { ...base, [parts[1]]: value } } as Partial<EditorSettings>;
}

export function defaultValueFor(key: string): unknown {
  return getSettingValue(DEFAULT_SETTINGS, key);
}

export function isSettingModified(settings: EditorSettings, def: SettingDef): boolean {
  return getSettingValue(settings, def.key) !== defaultValueFor(def.key);
}

export function optionsFor(def: SettingDef): SettingOption[] {
  if (def.control === "theme") return THEME_OPTIONS;
  if (def.control === "cursor") return CURSOR_OPTIONS;
  return def.options ?? [];
}

export function optionLabel(def: SettingDef, value: unknown): string {
  const found = optionsFor(def).find((option) => option.value === String(value));
  return found?.label ?? String(value ?? "");
}

/** Human-readable current value, used by search results and command palette entries. */
export function formatSettingValue(settings: EditorSettings, def: SettingDef): string {
  const value = getSettingValue(settings, def.key);
  if (def.control === "toggle") return value ? "已开启" : "已关闭";
  if (def.control === "theme") {
    const label = optionLabel(def, value as ThemeMode);
    return label;
  }
  if (def.control === "cursor" || def.control === "select") return optionLabel(def, value);
  if (def.control === "number" || def.control === "slider") {
    return `${String(value ?? "")}${def.unit ? ` ${def.unit}` : ""}`;
  }
  return String(value ?? "");
}

/** Text used for cross-category settings search. */
export function settingSearchHaystack(def: SettingDef): string {
  const group = SETTINGS_GROUPS.find((g) => g.id === def.group);
  return [
    def.label,
    def.description,
    def.key,
    group?.label ?? "",
    ...def.keywords,
    ...optionsFor(def).map((option) => option.label),
  ]
    .join(" ")
    .toLowerCase();
}

/** Split a query into tokens; every token must appear in the haystack. */
export function settingMatchesQuery(def: SettingDef, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = settingSearchHaystack(def);
  return tokens.every((token) => haystack.includes(token));
}

export function settingsInGroup(group: SettingsCategory): SettingDef[] {
  return SETTINGS_SCHEMA.filter((def) => def.group === group);
}

/** Current option value cast helpers for control components. */
export function cursorValue(settings: EditorSettings): CursorStyle {
  return settings.cursorStyle as CursorStyle;
}

export function themeValue(settings: EditorSettings): ThemeMode {
  return settings.theme as ThemeMode;
}

export function pullValue(settings: EditorSettings): GitPullMode {
  return settings.gitPullMode as GitPullMode;
}
