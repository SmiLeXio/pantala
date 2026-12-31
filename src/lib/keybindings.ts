/**
 * Keybinding registry: one metadata entry per bindable command.
 *
 * Defaults + user overrides (persisted in settings.json as `keybindings`) are
 * resolved into a `combo -> command` index. Global shortcuts dispatch through
 * `handleGlobalKeyDown`; the few user-bindable editor shortcuts are wired into
 * CodeMirror via `editorKeymapBindings`. Commands handled by CodeMirror's
 * built-in keymap are listed with `allowUser: false` for discoverability.
 */

import type { KeybindingsMap } from "./settings";
import { isMarkdownPath } from "./languages";
import { notify } from "./notify";
import { useGit } from "../stores/git";
import { useSearch } from "../stores/search";
import { useWorkspace } from "../stores/workspace";

export type KeybindingScope = "global" | "editor" | "markdown";

export interface KeybindingDef {
  id: string;
  group: string;
  label: string;
  /** Canonical combo strings; the first is the primary default. */
  defaultKeys: string[];
  scope: KeybindingScope;
  allowUser: boolean;
  /** Shown for locked (display-only) commands. */
  note?: string;
}

export const KEYBINDING_GROUPS = ["文件", "导航与面板", "编辑", "布局与 Git", "Markdown"] as const;

