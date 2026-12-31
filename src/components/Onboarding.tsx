import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowRight01Icon,
  Cancel01Icon,
  ComputerIcon,
  ComputerTerminal01Icon,
  Copy01Icon,
  Database01Icon,
  GitBranchIcon,
  MinusSignIcon,
  Moon02Icon,
  PuzzleIcon,
  ServerStackIcon,
  SquareIcon,
  Sun03Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon, type IconSvgElement } from "./icons";
import { WindowResizeHandles } from "./TitleBar";
import {
  DEFAULT_MODULES,
  MODULE_DESCRIPTIONS,
  MODULE_KEYS,
  MODULE_LABELS,
  type ModuleKey,
  type ModuleSettings,
  type ThemeMode,
} from "../lib/settings";
import { useWorkspace } from "../stores/workspace";

const MODULE_ICONS: Record<ModuleKey, IconSvgElement> = {
  git: GitBranchIcon,
  terminal: ComputerTerminal01Icon,
  database: Database01Icon,
  remote: ServerStackIcon,
};

const MODULE_TITLES: Record<ModuleKey, string> = {
  git: "Git",
  terminal: "终端",
  database: "数据库",
  remote: "SSH 远程（SFTP + 脚本）",
};

const THEME_CHOICES: { value: ThemeMode; label: string; icon: IconSvgElement }[] = [
  { value: "system", label: "跟随系统", icon: ComputerIcon },
  { value: "light", label: "浅色", icon: Sun03Icon },
  { value: "dark", label: "深色", icon: Moon02Icon },
];

function OnboardingSwitch({
  checked,
  onChange,
  label,
  testId,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={`relative inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full border transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/70 ${
        checked ? "border-accent bg-accent" : "border-line bg-panel-2"
      }`}
    >
      <span
        aria-hidden
        className={`inline-block h-[16px] w-[16px] rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[20px]" : "translate-x-[2px]"
        }`}
      />
      <span className="sr-only">{checked ? "已开启" : "已关闭"}</span>
    </button>
  );
}

