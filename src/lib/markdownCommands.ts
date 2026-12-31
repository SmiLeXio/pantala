/**
 * Markdown writing commands (M19).
 *
 * The command ids live in the M18 keybinding registry with scope "markdown".
 * Source-mode commands transform the active CodeMirror view; focus-mode
 * commands are executed by MarkdownPreview against its inline editor.
 */

import type { EditorView } from "@codemirror/view";

import {
  KEYBINDINGS,
  comboFromEvent,
  effectiveKeys,
  type KeybindingDef,
} from "./keybindings";
import { isMarkdownPath } from "./languages";
import { useWorkspace, type MarkdownViewMode } from "../stores/workspace";

const MODE_COMMANDS: Record<string, MarkdownViewMode> = {
  "markdown.mode.code": "source",
  "markdown.mode.split": "split",
  "markdown.mode.focus": "read",
};

export const MARKDOWN_TOGGLE_COMMANDS = new Set([
  "markdown.toggleFocus",
  "markdown.toggleTypewriter",
]);

export function isMarkdownModeCommand(id: string): boolean {
  return id in MODE_COMMANDS;
}

export function isMarkdownWritingCommand(id: string): boolean {
  return id.startsWith("markdown.") && !isMarkdownModeCommand(id);
}

function activeMarkdownTab() {
  const ws = useWorkspace.getState();
  const tab = ws.tabs.find((item) => item.id === ws.activeTabId);
  return tab && isMarkdownPath(tab.path) ? tab : null;
}

/** Resolve a keyboard event to a Markdown command id (respecting overrides + switches). */
export function markdownCommandForEvent(e: KeyboardEvent): string | null {
  if (e.defaultPrevented || e.isComposing) return null;
  const ws = useWorkspace.getState();
  if (!activeMarkdownTab()) return null;
  const combo = comboFromEvent(e);
  if (!combo) return null;
  for (const def of KEYBINDINGS) {
    if (def.scope !== "markdown") continue;
    if (!effectiveKeys(def, ws.settings.keybindings).includes(combo)) continue;
    if (isMarkdownWritingCommand(def.id) && !ws.settings.markdownWritingShortcuts) {
      return null;
    }
    return def.id;
  }
  return null;
}

/** Commands that only change workspace state (mode / focus / typewriter). */
export function runMarkdownWorkspaceCommand(id: string): boolean {
  const ws = useWorkspace.getState();
  const tab = activeMarkdownTab();
  if (!tab) return false;
  const mode = MODE_COMMANDS[id];
  if (mode) {
    ws.setMarkdownMode(tab.id, mode);
    return true;
  }
  if (id === "markdown.toggleFocus") {
    void ws.updateSettings({ markdownFocusMode: !ws.settings.markdownFocusMode });
    return true;
  }
  if (id === "markdown.toggleTypewriter") {
    void ws.updateSettings({ markdownTypewriterMode: !ws.settings.markdownTypewriterMode });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Source-mode transformations (CodeMirror)
// ---------------------------------------------------------------------------

function selectionContext(view: EditorView) {
  const sel = view.state.selection.main;
  const selected = view.state.sliceDoc(sel.from, sel.to);
  return { from: sel.from, to: sel.to, selected };
}

function wrapInline(view: EditorView, before: string, after: string, placeholder: string): boolean {
  const { from, to, selected } = selectionContext(view);
  const doc = view.state.doc;
  const beforeText = view.state.sliceDoc(Math.max(0, from - before.length), from);
  const afterText = view.state.sliceDoc(to, Math.min(doc.length, to + after.length));
  if (selected && beforeText === before && afterText === after) {
    const start = from - before.length;
    view.dispatch({
      changes: { from: start, to: to + after.length, insert: selected },
      selection: { anchor: start, head: start + selected.length },
      userEvent: "input",
    });
    view.focus();
    return true;
  }
  const text = selected || placeholder;
  const insert = before + text + after;
  const start = from + before.length;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: start, head: start + text.length },
    userEvent: "input",
  });
  view.focus();
  return true;
}

