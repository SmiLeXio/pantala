import {
  BashIcon,
  Configuration01Icon,
  CppIcon,
  Css3Icon,
  CssFileIcon,
  CsvIcon,
  File01Icon,
  FileAudioIcon,
  FileBookmarkIcon,
  FileBoxIcon,
  FileBracesIcon,
  FileCodeIcon,
  FileCogIcon,
  FileImageIcon,
  FileKeyIcon,
  FileLockIcon,
  FileSpreadsheetIcon,
  FileTerminalIcon,
  FileTextIcon,
  FileTypeIcon,
  FileVideoIcon,
  FileZipIcon,
  Folder01Icon,
  Folder02Icon,
  FolderCheckIcon,
  FolderCodeIcon,
  FolderCogIcon,
  FolderDetailsIcon,
  FolderGitIcon,
  FolderLibraryIcon,
  FolderOpenIcon,
  FolderOutputIcon,
  GitBranchIcon,
  Html5Icon,
  JavaIcon,
  JavaScriptIcon,
  LicenseIcon,
  NpmIcon,
  Package01Icon,
  PdfIcon,
  PhpIcon,
  PythonIcon,
  ReactIcon,
  SqlIcon,
  Svg01Icon,
  TypescriptIcon,
  Xml01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon, type IconSvgElement } from "./icons";

interface GlyphSpec {
  icon: IconSvgElement;
  color: string;
}

const FOLDER_UI = "#dcb67a";
const DEFAULT_FILE = "#8b98b8";

function folderSpec(name: string, isOpen: boolean): GlyphSpec {
  const n = name.toLowerCase();
  let icon: IconSvgElement = isOpen ? FolderOpenIcon : Folder01Icon;
  let color = FOLDER_UI;
  if (n === "node_modules") {
    icon = isOpen ? FolderOpenIcon : Folder02Icon;
    color = "#7cb342";
  } else if (n === ".vscode" || n === ".idea" || n === ".fleet") {
    icon = isOpen ? FolderOpenIcon : FolderCogIcon;
    color = "#6ca8f1";
  } else if (n === ".agents" || n === ".cursor" || n === ".claude") {
    icon = isOpen ? FolderOpenIcon : FolderCogIcon;
    color = "#b48ef0";
  } else if (n === ".github" || n === ".gitlab") {
    icon = FolderGitIcon;
    color = "#e6edf3";
  } else if (
    n === "src" ||
    n === "app" ||
    n === "lib" ||
    n === "components" ||
    n === "hooks" ||
    n === "utils" ||
    n === "services" ||
    n === "store" ||
    n === "stores" ||
    n === "packages" ||
    n === "modules" ||
    n === "plugins"
  ) {
    icon = isOpen ? FolderOpenIcon : FolderCodeIcon;
    color = "#5aa7e8";
  } else if (n === "scripts" || n === "bin" || n === "tools" || n === "nginx" || n === "proxy") {
    icon = isOpen ? FolderOpenIcon : FolderCogIcon;
    color = "#e8a33d";
  } else if (
    n === "public" ||
    n === "assets" ||
    n === "static" ||
    n === "images" ||
    n === "media" ||
    n === "resources"
  ) {
    icon = isOpen ? FolderOpenIcon : FolderLibraryIcon;
    color = "#7ac77a";
  } else if (
    n === "dist" ||
    n === "build" ||
    n === "out" ||
    n === "target" ||
    n === "coverage" ||
    n === ".next" ||
    n === ".nuxt" ||
    n === ".output" ||
    n === ".cache"
  ) {
    icon = isOpen ? FolderOpenIcon : FolderOutputIcon;
    color = "#d19a66";
  } else if (n === "docs" || n === "doc" || n === "documentation") {
    icon = isOpen ? FolderOpenIcon : FolderDetailsIcon;
    color = "#8b98b8";
  } else if (
    n === "test" ||
    n === "tests" ||
    n === "__tests__" ||
    n === "spec" ||
    n === "specs" ||
    n === "e2e"
  ) {
    icon = isOpen ? FolderOpenIcon : FolderCheckIcon;
    color = "#7ac77a";
  } else if (n === "vendor" || n === "third_party" || n === "external") {
    icon = isOpen ? FolderOpenIcon : FolderLibraryIcon;
    color = "#b48ef0";
  } else if (n === "config" || n === "configs" || n === ".config" || n === ".husky") {
    icon = isOpen ? FolderOpenIcon : FolderCogIcon;
    color = "#e5c07b";
  } else if (n === ".git") {
    icon = FolderGitIcon;
    color = "#f05033";
  }
  return { icon, color };
}

