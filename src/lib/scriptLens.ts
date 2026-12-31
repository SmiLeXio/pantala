/** Inline "run script" lens for package.json scripts. */

import { StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";

import { normProjectPath, rootForPath } from "./project";
import { notify } from "./notify";
import { listDir } from "./tauri";
import { useTerminals } from "../stores/terminal";
import { useWorkspace } from "../stores/workspace";

export function isPackageJsonPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const base = path.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return base.toLowerCase() === "package.json";
}

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

function packageManagerFromDoc(doc: string): PackageManager | null {
  try {
    const parsed = JSON.parse(doc) as { packageManager?: unknown };
    if (typeof parsed.packageManager === "string") {
      const name = parsed.packageManager.split("@")[0].toLowerCase();
      if (name === "pnpm" || name === "yarn" || name === "bun" || name === "npm") {
        return name;
      }
    }
  } catch {
    // Invalid/partial JSON while editing: detect from lockfiles instead.
  }
  return null;
}

async function detectPackageManager(root: string): Promise<PackageManager> {
  try {
    const entries = await listDir(root, { showHidden: true, showIgnored: true });
    const names = new Set(entries.map((entry) => entry.name.toLowerCase()));
    if (names.has("pnpm-lock.yaml")) return "pnpm";
    if (names.has("yarn.lock")) return "yarn";
    if (names.has("bun.lockb") || names.has("bun.lock")) return "bun";
    if (names.has("package-lock.json")) return "npm";
  } catch {
    // Fall through to npm.
  }
  return "npm";
}

function quoteScriptName(name: string): string {
  if (/^[A-Za-z0-9_:.@/-]+$/.test(name)) return name;
  const isWindows = /windows/i.test(navigator.userAgent);
  if (isWindows) {
    return `"${name.replace(/`/g, "``").replace(/"/g, '`"')}"`;
  }
  return `'${name.replace(/'/g, `'\\''`)}'`;
}

export async function runPackageScript(
  path: string,
  scriptName: string,
  packageManager: PackageManager | null,
): Promise<void> {
  const ws = useWorkspace.getState();
  if (!ws.settings.modules.terminal) {
    notify.info("终端模块已关闭", {
      description: "运行 package.json 脚本需要内嵌终端，可在设置 → 模块中开启终端模块",
      key: "script-run-terminal-off",
    });
    return;
  }
  const root = rootForPath(ws.roots, path);
  if (!root) {
    notify.error("无法运行脚本", {
      description: "没有找到 package.json 所在的项目目录",
      key: "script-run",
    });
    return;
  }
  // npm reads package.json from disk, so save unsaved edits before executing.
  const tab = ws.tabs.find((item) => normProjectPath(item.path) === normProjectPath(path));
  if (tab?.dirty) {
    await ws.saveTab(tab.id, true).catch(() => {});
  }
  const pm = packageManager ?? (await detectPackageManager(root.path));
  const command = `${pm} run ${quoteScriptName(scriptName)}`;
  try {
    await useTerminals.getState().runAt(root.path, command);
    useWorkspace.getState().setStatus({ kind: "info", text: `正在终端运行：${command}` });
  } catch (err) {
    notify.error("无法运行脚本", {
      description: err instanceof Error ? err.message : String(err),
      key: "script-run",
    });
  }
}

class ScriptLensWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly path: string,
    readonly packageManager: PackageManager | null,
  ) {
    super();
  }

  eq(other: ScriptLensWidget): boolean {
    return (
      other.name === this.name &&
      other.path === this.path &&
      other.packageManager === this.packageManager
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-pantala-script-lens";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-pantala-run-script";
    button.dataset.testid = `run-script-${this.name}`;
    button.dataset.script = this.name;
    const pm = this.packageManager ?? "npm";
    button.title = `${pm} run ${this.name}`;
    button.textContent = `▷ 执行 ${this.name}`;
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void runPackageScript(this.path, this.name, this.packageManager);
    });
    wrap.appendChild(button);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildDecorations(state: EditorState, path: string): DecorationSet {
  const tree = syntaxTree(state);
  if (!tree.length) return Decoration.none;
  const packageManager = packageManagerFromDoc(state.doc.toString());
  const ranges: Range<Decoration>[] = [];
  const jsonText = tree.topNode;
  let rootObject = jsonText.firstChild;
  while (rootObject && rootObject.name !== "Object") rootObject = rootObject.nextSibling;
  if (!rootObject) return Decoration.none;

  for (let prop = rootObject.firstChild; prop; prop = prop.nextSibling) {
    if (prop.name !== "Property") continue;
    const topName = prop.firstChild;
    if (!topName || topName.name !== "PropertyName") continue;
    let topKey: unknown;
    try {
      topKey = JSON.parse(state.doc.sliceString(topName.from, topName.to));
    } catch {
      continue;
    }
    if (topKey !== "scripts") continue;
    let valueNode = topName.nextSibling;
    while (valueNode && valueNode.name === ":") valueNode = valueNode.nextSibling;
    if (!valueNode || valueNode.name !== "Object") continue;
    for (let scriptProp = valueNode.firstChild; scriptProp; scriptProp = scriptProp.nextSibling) {
      if (scriptProp.name !== "Property") continue;
      const nameNode = scriptProp.firstChild;
      if (!nameNode || nameNode.name !== "PropertyName") continue;
      let scriptName: unknown;
      try {
        scriptName = JSON.parse(state.doc.sliceString(nameNode.from, nameNode.to));
      } catch {
        continue;
      }
      if (typeof scriptName !== "string" || !scriptName) continue;
      const line = state.doc.lineAt(scriptProp.from);
      ranges.push(
        Decoration.widget({
          widget: new ScriptLensWidget(scriptName, path, packageManager),
          side: -1,
          block: true,
        }).range(line.from),
      );
    }
  }
  return Decoration.set(ranges, true);
}

export function packageScriptRunner(path: string): Extension {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildDecorations(state, path);
    },
    update(value, tr) {
      if (
        tr.docChanged ||
        syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ) {
        return buildDecorations(tr.state, path);
      }
      return value;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}