function transformSelectedLines(view: EditorView, transform: (line: string, index: number) => string): boolean {
  const sel = view.state.selection.main;
  const doc = view.state.doc;
  const first = doc.lineAt(sel.from).number;
  const last = doc.lineAt(sel.to).number;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let n = first; n <= last; n += 1) {
    const line = doc.line(n);
    const next = transform(line.text, n - first);
    if (next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
  }
  if (changes.length > 0) {
    view.dispatch({ changes, userEvent: "input" });
    view.focus();
  }
  return true;
}

function stripBlockPrefixes(line: string): string {
  return line
    .replace(/^ {0,3}(?:#{1,6}[ \t]+)?/, "")
    .replace(/^ {0,3}> ?/, "")
    .replace(/^\s*(?:[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "");
}

function setHeading(view: EditorView, level: number): boolean {
  return transformSelectedLines(view, (line) => {
    const body = stripBlockPrefixes(line);
    if (body === "" && line.trim() === "") return level === 0 ? line : `${"#".repeat(level)} `;
    return level === 0 ? body : `${"#".repeat(level)} ${body}`;
  });
}

function toggleLinePrefix(view: EditorView, re: RegExp, add: (index: number) => string): boolean {
  const sel = view.state.selection.main;
  const doc = view.state.doc;
  const first = doc.lineAt(sel.from).number;
  const last = doc.lineAt(sel.to).number;
  let all = true;
  for (let n = first; n <= last; n += 1) {
    if (!re.test(doc.line(n).text)) {
      all = false;
      break;
    }
  }
  return transformSelectedLines(view, (line, index) => {
    const body = stripBlockPrefixes(line);
    return all ? body : `${add(index)}${body}`;
  });
}

function insertTextAtSelection(
  view: EditorView,
  insert: string,
  selectOffset?: number,
  selectLength?: number,
): boolean {
  const { from, to } = selectionContext(view);
  const anchor = from + (selectOffset ?? insert.length);
  const head = anchor + (selectLength ?? 0);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor, head },
    userEvent: "input",
  });
  view.focus();
  return true;
}

function insertBlock(
  view: EditorView,
  block: string,
  selectStart?: number,
  selectLength?: number,
): boolean {
  const { from, to } = selectionContext(view);
  const doc = view.state.doc;
  const before = doc.sliceString(0, from);
  const after = doc.sliceString(to);
  const needsBefore = before.length > 0 && !before.endsWith("\n");
  const needsAfter = after.length > 0 && !after.startsWith("\n");
  const prefix = needsBefore ? "\n" : "";
  const suffix = needsAfter ? "\n" : "";
  const insert = prefix + block + suffix;
  const offset = from + prefix.length + (selectStart ?? insert.length);
  const selection =
    selectStart !== undefined
      ? { anchor: offset, head: offset + (selectLength ?? 0) }
      : { anchor: from + insert.length };
  view.dispatch({
    changes: { from, to, insert },
    selection,
    userEvent: "input",
  });
  view.focus();
  return true;
}

export function tableSnippet(): string {
  return ["| 列 1 | 列 2 | 列 3 |", "| --- | --- | --- |", "|  |  |  |"].join("\n");
}

export function runMarkdownSourceCommand(view: EditorView, id: string): boolean {
  switch (id) {
    case "markdown.bold":
      return wrapInline(view, "**", "**", "粗体文本");
    case "markdown.italic":
      return wrapInline(view, "*", "*", "斜体文本");
    case "markdown.inlineCode":
      return wrapInline(view, "`", "`", "代码");
    case "markdown.strikethrough":
      return wrapInline(view, "~~", "~~", "删除线文本");
    case "markdown.link": {
      const { selected } = selectionContext(view);
      const label = selected || "链接文字";
      const insert = `[${label}](https://)`;
      return insertTextAtSelection(view, insert, label.length + 3, 8);
    }
    case "markdown.image": {
      const { selected } = selectionContext(view);
      const alt = selected || "图片说明";
      const insert = `![${alt}](path)`;
      return insertTextAtSelection(view, insert, alt.length + 4, 4);
    }
    case "markdown.h1":
      return setHeading(view, 1);
    case "markdown.h2":
      return setHeading(view, 2);
    case "markdown.h3":
      return setHeading(view, 3);
    case "markdown.h4":
      return setHeading(view, 4);
    case "markdown.h5":
      return setHeading(view, 5);
    case "markdown.h6":
      return setHeading(view, 6);
    case "markdown.paragraph":
      return setHeading(view, 0);
    case "markdown.quote":
      return toggleLinePrefix(view, /^ {0,3}> ?/, () => "> ");
    case "markdown.ul":
      return toggleLinePrefix(view, /^\s*[-+*]\s+(?!\[[ xX]\])/, () => "- ");
    case "markdown.ol":
      return toggleLinePrefix(view, /^\s*\d+[.)]\s+/, (index) => `${index + 1}. `);
    case "markdown.task":
      return toggleLinePrefix(view, /^\s*[-+*]\s+\[[ xX]\]\s+/, () => "- [ ] ");
    case "markdown.table":
      return insertBlock(view, tableSnippet());
    case "markdown.codeBlock": {
      const { selected } = selectionContext(view);
      const body = selected || "代码";
      return insertBlock(
        view,
        "```\n" + body + (body.endsWith("\n") ? "" : "\n") + "```",
        selected ? undefined : 4,
        selected ? undefined : body.length,
      );
    }
    case "markdown.mathBlock": {
      const { selected } = selectionContext(view);
      const body = selected || "E = mc^2";
      return insertBlock(
        view,
        "$$\n" + body + "\n$$",
        selected ? undefined : 3,
        selected ? undefined : body.length,
      );
    }
    default:
      return false;
  }
}