/** Full-window first-run setup wizard shown before the editor is unlocked. */
export default function Onboarding() {
  const settingsTheme = useWorkspace((s) => s.settings.theme);
  const settingsModules = useWorkspace((s) => s.settings.modules);
  const updateSettings = useWorkspace((s) => s.updateSettings);
  const [theme, setTheme] = useState<ThemeMode>(settingsTheme);
  const [modules, setModules] = useState<ModuleSettings>(() => ({
    ...DEFAULT_MODULES,
    ...settingsModules,
  }));
  const [maximized, setMaximized] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const win = getCurrentWindow();
    void win
      .isMaximized()
      .then((value) => {
        if (!cancelled) setMaximized(value);
      })
      .catch(() => {});
    void win
      .onResized(() => {
        void win
          .isMaximized()
          .then((value) => {
            if (!cancelled) setMaximized(value);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const finish = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await updateSettings({ theme, modules, onboarded: true });
      // Restore the workspace right away, and persist immediately so the wizard is
      // never shown twice after a quick close.
      void useWorkspace.getState().startSession();
      await useWorkspace.getState().writeSettingsFile();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [modules, theme, updateSettings]);

  // Enter continues; Esc cannot dismiss the wizard, while Tab / Space keep their
  // native focus and switch / segmented-control behavior.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        void finish();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [finish]);

  const selectTheme = (next: ThemeMode) => {
    setTheme(next);
    // Apply the full-page preview immediately; continuing later persists it again.
    void updateSettings({ theme: next });
  };

  const toggleModule = (key: ModuleKey) => {
    setModules((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="flex h-screen flex-col overflow-hidden border border-frame bg-bg text-[13px] text-ink select-none"
      data-testid="onboarding"
    >
      <header
        className="relative flex h-9 shrink-0 items-center bg-transparent pr-0.5 select-none"
        data-testid="onboarding-title-bar"
      >
        <div
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3"
          data-tauri-drag-region
        >
          <img
            src="/logo.png"
            alt="Pantala"
            draggable={false}
            className="h-[20px] w-[20px] shrink-0 select-none"
            data-tauri-drag-region
          />
          <span
            className="shrink-0 text-[12px] font-semibold tracking-wide text-ink"
            data-tauri-drag-region
          >
            Pantala
          </span>
          <div
            className="h-full min-w-4 flex-1"
            data-tauri-drag-region
            onDoubleClick={() => {
              void getCurrentWindow().toggleMaximize().catch(() => {});
            }}
          />
        </div>
        <div className="flex h-full shrink-0 items-center" data-window-controls>
          <button
            type="button"
            aria-label="最小化窗口"
            title="最小化"
            onClick={() => void getCurrentWindow().minimize().catch(() => {})}
            className="flex h-7 w-9 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={MinusSignIcon} size={14} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            aria-label={maximized ? "还原窗口" : "最大化窗口"}
            title={maximized ? "还原" : "最大化"}
            onClick={() => void getCurrentWindow().toggleMaximize().catch(() => {})}
            className="flex h-7 w-9 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            {maximized ? (
              <UiIcon icon={Copy01Icon} size={13} strokeWidth={1.5} />
            ) : (
              <UiIcon icon={SquareIcon} size={13} strokeWidth={1.5} />
            )}
          </button>
          <button
            type="button"
            aria-label="关闭窗口"
            title="关闭"
            onClick={() => void getCurrentWindow().close().catch(() => {})}
            className="flex h-7 w-9 items-center justify-center rounded-md text-muted hover:bg-[#e81123] hover:text-white"
          >
            <UiIcon icon={Cancel01Icon} size={15} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[560px] flex-col justify-center px-6 py-8">
          <div className="mb-7">
            <h1 className="text-[26px] font-semibold tracking-tight text-ink">Pantala</h1>
            <p className="mt-1.5 text-[13px] text-muted">你的轻量编码工作台，从这里开始。</p>
          </div>

          <section className="mb-6" aria-label="外观">
            <div className="mb-2 flex items-center gap-2 px-0.5">
              <UiIcon icon={Moon02Icon} size={14} strokeWidth={1.7} className="text-muted" />
              <h2 className="text-[12px] font-semibold tracking-wide text-muted">外观</h2>
            </div>
            <div
              role="radiogroup"
              aria-label="外观主题"
              data-testid="onboarding-theme"
              className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-panel/50 p-1"
            >
              {THEME_CHOICES.map((choice) => {
                const active = theme === choice.value;
                return (
                  <button
                    key={choice.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`onboarding-theme-${choice.value}`}
                    onClick={() => selectTheme(choice.value)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12px] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent/70 ${
                      active
                        ? "bg-accent/15 font-medium text-accent-2 shadow-[inset_0_0_0_1px_var(--color-accent)]"
                        : "text-muted hover:bg-panel-2 hover:text-ink"
                    }`}
                  >
                    <UiIcon icon={choice.icon} size={14} strokeWidth={1.7} />
                    {choice.label}
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-label="模块">
            <div className="mb-2 flex items-center gap-2 px-0.5">
              <UiIcon icon={PuzzleIcon} size={14} strokeWidth={1.7} className="text-muted" />
              <h2 className="text-[12px] font-semibold tracking-wide text-muted">模块</h2>
            </div>
            <div className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line bg-panel/50">
              {MODULE_KEYS.map((key) => {
                const checked = modules[key];
                return (
                  <div
                    key={key}
                    data-testid={`onboarding-module-${key}`}
                    onClick={() => toggleModule(key)}
                    className="flex cursor-pointer items-center justify-between gap-4 px-3.5 py-3 hover:bg-panel/40"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/70 bg-panel-2 text-muted">
                        <UiIcon icon={MODULE_ICONS[key]} size={15} strokeWidth={1.6} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-ink">{MODULE_TITLES[key]}</div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-muted">
                          {MODULE_DESCRIPTIONS[key]}
                          {key === "remote" ? "（即将推出）" : ""}
                        </div>
                      </div>
                    </div>
                    <OnboardingSwitch
                      checked={checked}
                      onChange={() => toggleModule(key)}
                      label={`${MODULE_LABELS[key]}模块`}
                      testId={`onboarding-switch-${key}`}
                    />
                  </div>
                );
              })}
            </div>
            <p className="mt-2 px-1 text-[10.5px] leading-relaxed text-muted/80">
              以上模块之后都可以在「设置 → 模块」中随时开启或关闭；关闭的模块不会加载相关代码。
            </p>
          </section>

          <div className="mt-7 flex items-center justify-between gap-3">
            <span className="text-[10.5px] text-muted/70">Enter 继续 · Tab / Space 切换</span>
            <button
              type="button"
              autoFocus
              disabled={busy}
              data-testid="onboarding-continue"
              onClick={() => void finish()}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-[#1a1405] transition-colors outline-none hover:bg-accent-2 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60"
            >
              继续
              <UiIcon icon={ArrowRight01Icon} size={15} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </div>
      <WindowResizeHandles />
    </div>
  );
}
