/**
 * Settings schema: a single source of truth for setting rows, search, modified
 * markers, reset-to-default and command-palette entries.
 */

import {
  BookEditIcon,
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
    id: "markdown",
    label: "Markdown",
    icon: BookEditIcon,
    description: "Markdown 阅读、聚焦编辑与写作体验。",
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

export const MARKDOWN_SPLIT_OPTIONS: SettingOption[] = [
  { value: "right", label: "右侧（默认）" },
  { value: "left", label: "左侧" },
  { value: "top", label: "上方" },
  { value: "bottom", label: "下方" },
];

export const MARKDOWN_WIDTH_OPTIONS: SettingOption[] = [
  { value: "standard", label: "标准（880px）" },
  { value: "wide", label: "较宽（1120px）" },
  { value: "full", label: "铺满窗口" },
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


  // Markdown
  {
    key: "markdownSplitPosition",
    group: "markdown",
    section: "视图",
    label: "分栏预览位置",
    description: "分栏模式中预览面板相对源码的位置。",
    keywords: ["markdown", "split", "分栏", "预览", "位置", "md"],
    control: "select",
    options: MARKDOWN_SPLIT_OPTIONS,
  },
  {
    key: "markdownFontSize",
    group: "markdown",
    section: "排版",
    label: "正文字号",
    description: "Markdown 阅读视图正文字号（与编辑器字号独立）。",
    keywords: ["markdown", "font", "size", "字号", "正文", "阅读"],
    control: "number",
    min: 12,
    max: 32,
    step: 1,
    unit: "px",
  },
  {
    key: "markdownFontFamily",
    group: "markdown",
    section: "排版",
    label: "正文字体",
    description: "Markdown 阅读视图正文字体（CSS font-family，留空跟随界面字体）。",
    keywords: ["markdown", "font", "family", "字体", "正文"],
    control: "font",
  },
  {
    key: "markdownWidth",
    group: "markdown",
    section: "排版",
    label: "正文宽度",
    description: "阅读视图中正文区域的最大宽度。",
    keywords: ["markdown", "width", "宽度", "正文", "布局"],
    control: "select",
    options: MARKDOWN_WIDTH_OPTIONS,
  },
  {
    key: "markdownTableFit",
    group: "markdown",
    section: "排版",
    label: "表格不超出正文宽度",
    description: "宽表格折行适配正文宽度，仍放不下时在表格内部横向滚动。",
    keywords: ["markdown", "table", "表格", "宽度", "换行"],
    control: "toggle",
  },
  {
    key: "markdownStrictLineBreaks",
    group: "markdown",
    section: "排版",
    label: "严格换行",
    description: "将源码中的单个换行渲染为硬换行。",
    keywords: ["markdown", "line", "break", "换行", "严格换行"],
    control: "toggle",
  },
  {
    key: "markdownFrontMatterVertical",
    group: "markdown",
    section: "排版",
    label: "Front Matter 竖排显示",
    description: "将文档顶部的 YAML Front Matter 渲染为竖排属性列表。",
    keywords: ["markdown", "frontmatter", "yaml", "属性", "竖排"],
    control: "toggle",
  },
  {
    key: "markdownHeadingNumbers",
    group: "markdown",
    section: "排版",
    label: "标题编号",
    description: "在阅读视图中为标题自动添加层级编号（如 1.2）。",
    keywords: ["markdown", "heading", "编号", "标题"],
    control: "toggle",
  },
  {
    key: "markdownFocusMode",
    group: "markdown",
    section: "写作",
    label: "专注模式",
    description: "淡化非当前段落，专注当前块（F8 可快速切换）。",
    keywords: ["markdown", "focus", "专注", "写作", "F8"],
    control: "toggle",
  },
  {
    key: "markdownTypewriterMode",
    group: "markdown",
    section: "写作",
    label: "打字机模式",
    description: "让当前编辑块始终垂直居中（F9 可快速切换）。",
    keywords: ["markdown", "typewriter", "打字机", "居中", "F9"],
    control: "toggle",
  },
  {
    key: "markdownFormatToolbar",
    group: "markdown",
    section: "写作",
    label: "浮动格式工具栏",
    description: "在聚焦模式选中文字时于选区附近显示粗体 / 斜体 / 链接等按钮。",
    keywords: ["markdown", "toolbar", "格式", "工具栏", "选区"],
    control: "toggle",
  },
  {
    key: "markdownWritingShortcuts",
    group: "markdown",
    section: "写作",
    label: "写作快捷键",
    description: "在 Markdown 源码与聚焦模式启用 Ctrl+B / I / 1-6 等写作快捷键（关闭后保留编辑器默认键位）。",
    keywords: ["markdown", "shortcut", "快捷键", "写作", "Ctrl+B"],
    control: "toggle",
  },
  {
    key: "markdownToc",
    group: "markdown",
    section: "预览",
    label: "标题目录（TOC）",
    description: "在阅读视图左侧悬浮显示标题目录，可钉住并拖动宽度。",
    keywords: ["markdown", "toc", "目录", "大纲", "标题"],
    control: "toggle",
  },
  {
    key: "markdownLineNumbers",
    group: "markdown",
    section: "预览",
    label: "聚焦模式显示行号",
    description: "在聚焦模式块左侧显示对应源码行号。",
    keywords: ["markdown", "line", "numbers", "行号"],
    control: "toggle",
  },
  {
    key: "markdownRemoteImages",
    group: "markdown",
    section: "预览",
    label: "加载网络图片",
    description: "允许预览加载 http(s) 远程图片；关闭后仅显示占位文本。",
    keywords: ["markdown", "image", "图片", "网络", "远程"],
    control: "toggle",
  },
  {
    key: "markdownImageDirTemplate",
    group: "markdown",
    section: "预览",
    label: "粘贴图片目录模板",
    description: "粘贴截图的保存目录（相对文档目录），支持 ${filename} 与 ${date}。",
    keywords: ["markdown", "paste", "image", "粘贴", "图片", "目录", "模板"],
    control: "text",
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
