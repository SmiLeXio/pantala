import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Cancel01Icon,
  CheckIcon,
  ChevronDownIcon,
  MinusSignIcon,
  PlusSignIcon,
  Search01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";

import { KeybindingsPage } from "./KeybindingsPage";
import { UiIcon } from "./icons";
import {
  MODULE_LABELS,
  type EditorSettings,
  type KeybindingsMap,
  type ModuleKey,
  type SettingsCategory,
} from "../lib/settings";
import {
  SETTINGS_GROUPS,
  SETTINGS_SCHEMA,
  THEME_OPTIONS,
  defaultValueFor,
  formatSettingValue,
  getSettingValue,
  isSettingModified,
  optionsFor,
  settingMatchesQuery,
  settingPatch,
  settingsInGroup,
  type SettingDef,
  type SettingOption,
} from "../lib/settingsSchema";
import { notify } from "../lib/notify";
import {
  downloadUpdate,
  formatError,
  getAppVersion,
  installUpdate,
  openExternalUrl,
} from "../lib/tauri";
import {
  checkForUpdates,
  findWindowsInstaller,
  parseSha256,
  RELEASES_PAGE,
  type ReleaseInfo,
  type UpdateDownloadProgress,
} from "../lib/updates";
import { useTerminals } from "../stores/terminal";
import { useWorkspace } from "../stores/workspace";