export const KEYBINDINGS: KeybindingDef[] = [
  // 文件
  { id: "file.save", group: "文件", label: "保存当前文件", defaultKeys: ["Ctrl+S"], scope: "global", allowUser: true },
  { id: "file.saveAll", group: "文件", label: "保存所有未保存的文件", defaultKeys: ["Ctrl+Shift+S"], scope: "global", allowUser: true },
  { id: "file.closeTab", group: "文件", label: "关闭当前标签页", defaultKeys: ["Ctrl+W"], scope: "global", allowUser: true },
  { id: "settings.open", group: "文件", label: "打开设置", defaultKeys: ["Ctrl+,"], scope: "global", allowUser: true },
  { id: "settings.openFile", group: "文件", label: "打开设置文件 settings.json", defaultKeys: ["Ctrl+Shift+,"], scope: "global", allowUser: true },

  // 导航与面板
  { id: "nav.quickOpen", group: "导航与面板", label: "快速打开文件（跨项目）", defaultKeys: ["Ctrl+P"], scope: "global", allowUser: true },
  { id: "nav.commandPalette", group: "导航与面板", label: "命令面板", defaultKeys: ["Ctrl+Shift+P"], scope: "global", allowUser: true },
  { id: "nav.globalSearch", group: "导航与面板", label: "全局内容搜索", defaultKeys: ["Ctrl+Shift+F"], scope: "global", allowUser: true },
  { id: "nav.gotoLine", group: "导航与面板", label: "跳转到行", defaultKeys: ["Ctrl+G"], scope: "global", allowUser: true },
  { id: "nav.nextTab", group: "导航与面板", label: "切换到下一个标签页", defaultKeys: ["Ctrl+Tab"], scope: "global", allowUser: true },
  { id: "nav.prevTab", group: "导航与面板", label: "切换到上一个标签页", defaultKeys: ["Ctrl+Shift+Tab"], scope: "global", allowUser: true },
  { id: "view.toggleSidebar", group: "导航与面板", label: "显示 / 隐藏侧栏", defaultKeys: ["Ctrl+B"], scope: "global", allowUser: true },
  { id: "view.explorer", group: "导航与面板", label: "切换到资源管理器", defaultKeys: ["Ctrl+Shift+E"], scope: "global", allowUser: true },
  { id: "view.scm", group: "导航与面板", label: "切换到源代码管理", defaultKeys: ["Ctrl+Shift+G"], scope: "global", allowUser: true },
  { id: "view.toggleTerminal", group: "导航与面板", label: "显示 / 隐藏底部终端面板", defaultKeys: ["Ctrl+`"], scope: "global", allowUser: true },
  { id: "settings.shortcuts", group: "导航与面板", label: "打开设置：快捷键", defaultKeys: ["F1"], scope: "global", allowUser: true },

  // 编辑
  { id: "editor.find", group: "编辑", label: "查找", defaultKeys: ["Ctrl+F"], scope: "global", allowUser: true },
  { id: "editor.replace", group: "编辑", label: "查找和替换", defaultKeys: ["Ctrl+H"], scope: "global", allowUser: true },
  { id: "editor.selectNextOccurrence", group: "编辑", label: "选中下一个相同词（多光标）", defaultKeys: ["Ctrl+D"], scope: "editor", allowUser: true },
  { id: "editor.addCursorAbove", group: "编辑", label: "在上方添加光标", defaultKeys: ["Ctrl+Alt+ArrowUp"], scope: "editor", allowUser: true },
  { id: "editor.addCursorBelow", group: "编辑", label: "在下方添加光标", defaultKeys: ["Ctrl+Alt+ArrowDown"], scope: "editor", allowUser: true },
  { id: "editor.toggleComment", group: "编辑", label: "切换行注释", defaultKeys: ["Ctrl+/"], scope: "editor", allowUser: false, note: "由编辑器内置键位处理，暂不支持自定义" },
  { id: "editor.undo", group: "编辑", label: "撤销", defaultKeys: ["Ctrl+Z"], scope: "editor", allowUser: false, note: "由编辑器内置键位处理，暂不支持自定义" },
  { id: "editor.redo", group: "编辑", label: "重做", defaultKeys: ["Ctrl+Y"], scope: "editor", allowUser: false, note: "由编辑器内置键位处理，暂不支持自定义" },
  { id: "editor.indent", group: "编辑", label: "缩进", defaultKeys: ["Tab"], scope: "editor", allowUser: false, note: "由编辑器内置键位处理，暂不支持自定义" },
  { id: "editor.outdent", group: "编辑", label: "反缩进", defaultKeys: ["Shift+Tab"], scope: "editor", allowUser: false, note: "由编辑器内置键位处理，暂不支持自定义" },

  // 布局与 Git
  { id: "view.toggleSplit", group: "布局与 Git", label: "拆分 / 关闭左右分栏", defaultKeys: ["Ctrl+\\"], scope: "global", allowUser: true },
  { id: "git.submit", group: "布局与 Git", label: "在提交信息框中提交", defaultKeys: ["Ctrl+Enter"], scope: "global", allowUser: false, note: "在 Git 提交信息框内生效" },
  { id: "global.closeOverlay", group: "布局与 Git", label: "关闭对话框 / 差异视图 / 审阅模式", defaultKeys: ["Esc"], scope: "global", allowUser: false, note: "由各对话框处理，暂不支持自定义" },
  { id: "dev.perfPanel", group: "布局与 Git", label: "性能面板（?perf）", defaultKeys: ["F2"], scope: "global", allowUser: true },
  // Markdown 模式与写作
  { id: "markdown.mode.code", group: "Markdown", label: "Markdown：代码模式", defaultKeys: ["Shift+Alt+1"], scope: "markdown", allowUser: true },
  { id: "markdown.mode.split", group: "Markdown", label: "Markdown：分栏模式", defaultKeys: ["Shift+Alt+2"], scope: "markdown", allowUser: true },
  { id: "markdown.mode.focus", group: "Markdown", label: "Markdown：聚焦模式", defaultKeys: ["Shift+Alt+3"], scope: "markdown", allowUser: true },
  { id: "markdown.bold", group: "Markdown", label: "写作：粗体", defaultKeys: ["Ctrl+B"], scope: "markdown", allowUser: true },
  { id: "markdown.italic", group: "Markdown", label: "写作：斜体", defaultKeys: ["Ctrl+I"], scope: "markdown", allowUser: true },
  { id: "markdown.inlineCode", group: "Markdown", label: "写作：行内代码", defaultKeys: ["Ctrl+Shift+C"], scope: "markdown", allowUser: true },
  { id: "markdown.strikethrough", group: "Markdown", label: "写作：删除线", defaultKeys: ["Ctrl+Shift+S"], scope: "markdown", allowUser: true },
  { id: "markdown.link", group: "Markdown", label: "写作：插入链接", defaultKeys: ["Ctrl+K"], scope: "markdown", allowUser: true },
  { id: "markdown.h1", group: "Markdown", label: "写作：一级标题", defaultKeys: ["Ctrl+1"], scope: "markdown", allowUser: true },
  { id: "markdown.h2", group: "Markdown", label: "写作：二级标题", defaultKeys: ["Ctrl+2"], scope: "markdown", allowUser: true },
  { id: "markdown.h3", group: "Markdown", label: "写作：三级标题", defaultKeys: ["Ctrl+3"], scope: "markdown", allowUser: true },
  { id: "markdown.h4", group: "Markdown", label: "写作：四级标题", defaultKeys: ["Ctrl+4"], scope: "markdown", allowUser: true },
  { id: "markdown.h5", group: "Markdown", label: "写作：五级标题", defaultKeys: ["Ctrl+5"], scope: "markdown", allowUser: true },
  { id: "markdown.h6", group: "Markdown", label: "写作：六级标题", defaultKeys: ["Ctrl+6"], scope: "markdown", allowUser: true },
  { id: "markdown.paragraph", group: "Markdown", label: "写作：正文段落", defaultKeys: ["Ctrl+0"], scope: "markdown", allowUser: true },
  { id: "markdown.table", group: "Markdown", label: "写作：插入表格", defaultKeys: ["Ctrl+T"], scope: "markdown", allowUser: true },
  { id: "markdown.codeBlock", group: "Markdown", label: "写作：代码块", defaultKeys: ["Ctrl+Shift+K"], scope: "markdown", allowUser: true },
  { id: "markdown.mathBlock", group: "Markdown", label: "写作：公式块", defaultKeys: ["Ctrl+Shift+M"], scope: "markdown", allowUser: true },
  { id: "markdown.quote", group: "Markdown", label: "写作：切换引用", defaultKeys: ["Ctrl+Shift+Q"], scope: "markdown", allowUser: true },
  { id: "markdown.ol", group: "Markdown", label: "写作：有序列表", defaultKeys: ["Ctrl+Shift+]"], scope: "markdown", allowUser: true },
  { id: "markdown.ul", group: "Markdown", label: "写作：无序列表", defaultKeys: ["Ctrl+Shift+["], scope: "markdown", allowUser: true },
  { id: "markdown.task", group: "Markdown", label: "写作：任务列表", defaultKeys: ["Alt+X"], scope: "markdown", allowUser: true },
  { id: "markdown.image", group: "Markdown", label: "写作：插入图片", defaultKeys: ["Ctrl+Shift+I"], scope: "markdown", allowUser: true },
  { id: "markdown.toggleFocus", group: "Markdown", label: "写作：切换专注模式", defaultKeys: ["F8"], scope: "markdown", allowUser: true },
  { id: "markdown.toggleTypewriter", group: "Markdown", label: "写作：切换打字机模式", defaultKeys: ["F9"], scope: "markdown", allowUser: true },
]