const EXACT_FILES: Record<string, GlyphSpec> = {
  "package.json": { icon: NpmIcon, color: "#cb3837" },
  "package-lock.json": { icon: NpmIcon, color: "#cb3837" },
  "npm-shrinkwrap.json": { icon: NpmIcon, color: "#cb3837" },
  ".npmrc": { icon: NpmIcon, color: "#cb3837" },
  "pnpm-lock.yaml": { icon: Package01Icon, color: "#f9ad00" },
  "pnpm-workspace.yaml": { icon: Package01Icon, color: "#f9ad00" },
  "yarn.lock": { icon: Package01Icon, color: "#2f9e87" },
  "bun.lockb": { icon: Package01Icon, color: "#f9ad00" },
  "dockerfile": { icon: FileCogIcon, color: "#2496ed" },
  ".dockerignore": { icon: FileCogIcon, color: "#2496ed" },
  ".editorconfig": { icon: Configuration01Icon, color: "#8b98b8" },
  ".gitignore": { icon: GitBranchIcon, color: "#f05033" },
  ".gitattributes": { icon: GitBranchIcon, color: "#f05033" },
  ".gitmodules": { icon: GitBranchIcon, color: "#f05033" },
  ".env": { icon: FileKeyIcon, color: "#f0c94a" },
  "license": { icon: LicenseIcon, color: "#d19a66" },
  "license.md": { icon: LicenseIcon, color: "#d19a66" },
  "license.txt": { icon: LicenseIcon, color: "#d19a66" },
  "readme.md": { icon: FileBookmarkIcon, color: "#519aba" },
  "readme": { icon: FileBookmarkIcon, color: "#519aba" },
  "agents.md": { icon: FileBookmarkIcon, color: "#b48ef0" },
  "claude.md": { icon: FileBookmarkIcon, color: "#b48ef0" },
  "makefile": { icon: FileCogIcon, color: "#e37933" },
  "cmakelists.txt": { icon: FileCogIcon, color: "#e37933" },
  "go.mod": { icon: FileCodeIcon, color: "#00add8" },
  "go.sum": { icon: FileLockIcon, color: "#00add8" },
  "cargo.toml": { icon: FileCogIcon, color: "#dea584" },
  "cargo.lock": { icon: FileLockIcon, color: "#dea584" },
  "requirements.txt": { icon: PythonIcon, color: "#4b8bbe" },
  "pyproject.toml": { icon: PythonIcon, color: "#4b8bbe" },
  "pipfile": { icon: PythonIcon, color: "#4b8bbe" },
  "gemfile": { icon: FileCodeIcon, color: "#cc342d" },
  "composer.json": { icon: PhpIcon, color: "#8892bf" },
};