type UpdateState =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "downloaded"
  | "installing"
  | "uptodate";

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function UpdateSection() {
  const [current, setCurrent] = useState("");
  const [state, setState] = useState<UpdateState>("idle");
  const [latest, setLatest] = useState<ReleaseInfo | null>(null);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [installerPath, setInstallerPath] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getAppVersion()
      .then((version) => {
        if (alive) setCurrent(version);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;
    void listen<UpdateDownloadProgress>("update-download-progress", (event) => {
      if (alive) setProgress(event.payload);
    })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const openRelease = (url: string) => {
    void openExternalUrl(url).catch((err) => {
      notify.error("打开链接失败", { description: formatError(err) });
    });
  };

  const check = async () => {
    if (!current || state === "checking" || state === "downloading" || state === "installing") {
      return;
    }
    setState("checking");
    setLatest(null);
    setProgress(null);
    setInstallerPath(null);
    try {
      const result = await checkForUpdates(current);
      setLatest(result.latest);
      setState(result.hasUpdate ? "available" : "uptodate");
    } catch (err) {
      notify.error("检查更新失败", {
        description: err instanceof Error ? err.message : String(err),
      });
      setState("idle");
    }
  };

  const startDownload = async () => {
    if (!latest || state === "downloading") return;
    setInstallerPath(null);
    const asset = findWindowsInstaller(latest);
    if (!asset) {
      notify.error("无法自动更新", {
        description: "该版本没有附带 Windows 安装包，请打开发布页手动下载",
      });
      return;
    }
    const digest = parseSha256(asset.digest);
    if (!digest) {
      notify.error("无法自动更新", {
        description: "发布资源缺少 SHA-256 校验信息，请打开发布页手动下载",
      });
      return;
    }
    setState("downloading");
    setProgress({ downloaded: 0, total: asset.size || null, percent: 0 });
    try {
      const path = await downloadUpdate({
        url: asset.url,
        fileName: asset.name,
        expectedSha256: digest,
        expectedSize: asset.size || null,
      });
      setInstallerPath(path);
      setState("ready");
    } catch (err) {
      notify.error("更新下载失败", { description: formatError(err) });
      setState("available");
    }
  };

  const installNow = async () => {
    if (!installerPath || state === "installing") return;
    setState("installing");
    try {
      // The installer may close the app via RestartManager; save dirty files first.
      await useWorkspace.getState().saveAll().catch(() => {});
      await installUpdate(installerPath);
      // The app exits shortly after the installer starts; keep the installing card visible.
    } catch (err) {
      notify.error("启动安装失败", { description: formatError(err) });
      setState("ready");
    }
  };

  const busy = state === "checking" || state === "downloading" || state === "installing";
  const installer = latest ? findWindowsInstaller(latest) : null;
  const canAutoInstall = !!installer && !!parseSha256(installer.digest);
  const percent = progress
    ? (progress.percent ??
      (progress.total && progress.total > 0
        ? Math.min(100, (progress.downloaded / progress.total) * 100)
        : 0))
    : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-[12px] text-muted">
        <span>
          当前版本{" "}
          <span data-testid="app-version" className="font-mono text-ink">
            v{current || "…"}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="check-updates"
            disabled={!current || busy}
            onClick={() => void check()}
            className="h-7 rounded border border-line px-2.5 text-[12px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            {state === "checking" ? "正在检查…" : "检查更新"}
          </button>
          <button
            type="button"
            data-testid="open-releases"
            onClick={() => openRelease(latest?.url ?? RELEASES_PAGE)}
            className="h-7 rounded border border-line px-2.5 text-[12px] text-muted hover:bg-panel hover:text-ink"
          >
            发布页
          </button>
        </div>
      </div>

      {state === "available" && latest && (
        <div
          data-testid="update-available"
          className="mb-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-400"
        >
          <div>
            发现新版本 <span className="font-mono font-semibold">v{latest.version}</span>（当前 v
            {current}）
            {canAutoInstall && installer ? (
              <>，安装包大小约 {formatMegabytes(installer.size)}。</>
            ) : (
              <>。</>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {canAutoInstall ? (
              <button
                type="button"
                data-testid="update-download"
                onClick={() => void startDownload()}
                className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
              >
                下载并安装
              </button>
            ) : (
              <span className="text-[11px] text-emerald-300/85">
                该版本未提供可自动安装的 Windows 安装包，请从发布页下载。
              </span>
            )}
            <button
              type="button"
              data-testid="update-open-release"
              onClick={() => openRelease(latest.url)}
              className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/10"
            >
              打开发布页
            </button>
          </div>
        </div>
      )}

      {state === "downloading" && latest && (
        <div
          data-testid="update-downloading"
          className="mb-1 rounded border border-line bg-bg/50 px-3 py-2 text-[12px] text-muted"
        >
          <div className="flex items-center justify-between gap-2">
            <span>正在下载 v{latest.version} 安装包…</span>
            <span data-testid="update-progress-text" className="font-mono text-[11px] text-ink">
              {Math.round(percent)}%
              {progress
                ? ` · ${formatMegabytes(progress.downloaded)}${
                    progress.total ? ` / ${formatMegabytes(progress.total)}` : ""
                  }`
                : ""}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-line">
            <div
              data-testid="update-progress-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
              className="h-full rounded bg-accent transition-[width] duration-150"
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          </div>
        </div>
      )}

      {state === "ready" && latest && (
        <div
          data-testid="update-ready"
          className="mb-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-400"
        >
          <div>
            新版本 <span className="font-mono font-semibold">v{latest.version}</span>{" "}
            已下载并通过 SHA-256 校验。是否立即重启并安装？
          </div>
          <div className="mt-1 text-[11px] text-emerald-300/80">
            安装程序会关闭 Pantala，安装完成后自动重新启动。
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              data-testid="update-install-now"
              onClick={() => void installNow()}
              className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
            >
              立即重启并安装
            </button>
            <button
              type="button"
              data-testid="update-install-later"
              onClick={() => setState("downloaded")}
              className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/10"
            >
              稍后
            </button>
          </div>
        </div>
      )}

      {state === "downloaded" && latest && (
        <div
          data-testid="update-downloaded"
          className="mb-1 flex items-center justify-between gap-2 rounded border border-line bg-bg/50 px-3 py-2 text-[12px] text-muted"
        >
          <span>v{latest.version} 安装包已就绪，可随时重启安装。</span>
          <button
            type="button"
            data-testid="update-install-again"
            onClick={() => setState("ready")}
            className="shrink-0 rounded border border-line px-2 py-1 text-[11px] text-ink hover:bg-panel"
          >
            重启并安装
          </button>
        </div>
      )}

      {state === "installing" && (
        <div
          data-testid="update-installing"
          className="mb-1 rounded border border-line bg-bg/50 px-3 py-2 text-[12px] text-muted"
        >
          正在启动安装程序，Pantala 即将关闭并自动重启…
        </div>
      )}

      {state === "uptodate" && (
        <div
          data-testid="update-uptodate"
          className="mb-1 rounded border border-line bg-bg/50 px-3 py-2 text-[12px] text-muted"
        >
          已是最新版本（v{current}）。
        </div>
      )}

      <div className="text-[11px] leading-relaxed text-muted/75">
        从 GitHub Releases 获取最新正式版本；发现新版本后可在应用内下载安装包、校验 SHA-256
        并重启完成安装（Windows 安装版）。也可打开发布页手动下载或使用便携版。
      </div>
    </div>
  );
}

const LAST_CATEGORY_KEY = "pantala.settingsCategory";

function loadLastCategory(): SettingsCategory {
  try {
    const raw = localStorage.getItem(LAST_CATEGORY_KEY);
    if (raw && SETTINGS_GROUPS.some((group) => group.id === raw)) {
      return raw as SettingsCategory;
    }
  } catch {
    // localStorage unavailable
  }
  return "appearance";
}

function saveLastCategory(category: SettingsCategory): void {
  try {
    localStorage.setItem(LAST_CATEGORY_KEY, category);
  } catch {
    // ignore
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, query }: { text: string; query: string }) {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(escapeRegExp);
  if (tokens.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${tokens.join("|")})`, "ig"));
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark key={index} className="rounded-sm bg-accent/25 px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function SwitchVisual({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors ${
        checked ? "bg-accent" : "bg-line"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? "translate-x-[15px]" : "translate-x-[2px]"
        }`}
      />
    </span>
  );
}

function ThemeMiniPane({ dark }: { dark: boolean }) {
  const line = dark ? "bg-[#3a3a44]" : "bg-[#dcdce4]";
  const dim = dark ? "bg-[#2a2a32]" : "bg-[#ececf2]";
  return (
    <div className={`flex h-full min-w-0 flex-1 flex-col gap-1.5 p-2 ${dark ? "bg-[#1a1a1e]" : "bg-white"}`}>
      <div className={`h-1.5 w-2/3 rounded-full ${line}`} />
      <div className="h-1.5 w-1/2 rounded-full bg-accent/80" />
      <div className={`h-1.5 w-3/5 rounded-full ${dim}`} />
    </div>
  );
}

function ThemeCards({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const order = ["dark", "light", "system"];
  const cards = order
    .map((key) => THEME_OPTIONS.find((option) => option.value === key))
    .filter((option): option is SettingOption => !!option);
  return (
    <div role="radiogroup" aria-label="主题" className="flex items-center gap-2">
      {cards.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`主题：${option.label}`}
            data-testid={`setting-theme-${option.value}`}
            onClick={() => onChange(option.value)}
            className={`group flex w-[86px] flex-col gap-1.5 rounded-lg border p-1.5 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/70 ${
              selected
                ? "border-accent/80 bg-accent/10"
                : "border-line bg-bg/40 hover:border-line hover:bg-panel"
            }`}
          >
            <span className="flex h-[48px] w-full overflow-hidden rounded-md border border-line/70">
              {option.value === "dark" && <ThemeMiniPane dark />}
              {option.value === "light" && <ThemeMiniPane dark={false} />}
              {option.value === "system" && (
                <>
                  <ThemeMiniPane dark />
                  <div className="h-full w-px shrink-0 bg-line" />
                  <ThemeMiniPane dark={false} />
                </>
              )}
            </span>
            <span className="flex items-center justify-between gap-1 px-0.5">
              <span className={`text-[11px] ${selected ? "font-medium text-accent-2" : "text-muted"}`}>
                {option.label}
              </span>
              {selected && (
                <UiIcon icon={CheckIcon} size={11} strokeWidth={2.2} className="shrink-0 text-accent-2" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function CursorPreview({ style }: { style: string }) {
  return (
    <span
      aria-hidden
      data-testid="cursor-preview"
      data-cursor-style={style}
      className="inline-flex h-7 items-center rounded-md border border-line bg-bg px-2 font-mono text-[11px] text-ink"
    >
      <span className="text-muted">Aa</span>
      <span className="cursor-preview-bar ml-1 inline-block h-4 w-[2px] rounded-full bg-accent" />
    </span>
  );
}

function NumberStepper({
  def,
  value,
  onChange,
}: {
  def: SettingDef;
  value: number;
  onChange: (value: number) => void;
}) {
  const min = def.min ?? 0;
  const max = def.max ?? 999999;
  const step = def.step ?? 1;
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const clampValue = (raw: number) => Math.min(max, Math.max(min, Number(raw.toFixed(4))));

  const commit = (raw: string) => {
    if (raw.trim() === "") {
      setText(String(value));
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    const next = clampValue(parsed);
    setText(String(next));
    if (next !== value) onChange(next);
  };

  const bump = (direction: 1 | -1) => {
    const next = clampValue(value + direction * step);
    if (next !== value) onChange(next);
  };

  return (
    <span className="inline-flex h-7 items-center overflow-hidden rounded-md border border-line bg-bg">
      <button
        type="button"
        aria-label={`减少 ${def.label}`}
        title={`减少 ${step}`}
        disabled={value <= min}
        onClick={() => bump(-1)}
        className="flex h-full w-7 items-center justify-center text-muted hover:bg-panel hover:text-ink disabled:opacity-35"
      >
        <UiIcon icon={MinusSignIcon} size={12} strokeWidth={1.8} />
      </button>
      <input
        type="number"
        aria-label={def.label}
        data-testid={`setting-input-${def.key}`}
        min={min}
        max={max}
        step={step}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(e.currentTarget.value);
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            setText(String(value));
            e.currentTarget.blur();
          }
        }}
        className="h-full w-[52px] [appearance:textfield] border-x border-line bg-transparent text-center font-mono text-[12px] text-ink outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label={`增加 ${def.label}`}
        title={`增加 ${step}`}
        disabled={value >= max}
        onClick={() => bump(1)}
        className="flex h-full w-7 items-center justify-center text-muted hover:bg-panel hover:text-ink disabled:opacity-35"
      >
        <UiIcon icon={PlusSignIcon} size={12} strokeWidth={1.8} />
      </button>
    </span>
  );
}

function SelectControl({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  options: SettingOption[];
  onChange: (value: string) => void;
  testId?: string;
}) {
  return (
    <span className="relative inline-flex items-center">
      <select
        aria-label={label}
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-[180px] appearance-none rounded-md border border-line bg-bg pr-7 pl-2 text-[11.5px] text-ink outline-none focus:border-accent/70"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <UiIcon
        icon={ChevronDownIcon}
        size={12}
        strokeWidth={1.8}
        className="pointer-events-none absolute right-2 text-muted"
      />
    </span>
  );
}

function SettingRow({
  def,
  settings,
  highlighted,
  onChange,
  onReset,
}: {
  def: SettingDef;
  settings: EditorSettings;
  highlighted: boolean;
  onChange: (value: unknown) => void;
  onReset: () => void;
}) {
  const value = getSettingValue(settings, def.key);
  const modified = isSettingModified(settings, def);
  const rowTone = `relative border-l-2 transition-colors ${
    highlighted ? "border-l-accent bg-accent/10" : "border-l-transparent"
  }`;

  const labelBlock = (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
        <span>{def.label}</span>
        {modified && <span title="已修改" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
      </div>
      <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{def.description}</div>
    </div>
  );

  const resetButton = modified ? (
    <button
      type="button"
      aria-label={`恢复默认 ${def.label}`}
      title={`恢复默认（${formatSettingValue({ ...settings, ...settingPatch(settings, def.key, defaultValueFor(def.key)) }, def)}）`}
      onClick={(e) => {
        e.stopPropagation();
        onReset();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
    >
      <UiIcon icon={Undo02Icon} size={13} strokeWidth={1.7} />
    </button>
  ) : null;

  if (def.control === "toggle") {
    const checked = !!value;
    return (
      <div
        role="switch"
        aria-checked={checked}
        aria-label={def.label}
        tabIndex={0}
        data-setting-key={def.key}
        data-testid={`setting-row-${def.key}`}
        onClick={() => onChange(!checked)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onChange(!checked);
          }
        }}
        className={`flex cursor-pointer items-center justify-between gap-4 px-3.5 py-2.5 outline-none hover:bg-panel/40 focus-visible:bg-panel/50 ${rowTone}`}
      >
        {labelBlock}
        <div className="flex shrink-0 items-center gap-1.5">
          {resetButton}
          <SwitchVisual checked={checked} />
        </div>
      </div>
    );
  }

  let control: React.ReactNode = null;
  switch (def.control) {
    case "theme":
      control = (
        <ThemeCards
          value={String(value ?? "dark")}
          onChange={(next) => onChange(next)}
        />
      );
      break;
    case "cursor": {
      const style = String(value ?? "blink");
      control = (
        <div className="flex items-center gap-2">
          <SelectControl
            label={def.label}
            value={style}
            options={optionsFor(def)}
            onChange={(next) => onChange(next)}
          />
          <CursorPreview style={style} />
        </div>
      );
      break;
    }
    case "select":
      control = (
        <SelectControl
          label={def.label}
          value={String(value ?? "")}
          options={optionsFor(def)}
          onChange={(next) => onChange(next)}
          testId={def.key === "gitPullMode" ? "settings-git-pull-mode" : undefined}
        />
      );
      break;
    case "number":
    case "slider": {
      const numeric = typeof value === "number" ? value : Number(value ?? 0);
      control = (
        <div className="flex items-center gap-2.5">
          <NumberStepper def={def} value={numeric} onChange={(next) => onChange(next)} />
          {def.key === "fontSize" ? (
            <span
              aria-hidden
              data-testid="font-size-preview"
              className="flex h-7 min-w-[92px] items-center justify-center rounded-md border border-line/70 bg-bg px-2 leading-none text-ink"
              style={{
                fontFamily: settings.fontFamily,
                fontSize: `${Math.min(24, Math.max(10, numeric))}px`,
              }}
            >
              Aa 123
            </span>
          ) : (
            def.unit && <span className="text-[11px] text-muted">{def.unit}</span>
          )}
        </div>
      );
      break;
    }
    case "font":
      control = (
        <div className="flex w-[250px] flex-col gap-1.5">
          <input
            type="text"
            aria-label={def.label}
            data-testid="setting-input-fontFamily"
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            className="h-7 w-full rounded-md border border-line bg-bg px-2 text-[11.5px] text-ink outline-none focus:border-accent/70"
          />
          <span
            aria-hidden
            className="truncate rounded-md border border-line/60 bg-bg/60 px-2 py-1 text-[11px] text-muted"
            style={{ fontFamily: String(value ?? "") }}
          >
            const pantala = "AaBb 123";
          </span>
        </div>
      );
      break;
    case "text":
      control = (
        <input
          type="text"
          aria-label={def.label}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          className="h-7 w-[220px] rounded-md border border-line bg-bg px-2 text-[11.5px] text-ink outline-none focus:border-accent/70"
        />
      );
      break;
    default:
      control = null;
  }

  return (
    <div
      data-setting-key={def.key}
      data-testid={`setting-row-${def.key}`}
      className={`flex items-center justify-between gap-4 px-3.5 py-2.5 ${rowTone}`}
    >
      {labelBlock}
      <div className="flex min-w-0 shrink-0 items-center gap-2">
        {resetButton}
        {control}
      </div>
    </div>
  );
}

export function SettingsPanel() {
  const settings = useWorkspace((s) => s.settings);
  const settingsPath = useWorkspace((s) => s.settingsPath);
  const settingsTarget = useWorkspace((s) => s.settingsTarget);
  const updateSettings = useWorkspace((s) => s.updateSettings);
  const setOpen = useWorkspace((s) => s.setSettingsOpen);
  const openFile = useWorkspace((s) => s.openFile);

  const [category, setCategory] = useState<SettingsCategory>(() => {
    const target = useWorkspace.getState().settingsTarget;
    if (target?.category && SETTINGS_GROUPS.some((group) => group.id === target.category)) {
      return target.category;
    }
    if (target?.item) {
      const def = SETTINGS_SCHEMA.find((item) => item.key === target.item);
      if (def) return def.group;
    }
    return loadLastCategory();
  });
  const [query, setQuery] = useState("");
  const [resultIndex, setResultIndex] = useState(0);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const [pendingDisable, setPendingDisable] = useState<{
    key: string;
    label: string;
    message: string;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const close = () => setOpen(false);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const changeCategory = (next: SettingsCategory) => {
    setCategory(next);
    saveLastCategory(next);
    setHighlightKey(null);
  };

  useEffect(() => {
    if (!settingsTarget) return;
    const itemDef = settingsTarget.item
      ? SETTINGS_SCHEMA.find((def) => def.key === settingsTarget.item)
      : undefined;
    const next = settingsTarget.category ?? itemDef?.group;
    if (next && SETTINGS_GROUPS.some((group) => group.id === next)) {
      changeCategory(next);
    }
    if (settingsTarget.item) {
      setQuery("");
      setResultIndex(0);
      setHighlightKey(settingsTarget.item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsTarget?.seq]);

  useEffect(() => {
    if (!highlightKey) return;
    const frame = requestAnimationFrame(() => {
      const node = mainRef.current?.querySelector<HTMLElement>(
        `[data-setting-key="${highlightKey}"]`,
      );
      node?.scrollIntoView({ block: "center" });
    });
    const timer = window.setTimeout(() => setHighlightKey(null), 2000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [highlightKey, category]);

  const groupDef = SETTINGS_GROUPS.find((group) => group.id === category) ?? SETTINGS_GROUPS[0];
  const categoryDefs = useMemo(() => settingsInGroup(category), [category]);
  const sections = useMemo(() => {
    const map = new Map<string, SettingDef[]>();
    for (const def of categoryDefs) {
      const key = def.section ?? groupDef.label;
      const list = map.get(key);
      if (list) list.push(def);
      else map.set(key, [def]);
    }
    return [...map.entries()];
  }, [categoryDefs, groupDef.label]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return SETTINGS_SCHEMA.filter((def) => settingMatchesQuery(def, q));
  }, [query]);

  useEffect(() => {
    setResultIndex(0);
  }, [query]);

  const jumpToSetting = (def: SettingDef) => {
    setQuery("");
    setResultIndex(0);
    setCategory(def.group);
    saveLastCategory(def.group);
    setHighlightKey(def.key);
  };

  const cycleCategory = (direction: 1 | -1): SettingsCategory => {
    const index = SETTINGS_GROUPS.findIndex((group) => group.id === category);
    const next = SETTINGS_GROUPS[(index + direction + SETTINGS_GROUPS.length) % SETTINGS_GROUPS.length];
    changeCategory(next.id);
    return next.id;
  };

  /** Apply a module switch; returns false when a confirmation dialog is pending. */
  const handleModuleChange = async (def: SettingDef, next: boolean): Promise<boolean> => {
    const moduleKey = def.key.split(".")[1] as ModuleKey;
    const label = MODULE_LABELS[moduleKey] ?? def.label;
    const st = useWorkspace.getState();
    if (next) {
      await st.updateSettings(settingPatch(st.settings, def.key, true));
      notify.success(`已开启${label}模块，可在左侧栏进入`);
      return true;
    }
    let message: string | null = null;
    if (moduleKey === "terminal") {
      const count = useTerminals.getState().tabs.length;
      if (count > 0) message = `关闭终端模块会关闭 ${count} 个终端会话`;
    } else if (moduleKey === "database") {
      const { useDbStore } = await import("../stores/db");
      const count = useDbStore.getState().tabs.length;
      if (count > 0) message = `关闭数据库模块会关闭 ${count} 个数据库标签并断开连接`;
    }
    if (message) {
      setPendingDisable({ key: def.key, label, message });
      return false;
    }
    await st.updateSettings(settingPatch(st.settings, def.key, false));
    notify.info(`已关闭${label}模块`);
    return true;
  };

  const confirmDisable = async () => {
    if (!pendingDisable) return;
    const target = pendingDisable;
    setPendingDisable(null);
    const st = useWorkspace.getState();
    await st.updateSettings(settingPatch(st.settings, target.key, false));
    notify.info(`已关闭${target.label}模块`);
  };

  useEffect(() => {
    if (!pendingDisable) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPendingDisable(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pendingDisable]);

  const updateDef = (def: SettingDef, value: unknown) => {
    if (def.key.startsWith("modules.")) {
      void handleModuleChange(def, Boolean(value));
      return;
    }
    void updateSettings(settingPatch(settings, def.key, value));
  };

  const resetDef = (def: SettingDef) => {
    if (def.key.startsWith("modules.")) {
      void handleModuleChange(def, Boolean(defaultValueFor(def.key)));
      return;
    }
    void updateSettings(settingPatch(settings, def.key, defaultValueFor(def.key)));
  };

  const updateKeybindings = (next: KeybindingsMap) => {
    void updateSettings({ keybindings: next });
  };

  const canResetPage = useMemo(() => {
    if (category === "keybindings") {
      return Object.keys(settings.keybindings ?? {}).length > 0;
    }
    if (category === "about") return false;
    return categoryDefs.some((def) => isSettingModified(settings, def));
  }, [category, categoryDefs, settings]);

  const resetPage = () => {
    if (!canResetPage) return;
    if (category === "keybindings") {
      updateKeybindings({});
      notify.info("已恢复全部默认快捷键");
      return;
    }
    if (category === "modules") {
      void (async () => {
        for (const def of categoryDefs) {
          if (!isSettingModified(useWorkspace.getState().settings, def)) continue;
          const ok = await handleModuleChange(def, Boolean(defaultValueFor(def.key)));
          if (!ok) return; // waiting for the close confirmation dialog
        }
        notify.info("已恢复「模块」默认设置");
      })();
      return;
    }
    let patch: Partial<EditorSettings> = {};
    let working = settings;
    for (const def of categoryDefs) {
      if (!isSettingModified(working, def)) continue;
      const next = settingPatch(working, def.key, defaultValueFor(def.key));
      patch = { ...patch, ...next };
      working = { ...working, ...next } as EditorSettings;
    }
    void updateSettings(patch);
    notify.info(`已恢复「${groupDef.label}」默认设置`);
  };

  const onDialogKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (query.trim()) setResultIndex((i) => Math.min(results.length - 1, i + 1));
      else cycleCategory(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (query.trim()) setResultIndex((i) => Math.max(0, i - 1));
      else cycleCategory(-1);
    } else if (e.key === "Enter") {
      const q = query.trim();
      if (q && results[resultIndex]) {
        e.preventDefault();
        jumpToSetting(results[resultIndex]);
      }
    }
  };

  const onNavKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = cycleCategory(e.key === "ArrowDown" ? 1 : -1);
    requestAnimationFrame(() => {
      navRef.current
        ?.querySelector<HTMLButtonElement>(`[data-settings-cat="${next}"]`)
        ?.focus();
    });
  };

  const searching = query.trim().length > 0;

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/45 p-4"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        data-testid="settings-dialog"
        className="settings-dialog flex h-[620px] max-h-[86vh] w-[880px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
          <span className="text-[13px] font-semibold text-ink">设置</span>
          <button
            type="button"
            aria-label="关闭设置"
            title="关闭 (Esc)"
            onClick={close}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={15} strokeWidth={1.7} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[190px] shrink-0 flex-col border-r border-line bg-panel/40">
            <div className="shrink-0 p-2.5">
              <div className="relative">
                <UiIcon
                  icon={Search01Icon}
                  size={13}
                  strokeWidth={1.8}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"
                />
                <input
                  ref={searchRef}
                  type="text"
                  data-testid="settings-search"
                  aria-label="搜索设置"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onSearchKeyDown}
                  placeholder="搜索设置…"
                  spellCheck={false}
                  className="h-8 w-full rounded-lg border border-line bg-bg pr-7 pl-8 text-[12px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空设置搜索"
                    title="清空搜索"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="absolute top-1/2 right-1.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
                  >
                    <UiIcon icon={Cancel01Icon} size={11} strokeWidth={1.8} />
                  </button>
                )}
              </div>
            </div>
            <nav
              ref={navRef}
              aria-label="设置分类"
              onKeyDown={onNavKeyDown}
              className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3"
            >
              {SETTINGS_GROUPS.map((group) => {
                const active = !searching && category === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    data-settings-cat={group.id}
                    data-testid={`settings-category-${group.id}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setQuery("");
                      changeCategory(group.id);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-[12px] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
                      active
                        ? "bg-accent/15 font-medium text-accent-2"
                        : "text-muted hover:bg-panel hover:text-ink"
                    }`}
                  >
                    <UiIcon icon={group.icon} size={15} strokeWidth={1.7} className="shrink-0" />
                    <span className="truncate">{group.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel-2">
            {searching ? (
              <>
                <div className="shrink-0 px-5 pt-4 pb-2">
                  <h2 className="text-[15px] font-semibold text-ink">搜索结果</h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    在全部设置中找到 {results.length} 项匹配「{query.trim()}」
                  </p>
                </div>
                <div ref={mainRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
                  {results.length === 0 ? (
                    <div
                      data-testid="settings-search-empty"
                      className="px-2 py-12 text-center text-[12px] text-muted"
                    >
                      没有找到相关设置
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {results.map((def, index) => {
                        const group = SETTINGS_GROUPS.find((g) => g.id === def.group);
                        const selected = index === resultIndex;
                        return (
                          <button
                            key={def.key}
                            type="button"
                            data-testid="settings-search-result"
                            data-key={def.key}
                            onMouseEnter={() => setResultIndex(index)}
                            onClick={() => jumpToSetting(def)}
                            className={`flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
                              selected ? "bg-accent/15" : "hover:bg-panel"
                            }`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-[12.5px] font-medium text-ink">
                                  <Highlight text={def.label} query={query} />
                                </span>
                                <span className="shrink-0 rounded bg-panel px-1.5 py-px text-[10px] text-muted">
                                  {group?.label}
                                </span>
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">
                                <Highlight text={def.description} query={query} />
                              </span>
                            </span>
                            <span className="max-w-[190px] shrink-0 truncate rounded-md border border-line/70 bg-bg/50 px-2 py-1 text-[11px] text-muted">
                              {formatSettingValue(settings, def)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : category === "keybindings" ? (
              <div className="flex min-h-0 flex-1 flex-col px-5 pt-4 pb-3">
                <div className="mb-2.5 shrink-0">
                  <h2 className="text-[15px] font-semibold text-ink">{groupDef.label}</h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    点击组合键录制新的快捷键，修改保存到 settings.json 并立即生效。
                  </p>
                </div>
                <KeybindingsPage
                  overrides={settings.keybindings ?? {}}
                  onChange={updateKeybindings}
                />
              </div>
            ) : (
              <>
                <div className="shrink-0 px-5 pt-4 pb-2">
                  <h2 className="text-[15px] font-semibold text-ink">{groupDef.label}</h2>
                  {groupDef.description && (
                    <p className="mt-0.5 text-[11.5px] text-muted">{groupDef.description}</p>
                  )}
                </div>
                <div ref={mainRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-4">
                  {category === "about" ? (
                    <div className="space-y-3 rounded-xl border border-line bg-panel/50 p-3.5">
                      <UpdateSection />
                      <div className="flex items-center justify-between gap-3 border-t border-line/60 pt-3">
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-ink">重新运行首次设置向导</div>
                          <div className="mt-0.5 text-[11px] leading-relaxed text-muted">
                            重新选择外观和功能模块；不会丢失现有设置和会话。
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid="settings-rerun-onboarding"
                          onClick={() => {
                            close();
                            void useWorkspace.getState().updateSettings({ onboarded: false });
                          }}
                          className="h-7 shrink-0 rounded-md border border-line/80 px-2.5 text-[11.5px] text-muted hover:bg-panel hover:text-ink"
                        >
                          重新运行首次设置向导
                        </button>
                      </div>
                    </div>
                  ) : (
                    sections.map(([section, defs]) => (
                      <section key={section}>
                        <h3 className="mb-1 px-0.5 text-[11px] font-semibold tracking-wider text-muted">
                          {section}
                        </h3>
                        <div className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line bg-panel/50">
                          {defs.map((def) => (
                            <SettingRow
                              key={def.key}
                              def={def}
                              settings={settings}
                              highlighted={highlightKey === def.key}
                              onChange={(value) => updateDef(def, value)}
                              onReset={() => resetDef(def)}
                            />
                          ))}
                        </div>
                      </section>
                    ))
                  )}
                </div>
              </>
            )}

            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-panel/30 px-4 py-2.5">
              <button
                type="button"
                data-testid="settings-reset-page"
                disabled={!canResetPage}
                onClick={resetPage}
                className="flex h-7 items-center gap-1.5 rounded-md border border-line/80 px-2.5 text-[11.5px] text-muted hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                <UiIcon icon={Undo02Icon} size={13} strokeWidth={1.7} />
                恢复本页默认
              </button>
              <button
                type="button"
                data-testid="settings-edit-json"
                disabled={!settingsPath}
                onClick={() => {
                  if (settingsPath) {
                    close();
                    void openFile(settingsPath);
                  }
                }}
                title={settingsPath ?? "设置文件路径不可用"}
                className="h-7 rounded-md border border-line/80 px-2.5 text-[11.5px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
              >
                在 settings.json 中编辑
              </button>
            </div>
          </div>
        </div>
      </div>
      {pendingDisable && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-4"
          onMouseDown={(e) => {
            e.stopPropagation();
            setPendingDisable(null);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="关闭模块"
            data-testid="module-disable-confirm"
            className="w-[390px] max-w-[92vw] rounded-xl border border-line bg-panel-2 p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 className="text-[13px] font-semibold text-ink">关闭{pendingDisable.label}模块？</h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{pendingDisable.message}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-testid="module-disable-confirm-cancel"
                onClick={() => setPendingDisable(null)}
                className="h-7 rounded-md border border-line/80 px-3 text-[11.5px] text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                autoFocus
                data-testid="module-disable-confirm-ok"
                onClick={() => void confirmDisable()}
                className="h-7 rounded-md bg-red-500/85 px-3 text-[11.5px] font-medium text-white hover:bg-red-500"
              >
                关闭模块
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