const DEF_BY_ID = new Map(KEYBINDINGS.map((def) => [def.id, def]));

const CODE_KEYS: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: "Space",
};

const SPECIAL_KEYS = new Set([
  "Tab",
  "Enter",
  "Escape",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

function baseKeyFromEvent(e: KeyboardEvent): string | null {
  const code = e.code || "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key;
  if (SPECIAL_KEYS.has(e.key)) return e.key;
  if (CODE_KEYS[code]) return CODE_KEYS[code];
  if (e.key === " ") return "Space";
  if (e.key.length === 1) {
    const upper = e.key.toUpperCase();
    if (/^[A-Z0-9]$/.test(upper)) return upper;
    return e.key;
  }
  return null;
}

/** Convert a keyboard event into the canonical combo string, or null for a bare modifier. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  const base = baseKeyFromEvent(e);
  if (!base) return null;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push("Ctrl");
  if (e.shiftKey) mods.push("Shift");
  if (e.altKey) mods.push("Alt");
  return [...mods, base].join("+");
}

/** Normalize a user-supplied combo into canonical form (modifier order, key case). */
export function normalizeCombo(raw: string): string {
  const parts = raw
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  const mods = new Set<string>();
  let key = "";
  for (let i = 0; i < parts.length; i += 1) {
    const lower = parts[i].toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "mod" || lower === "meta" || lower === "cmd") {
      mods.add("Ctrl");
    } else if (lower === "shift") {
      mods.add("Shift");
    } else if (lower === "alt" || lower === "option") {
      mods.add("Alt");
    } else {
      key = parts.slice(i).join("+");
      break;
    }
  }
  if (!key) return "";
  const arrow: Record<string, string> = {
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
    esc: "Escape",
    escape: "Escape",
    space: "Space",
  };
  key = arrow[key.toLowerCase()] ?? key;
  if (key.length === 1) key = key.toUpperCase();
  if (/^f([1-9]|1[0-2])$/i.test(key)) key = key.toUpperCase();
  const ordered = ["Ctrl", "Shift", "Alt"].filter((mod) => mods.has(mod));
  return [...ordered, key].join("+");
}

/** Human-friendly combo label (arrows / Esc). */
export function formatCombo(combo: string): string {
  if (!combo) return "";
  const replacements: Record<string, string> = {
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Escape: "Esc",
    Space: "Space",
  };
  return combo
    .split("+")
    .map((part) => replacements[part] ?? part)
    .join("+");
}

export function formatKeyList(keys: string[]): string {
  if (keys.length === 0) return "未绑定";
  return keys.map(formatCombo).join(" / ");
}

/** Effective combos for a command given user overrides (undefined = default). */
export function effectiveKeys(def: KeybindingDef, overrides: KeybindingsMap): string[] {
  if (Object.prototype.hasOwnProperty.call(overrides, def.id)) {
    const value = overrides[def.id];
    if (value === null) return [];
    const normalized = normalizeCombo(value);
    return normalized ? [normalized] : [];
  }
  return def.defaultKeys.map(normalizeCombo).filter(Boolean);
}

export function isModifiedKeybinding(def: KeybindingDef, overrides: KeybindingsMap): boolean {
  if (!Object.prototype.hasOwnProperty.call(overrides, def.id)) return false;
  const current = effectiveKeys(def, overrides).join("|");
  const defaults = def.defaultKeys.map(normalizeCombo).join("|");
  return current !== defaults;
}

/** All effective keys per command id. */
export function resolveKeybindings(overrides: KeybindingsMap): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const def of KEYBINDINGS) map.set(def.id, effectiveKeys(def, overrides));
  return map;
}