const EXT_ICONS: Record<string, GlyphSpec> = {
  ts: { icon: TypescriptIcon, color: "#3178c6" },
  mts: { icon: TypescriptIcon, color: "#3178c6" },
  cts: { icon: TypescriptIcon, color: "#3178c6" },
  tsx: { icon: ReactIcon, color: "#58c4dc" },
  jsx: { icon: ReactIcon, color: "#58c4dc" },
  js: { icon: JavaScriptIcon, color: "#f0db4f" },
  mjs: { icon: JavaScriptIcon, color: "#f0db4f" },
  cjs: { icon: JavaScriptIcon, color: "#f0db4f" },
  json: { icon: FileBracesIcon, color: "#e8a33d" },
  jsonc: { icon: FileBracesIcon, color: "#e8a33d" },
  html: { icon: Html5Icon, color: "#e34f26" },
  htm: { icon: Html5Icon, color: "#e34f26" },
  css: { icon: Css3Icon, color: "#42a5f5" },
  scss: { icon: CssFileIcon, color: "#cd6799" },
  sass: { icon: CssFileIcon, color: "#cd6799" },
  less: { icon: CssFileIcon, color: "#5c6bc0" },
  md: { icon: FileTextIcon, color: "#519aba" },
  mdx: { icon: FileTextIcon, color: "#519aba" },
  markdown: { icon: FileTextIcon, color: "#519aba" },
  py: { icon: PythonIcon, color: "#4b8bbe" },
  pyi: { icon: PythonIcon, color: "#4b8bbe" },
  rs: { icon: FileCodeIcon, color: "#dea584" },
  go: { icon: FileCodeIcon, color: "#00add8" },
  java: { icon: JavaIcon, color: "#b07219" },
  kt: { icon: FileCodeIcon, color: "#a97bff" },
  kts: { icon: FileCodeIcon, color: "#a97bff" },
  c: { icon: CppIcon, color: "#659ad2" },
  h: { icon: CppIcon, color: "#659ad2" },
  cpp: { icon: CppIcon, color: "#659ad2" },
  cc: { icon: CppIcon, color: "#659ad2" },
  cxx: { icon: CppIcon, color: "#659ad2" },
  hpp: { icon: CppIcon, color: "#659ad2" },
  hh: { icon: CppIcon, color: "#659ad2" },
  cs: { icon: FileCodeIcon, color: "#68217a" },
  rb: { icon: FileCodeIcon, color: "#cc342d" },
  php: { icon: PhpIcon, color: "#8892bf" },
  swift: { icon: FileCodeIcon, color: "#f05138" },
  dart: { icon: FileCodeIcon, color: "#0175c2" },
  lua: { icon: FileCodeIcon, color: "#51a0cf" },
  sql: { icon: SqlIcon, color: "#e38c00" },
  xml: { icon: Xml01Icon, color: "#e37933" },
  plist: { icon: Xml01Icon, color: "#e37933" },
  svg: { icon: Svg01Icon, color: "#ffb13b" },
  yaml: { icon: FileCogIcon, color: "#d19a66" },
  yml: { icon: FileCogIcon, color: "#d19a66" },
  toml: { icon: Configuration01Icon, color: "#9c94b8" },
  ini: { icon: Configuration01Icon, color: "#9c94b8" },
  conf: { icon: Configuration01Icon, color: "#9c94b8" },
  cfg: { icon: Configuration01Icon, color: "#9c94b8" },
  properties: { icon: Configuration01Icon, color: "#9c94b8" },
  sh: { icon: BashIcon, color: "#4eaa25" },
  bash: { icon: BashIcon, color: "#4eaa25" },
  zsh: { icon: BashIcon, color: "#4eaa25" },
  fish: { icon: BashIcon, color: "#4eaa25" },
  bat: { icon: FileTerminalIcon, color: "#5391fe" },
  cmd: { icon: FileTerminalIcon, color: "#5391fe" },
  ps1: { icon: FileTerminalIcon, color: "#5391fe" },
  psm1: { icon: FileTerminalIcon, color: "#5391fe" },
  xlsx: { icon: FileSpreadsheetIcon, color: "#21a366" },
  xls: { icon: FileSpreadsheetIcon, color: "#21a366" },
  xlsm: { icon: FileSpreadsheetIcon, color: "#21a366" },
  csv: { icon: CsvIcon, color: "#21a366" },
  tsv: { icon: CsvIcon, color: "#21a366" },
  pdf: { icon: PdfIcon, color: "#e5252a" },
  png: { icon: FileImageIcon, color: "#a074c4" },
  jpg: { icon: FileImageIcon, color: "#a074c4" },
  jpeg: { icon: FileImageIcon, color: "#a074c4" },
  gif: { icon: FileImageIcon, color: "#a074c4" },
  webp: { icon: FileImageIcon, color: "#a074c4" },
  bmp: { icon: FileImageIcon, color: "#a074c4" },
  ico: { icon: FileImageIcon, color: "#a074c4" },
  avif: { icon: FileImageIcon, color: "#a074c4" },
  zip: { icon: FileZipIcon, color: "#b0a36b" },
  gz: { icon: FileZipIcon, color: "#b0a36b" },
  tar: { icon: FileZipIcon, color: "#b0a36b" },
  rar: { icon: FileZipIcon, color: "#b0a36b" },
  "7z": { icon: FileZipIcon, color: "#b0a36b" },
  xz: { icon: FileZipIcon, color: "#b0a36b" },
  mp3: { icon: FileAudioIcon, color: "#ee82ee" },
  wav: { icon: FileAudioIcon, color: "#ee82ee" },
  flac: { icon: FileAudioIcon, color: "#ee82ee" },
  ogg: { icon: FileAudioIcon, color: "#ee82ee" },
  mp4: { icon: FileVideoIcon, color: "#fd971f" },
  mov: { icon: FileVideoIcon, color: "#fd971f" },
  webm: { icon: FileVideoIcon, color: "#fd971f" },
  mkv: { icon: FileVideoIcon, color: "#fd971f" },
  lock: { icon: FileLockIcon, color: "#b0a36b" },
  log: { icon: FileTextIcon, color: "#8b98b8" },
  txt: { icon: FileTextIcon, color: "#8b98b8" },
  wasm: { icon: FileBoxIcon, color: "#8b98b8" },
  bin: { icon: FileBoxIcon, color: "#8b98b8" },
  exe: { icon: FileBoxIcon, color: "#8b98b8" },
  dll: { icon: FileBoxIcon, color: "#8b98b8" },
  so: { icon: FileBoxIcon, color: "#8b98b8" },
  dylib: { icon: FileBoxIcon, color: "#8b98b8" },
  ttf: { icon: FileTypeIcon, color: "#8b98b8" },
  otf: { icon: FileTypeIcon, color: "#8b98b8" },
  woff: { icon: FileTypeIcon, color: "#8b98b8" },
  woff2: { icon: FileTypeIcon, color: "#8b98b8" },
};