/** Precedence handler installed on Markdown CodeMirror states. */
export function handleMarkdownSourceKeyDown(e: KeyboardEvent, view: EditorView): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const id = markdownCommandForEvent(e);
  if (!id) return false;
  if (runMarkdownWorkspaceCommand(id)) {
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  if (isMarkdownWritingCommand(id) && !isMarkdownModeCommand(id)) {
    const handled = runMarkdownSourceCommand(view, id);
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
  }
  return false;
}

/** Find the effective registry definition for a command id (for tooltips / menus). */
export function markdownKeyLabel(id: string, overrides: Record<string, string | null>): string {
  const def: KeybindingDef | undefined = KEYBINDINGS.find((item) => item.id === id);
  if (!def) return "";
  const keys = effectiveKeys(def, overrides);
  return keys.length > 0 ? keys[0] : "";
}

// ---------------------------------------------------------------------------
// Slash command menu (/)
// ---------------------------------------------------------------------------

export interface SlashCommand {
  id: string;
  category: "组织内容" | "插入内容" | "提示块 / 图表";
  label: string;
  hint: string;
  keywords: string;
  /** Markdown inserted when the command is chosen. */
  insert: string;
  /** Caret offset inside `insert` (default: end). */
  cursor?: number;
}

const todayString = () => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export function slashCommands(): SlashCommand[] {
  return [
    ...([1, 2, 3, 4, 5, 6].map((level) => ({
      id: `h${level}`,
      category: "组织内容" as const,
      label: `标题 ${level}`,
      hint: `${"#".repeat(level)} 标题`,
      keywords: `heading h${level} biaoti ${level}`,
      insert: `${"#".repeat(level)} 标题`,
      cursor: level + 1,
    })) as SlashCommand[]),
    {
      id: "toc",
      category: "组织内容",
      label: "目录",
      hint: "标题目录占位",
      keywords: "toc mulu outline",
      insert: "<!-- 目录：由预览侧边 TOC 自动生成 -->",
    },
    {
      id: "hr",
      category: "组织内容",
      label: "分隔线",
      hint: "---",
      keywords: "hr divider fengexian",
      insert: "---",
    },
    {
      id: "details",
      category: "组织内容",
      label: "折叠块",
      hint: "可展开 / 收起的内容块",
      keywords: "details fold zhedie",
      insert: "<details>\n<summary>折叠块标题</summary>\n\n折叠内容\n\n</details>",
    },
    {
      id: "quote",
      category: "组织内容",
      label: "引用",
      hint: "> 引用文本",
      keywords: "quote yinyong",
      insert: "> 引用文本",
    },
    {
      id: "ul",
      category: "组织内容",
      label: "无序列表",
      hint: "- 列表项",
      keywords: "ul bullet list wuxu",
      insert: "- 列表项",
    },
    {
      id: "ol",
      category: "组织内容",
      label: "有序列表",
      hint: "1. 列表项",
      keywords: "ol numbered list youxu",
      insert: "1. 列表项",
    },
    {
      id: "task",
      category: "组织内容",
      label: "任务列表",
      hint: "- [ ] 待办项",
      keywords: "task todo checkbox renwu",
      insert: "- [ ] 待办项",
    },
    {
      id: "code",
      category: "插入内容",
      label: "代码块",
      hint: "```语言 … ```",
      keywords: "code daimakuai",
      insert: "```\n代码\n```",
      cursor: 3,
    },
    {
      id: "image",
      category: "插入内容",
      label: "图片",
      hint: "![说明](路径)",
      keywords: "image picture tupian",
      insert: "![图片说明](path)",
      cursor: 2,
    },
    {
      id: "link",
      category: "插入内容",
      label: "链接",
      hint: "[文字](地址)",
      keywords: "link lianjie",
      insert: "[链接文字](https://)",
      cursor: 1,
    },
    {
      id: "table",
      category: "插入内容",
      label: "表格",
      hint: "3 列 GFM 表格",
      keywords: "table biaoge",
      insert: tableSnippet(),
    },
    {
      id: "date",
      category: "插入内容",
      label: "今天的日期",
      hint: todayString(),
      keywords: "date today riqi",
      insert: todayString(),
    },
    {
      id: "math-inline",
      category: "插入内容",
      label: "行内公式",
      hint: "$E = mc^2$",
      keywords: "math formula inline gongshi",
      insert: "$E = mc^2$",
      cursor: 1,
    },
    {
      id: "math-block",
      category: "插入内容",
      label: "公式块",
      hint: "$$ … $$",
      keywords: "math formula block gongshi",
      insert: "$$\nE = mc^2\n$$",
      cursor: 3,
    },
    {
      id: "callout-note",
      category: "提示块 / 图表",
      label: "提示块：说明",
      hint: "> [!NOTE]",
      keywords: "callout note tishi shuoming",
      insert: "> [!NOTE]\n> 说明内容",
    },
    {
      id: "callout-tip",
      category: "提示块 / 图表",
      label: "提示块：技巧",
      hint: "> [!TIP]",
      keywords: "callout tip jiqiao",
      insert: "> [!TIP]\n> 技巧内容",
    },
    {
      id: "callout-important",
      category: "提示块 / 图表",
      label: "提示块：重要",
      hint: "> [!IMPORTANT]",
      keywords: "callout important zhongyao",
      insert: "> [!IMPORTANT]\n> 重要内容",
    },
    {
      id: "callout-warning",
      category: "提示块 / 图表",
      label: "提示块：警告",
      hint: "> [!WARNING]",
      keywords: "callout warning jinggao",
      insert: "> [!WARNING]\n> 警告内容",
    },
    {
      id: "callout-caution",
      category: "提示块 / 图表",
      label: "提示块：注意",
      hint: "> [!CAUTION]",
      keywords: "callout caution zhuyi",
      insert: "> [!CAUTION]\n> 注意内容",
    },
    {
      id: "mermaid-flow",
      category: "提示块 / 图表",
      label: "Mermaid 流程图",
      hint: "graph TD",
      keywords: "mermaid flow liuchengtu",
      insert: "```mermaid\ngraph TD\n  A[开始] --> B[处理]\n  B --> C[结束]\n```",
    },
    {
      id: "mermaid-seq",
      category: "提示块 / 图表",
      label: "Mermaid 时序图",
      hint: "sequenceDiagram",
      keywords: "mermaid sequence shixutu",
      insert: "```mermaid\nsequenceDiagram\n  participant A as 用户\n  participant B as 服务\n  A->>B: 请求\n  B-->>A: 响应\n```",
    },
    {
      id: "mermaid-gantt",
      category: "提示块 / 图表",
      label: "Mermaid 甘特图",
      hint: "gantt",
      keywords: "mermaid gantt gantetu",
      insert: "```mermaid\ngantt\n  title 项目计划\n  dateFormat  YYYY-MM-DD\n  section 阶段\n  任务一 :a1, 2026-01-01, 3d\n  任务二 :after a1, 2d\n```",
    },
  ];
}

export function filterSlashCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  const all = slashCommands();
  if (!q) return all;
  return all.filter((cmd) =>
    `${cmd.label} ${cmd.keywords} ${cmd.hint}`.toLowerCase().includes(q),
  );
}