/** Find the command currently occupying `combo` (excluding one command id). */
export function findConflict(
  overrides: KeybindingsMap,
  combo: string,
  excludeId: string,
): KeybindingDef | null {
  const normalized = normalizeCombo(combo);
  if (!normalized) return null;
  for (const def of KEYBINDINGS) {
    if (def.id === excludeId) continue;
    if (effectiveKeys(def, overrides).includes(normalized)) return def;
  }
  return null;
}

/** Capture validation: require Ctrl/Alt or a function key (Shift-only combos would hijack typing). */
export function isCapturableCombo(combo: string): boolean {
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (/^F([1-9]|1[0-2])$/.test(key)) return true;
  if (mods.includes("Ctrl") || mods.includes("Alt")) return true;
  return false;
}

const GLOBAL_DISPATCH_IDS = new Set([
  "file.save",
  "file.saveAll",
  "file.closeTab",
  "settings.open",
  "settings.openFile",
  "nav.quickOpen",
  "nav.commandPalette",
  "nav.globalSearch",
  "nav.gotoLine",
  "nav.nextTab",
  "nav.prevTab",
  "view.toggleSidebar",
  "view.explorer",
  "view.scm",
  "view.toggleTerminal",
  "settings.shortcuts",
  "editor.find",
  "editor.replace",
  "view.toggleSplit",
  "dev.perfPanel",
]);

const MARKDOWN_GLOBAL_IDS = new Set([
  "markdown.mode.code",
  "markdown.mode.split",
  "markdown.mode.focus",
  "markdown.toggleFocus",
  "markdown.toggleTypewriter",
]);