const CONFIG_PREFIXES = [
  "vite.config.",
  "uno.config.",
  "webpack.config.",
  "rollup.config.",
  "babel.config.",
  "jest.config.",
  "vitest.config.",
  "tailwind.config.",
  "postcss.config.",
  "tsconfig.",
  "jsconfig.",
  "eslint.config.",
  "prettier.config.",
  ".eslintrc",
  ".prettierrc",
  ".stylelintrc",
  ".babelrc",
  ".swcrc",
];

const CONFIG_NAMES = new Set([
  ".eslintrc",
  ".prettierrc",
  ".stylelintrc",
  ".babelrc",
  ".swcrc",
]);

function fileSpec(name: string): GlyphSpec {
  const lower = name.toLowerCase();
  const exact = EXACT_FILES[lower];
  if (exact) return exact;
  if (lower.startsWith(".env")) return { icon: FileKeyIcon, color: "#f0c94a" };
  if (lower.startsWith("dockerfile") || lower.startsWith("docker-compose")) {
    return { icon: FileCogIcon, color: "#2496ed" };
  }
  if (lower.startsWith("readme")) return { icon: FileBookmarkIcon, color: "#519aba" };
  if (lower.startsWith("license")) return { icon: LicenseIcon, color: "#d19a66" };
  if (lower.startsWith("tsconfig.")) return { icon: TypescriptIcon, color: "#3178c6" };
  if (lower.startsWith("jsconfig.")) return { icon: JavaScriptIcon, color: "#f0db4f" };
  if (
    CONFIG_NAMES.has(lower) ||
    CONFIG_PREFIXES.some((prefix) => lower.startsWith(prefix)) ||
    lower.endsWith(".config.js") ||
    lower.endsWith(".config.ts") ||
    lower.endsWith(".config.mjs") ||
    lower.endsWith(".config.cjs")
  ) {
    const isBuildTool = /^(vite|uno|webpack|rollup|tailwind|postcss|babel)\.config\./.test(lower);
    return {
      icon: Configuration01Icon,
      color: isBuildTool ? "#f0b429" : "#c678dd",
    };
  }
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot + 1) : "";
  if (ext && EXT_ICONS[ext]) return EXT_ICONS[ext];
  return { icon: File01Icon, color: DEFAULT_FILE };
}

export function FileGlyph({
  name,
  isDir,
  open = false,
  size = 16,
}: {
  name: string;
  isDir: boolean;
  open?: boolean;
  size?: number;
}) {
  const spec = isDir ? folderSpec(name, open) : fileSpec(name);
  return (
    <UiIcon
      icon={spec.icon}
      size={size}
      strokeWidth={1.6}
      className="shrink-0"
      style={{ color: spec.color }}
    />
  );
}