function runMarkdownGlobalCommand(commandId: string, tabId: string): void {
  const ws = useWorkspace.getState();
  switch (commandId) {
    case "markdown.mode.code":
      ws.setMarkdownMode(tabId, "source");
      break;
    case "markdown.mode.split":
      ws.setMarkdownMode(tabId, "split");
      break;
    case "markdown.mode.focus":
      ws.setMarkdownMode(tabId, "read");
      break;
    case "markdown.toggleFocus":
      void ws.updateSettings({ markdownFocusMode: !ws.settings.markdownFocusMode });
      break;
    case "markdown.toggleTypewriter":
      void ws.updateSettings({ markdownTypewriterMode: !ws.settings.markdownTypewriterMode });
      break;
  }
}

function cycleTab(dir: 1 | -1): void {
  const store = useWorkspace.getState();
  const paneTabs = store.tabs.filter((t) => t.pane === store.activePane);
  if (paneTabs.length === 0) return;
  const idx = paneTabs.findIndex((t) => t.id === store.activeTabId);
  const next = paneTabs[(idx + dir + paneTabs.length) % paneTabs.length];
  store.setActiveTab(next.id);
}

/** Execute a registry command. Returns false when it is not a global dispatchable command. */
export function runKeybinding(commandId: string): boolean {
  const ws = useWorkspace.getState();
  switch (commandId) {
    case "file.save":
      void ws.saveActive();
      return true;
    case "file.saveAll":
      void ws.saveAll();
      return true;
    case "file.closeTab":
      if (ws.activeTabId) ws.requestCloseTab(ws.activeTabId);
      return true;
    case "settings.open":
      ws.setSettingsOpen(true);
      return true;
    case "settings.openFile":
      if (ws.settingsPath) void ws.openFile(ws.settingsPath);
      return true;
    case "nav.quickOpen": {
      if (ws.roots.length === 0) return true;
      if (ws.commandPaletteOpen) ws.setCommandPaletteOpen(false);
      ws.setQuickOpenOpen(!ws.quickOpenOpen);
      return true;
    }
    case "nav.commandPalette":
      ws.setCommandPaletteOpen(!ws.commandPaletteOpen);
      return true;
    case "nav.globalSearch":
      ws.setCommandPaletteOpen(false);
      ws.setQuickOpenOpen(false);
      if (!ws.sidebarVisible) ws.toggleSidebar();
      useGit.getState().setSidebarMode("search");
      useSearch.getState().requestFocus();
      return true;
    case "nav.gotoLine":
      if (ws.activeTabId) ws.setGotoOpen(true);
      return true;
    case "nav.nextTab":
      cycleTab(1);
      return true;
    case "nav.prevTab":
      cycleTab(-1);
      return true;
    case "view.toggleSidebar":
      ws.toggleSidebar();
      return true;
    case "view.explorer":
      if (!ws.sidebarVisible) ws.toggleSidebar();
      useGit.getState().setSidebarMode("explorer");
      return true;
    case "view.scm":
      if (!ws.settings.modules.git) {
        notify.info("Git 模块已关闭", {
          description: "可在设置 → 模块中开启 Git 模块",
          key: "git-module-off",
        });
        return true;
      }
      if (!ws.sidebarVisible) ws.toggleSidebar();
      useGit.getState().setSidebarMode("git");
      useGit.getState().setGitView("changes");
      return true;
    case "view.toggleTerminal":
      void ws.openTerminalHere();
      return true;
    case "settings.shortcuts":
      ws.openSettings({ category: "keybindings" });
      return true;
    case "editor.find":
      if (!ws.activeTabId) return true;
      ws.setCommandPaletteOpen(false);
      ws.setQuickOpenOpen(false);
      ws.openFind(ws.activePane, false);
      return true;
    case "editor.replace":
      if (!ws.activeTabId) return true;
      ws.setCommandPaletteOpen(false);
      ws.setQuickOpenOpen(false);
      ws.openFind(ws.activePane, true);
      return true;
    case "view.toggleSplit":
      ws.toggleSplit();
      return true;
    case "dev.perfPanel":
      ws.setPerfOpen(!ws.perfOpen);
      return true;
    default:
      return false;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const typing = target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']");
  if (!typing) return false;
  // CodeMirror's content area is contenteditable but must still receive app shortcuts.
  if (typing.closest(".cm-editor")) return false;
  return true;
}

/**
 * Global keydown entry point. Returns true when a binding matched and ran.
 * Respects typing targets, active overlays / terminal focus and the DB workspace.
 */
export function handleGlobalKeyDown(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const target = e.target instanceof HTMLElement ? e.target : null;
  const ws = useWorkspace.getState();
  // The onboarding wizard owns the keyboard until the editor is unlocked.
  if (!ws.settingsLoaded || !ws.settings.onboarded) return false;

  const combo = comboFromEvent(e);
  if (!combo) return false;

  // Terminal focus: only the terminal toggle belongs to the editor shell.
  if (target?.closest("[data-terminal-panel]")) {
    const def = DEF_BY_ID.get("view.toggleTerminal");
    if (!def || !effectiveKeys(def, ws.settings.keybindings).includes(combo)) return false;
    e.preventDefault();
    runKeybinding("view.toggleTerminal");
    return true;
  }

  // Other typing surfaces (search boxes, filter inputs, composer fields) keep their keys.
  if (isTypingTarget(target)) return false;

  // One-shot overlays own the keyboard while open.
  if (
    ws.settingsOpen ||
    ws.commandPaletteOpen ||
    ws.quickOpenOpen ||
    ws.gotoOpen ||
    ws.pendingCloseTabId
  ) {
    return false;
  }

  // Markdown mode shortcuts (and F8/F9) work globally while a Markdown tab is active;
  // writing shortcuts in source/focus mode are handled by the editor surfaces first.
  if (!ws.dbWorkspaceOpen) {
    const activeTab = ws.tabs.find((tab) => tab.id === ws.activeTabId);
    if (activeTab && isMarkdownPath(activeTab.path)) {
      for (const def of KEYBINDINGS) {
        if (def.scope !== "markdown") continue;
        if (!MARKDOWN_GLOBAL_IDS.has(def.id)) continue;
        if (!effectiveKeys(def, ws.settings.keybindings).includes(combo)) continue;
        e.preventDefault();
        runMarkdownGlobalCommand(def.id, activeTab.id);
        return true;
      }
    }
  }

  const allowedInDb = new Set(["view.toggleSidebar", "settings.open", "view.toggleTerminal"]);
  for (const def of KEYBINDINGS) {
    if (def.scope !== "global" || !GLOBAL_DISPATCH_IDS.has(def.id)) continue;
    if (ws.dbWorkspaceOpen && !allowedInDb.has(def.id)) continue;
    if (!effectiveKeys(def, ws.settings.keybindings).includes(combo)) continue;
    e.preventDefault();
    runKeybinding(def.id);
    return true;
  }
  return false;
}

/** CodeMirror key string for an editor-scope registry command (e.g. Mod-Alt-ArrowUp). */
export function codeMirrorKeyForCombo(combo: string): string {
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1).map((mod) => {
    if (mod === "Ctrl") return "Mod";
    return mod;
  });
  let cmKey = key;
  if (/^[A-Z]$/.test(key)) cmKey = key.toLowerCase();
  return [...mods, cmKey].join("-");
}

/** User-bindable editor commands and their effective CodeMirror key strings. */
export function editorKeymapBindings(overrides: KeybindingsMap): { key: string; commandId: string }[] {
  const out: { key: string; commandId: string }[] = [];
  for (const def of KEYBINDINGS) {
    if (def.scope !== "editor" || !def.allowUser) continue;
    for (const combo of effectiveKeys(def, overrides)) {
      out.push({ key: codeMirrorKeyForCombo(combo), commandId: def.id });
    }
  }
  return out;
}

export function effectiveComboFor(id: string, overrides: KeybindingsMap): string {
  const def = DEF_BY_ID.get(id);
  if (!def) return "";
  return formatKeyList(effectiveKeys(def, overrides));
}
