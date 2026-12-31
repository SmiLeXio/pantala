import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import type { EditorSettings } from "../lib/settings";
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
    <>
      <p className="mt-3 border-t border-line pt-2 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
        关于与更新
      </p>
      <div className="flex items-center justify-between gap-3 py-1.5 text-[12px] text-muted">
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

      <div className="pb-1 text-[11px] leading-relaxed text-muted/75">
        从 GitHub Releases 获取最新正式版本；发现新版本后可在应用内下载安装包、校验 SHA-256
        并重启完成安装（Windows 安装版）。也可打开发布页手动下载或使用便携版。
      </div>
    </>
  );
}

export function SettingsPanel() {
  const settings = useWorkspace((s) => s.settings);
  const settingsPath = useWorkspace((s) => s.settingsPath);
  const updateSettings = useWorkspace((s) => s.updateSettings);
  const setOpen = useWorkspace((s) => s.setSettingsOpen);
  const openFile = useWorkspace((s) => s.openFile);

  const close = () => setOpen(false);

  const numberInput = (
    label: string,
    key: "fontSize" | "tabSize" | "autoSaveDelay" | "dbMaxRows" | "dbQueryTimeoutMs",
    attrs: { min: number; max: number; step?: number },
  ) => (
    <label className="flex items-center justify-between gap-4 py-1.5 text-[12px] text-muted">
      <span>{label}</span>
      <input
        type="number"
        aria-label={label}
        min={attrs.min}
        max={attrs.max}
        step={attrs.step ?? 1}
        value={settings[key]}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) void updateSettings({ [key]: v } as Partial<EditorSettings>);
        }}
        className="h-7 w-24 rounded border border-line bg-bg px-2 text-right text-[12px] text-ink outline-none focus:border-accent/70"
      />
    </label>
  );

  const checkbox = (label: string, key: "lineNumbers" | "wordWrap" | "autoSave" | "trimTrailingWhitespace" | "showHidden" | "showIgnored" | "cursorSmoothCaretAnimation" | "dbAllowWrite") => (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-1.5 text-[12px] text-muted hover:text-ink">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={settings[key]}
        onChange={(e) => void updateSettings({ [key]: e.target.checked } as Partial<EditorSettings>)}
        className="accent-[var(--color-accent)]"
      />
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/40 pt-[8vh]"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-label="设置"
        className="flex max-h-[84vh] w-[560px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <span className="text-[13px] font-medium text-ink">设置</span>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={close}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          <p className="pt-1 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">外观</p>
          <label className="flex items-center justify-between gap-4 py-1.5 text-[12px] text-muted">
            <span>主题</span>
            <select
              aria-label="主题"
              value={settings.theme}
              onChange={(e) =>
                void updateSettings({ theme: e.target.value as "dark" | "light" | "system" })
              }
              className="h-7 w-36 rounded border border-line bg-bg px-2 text-[12px] text-ink outline-none focus:border-accent/70"
            >
              <option value="dark">深色</option>
              <option value="light">浅色</option>
              <option value="system">跟随系统</option>
            </select>
          </label>
          {numberInput("字号 (px)", "fontSize", { min: 8, max: 48, step: 0.5 })}
          <label className="flex items-center justify-between gap-4 py-1.5 text-[12px] text-muted">
            <span>字体</span>
            <input
              type="text"
              aria-label="字体"
              value={settings.fontFamily}
              onChange={(e) => void updateSettings({ fontFamily: e.target.value })}
              spellCheck={false}
              className="h-7 w-72 rounded border border-line bg-bg px-2 text-[12px] text-ink outline-none focus:border-accent/70"
            />
          </label>

          <p className="mt-3 border-t border-line pt-2 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            编辑器
          </p>
          {numberInput("Tab 宽度", "tabSize", { min: 1, max: 8 })}
          <label className="flex items-center justify-between gap-4 py-1.5 text-[12px] text-muted">
            <span>光标样式</span>
            <select
              aria-label="光标样式"
              value={settings.cursorStyle}
              onChange={(e) =>
                void updateSettings({ cursorStyle: e.target.value as EditorSettings["cursorStyle"] })
              }
              className="h-7 w-36 rounded border border-line bg-bg px-2 text-[12px] text-ink outline-none focus:border-accent/70"
            >
              <option value="blink">blink（默认）</option>
              <option value="smooth">smooth</option>
              <option value="phase">phase</option>
              <option value="expand">expand</option>
              <option value="solid">solid</option>
            </select>
          </label>
          <label
            className="flex cursor-pointer items-center justify-between gap-4 py-1.5 text-[12px] text-muted hover:text-ink"
            title="控制光标移动 / 输入时是否平滑滑动"
          >
            <span>光标平滑插入动画</span>
            <input
              type="checkbox"
              aria-label="光标平滑插入动画"
              checked={settings.cursorSmoothCaretAnimation}
              onChange={(e) =>
                void updateSettings({ cursorSmoothCaretAnimation: e.target.checked })
              }
              className="accent-[var(--color-accent)]"
            />
          </label>
          {checkbox("显示行号", "lineNumbers")}
          {checkbox("自动换行", "wordWrap")}
          {checkbox("自动保存", "autoSave")}
          {settings.autoSave && numberInput("自动保存延迟 (ms)", "autoSaveDelay", { min: 200, max: 10000, step: 100 })}
          {checkbox("保存时清理行尾空白", "trimTrailingWhitespace")}

          <p className="mt-3 border-t border-line pt-2 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            资源管理器
          </p>
          {checkbox("显示被忽略文件（.gitignore / .ignore）", "showIgnored")}
          {checkbox("显示隐藏文件", "showHidden")}

          <p className="mt-3 border-t border-line pt-2 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            Git
          </p>
          <label className="flex items-center justify-between gap-4 py-1.5 text-[12px] text-muted">
            <span>拉取策略</span>
            <select
              aria-label="拉取策略"
              data-testid="settings-git-pull-mode"
              value={settings.gitPullMode}
              onChange={(e) =>
                void updateSettings({
                  gitPullMode: e.target.value as EditorSettings["gitPullMode"],
                })
              }
              className="h-7 w-44 rounded border border-line bg-bg px-2 text-[12px] text-ink outline-none focus:border-accent/70"
            >
              <option value="auto">自动（跟随 Git 配置）</option>
              <option value="ff-only">仅快进（ff-only）</option>
              <option value="merge">合并（merge）</option>
              <option value="rebase">变基（rebase）</option>
            </select>
          </label>
          <p className="pb-1 text-[11px] leading-relaxed text-muted/80">
            自动模式优先遵循 pull.rebase / pull.ff 配置；本地与远端分叉时会弹窗让你选择变基或合并。
          </p>

          <p className="mt-3 border-t border-line pt-2 pb-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            数据库
          </p>
          <div className="pb-1 text-[11px] leading-relaxed text-muted/80">
            默认只读，不会执行任何修改数据的语句。开启写操作后，UPDATE / DELETE / DDL 仍需逐次确认，无 WHERE 的 UPDATE / DELETE 会额外警告；单个连接也可单独设为只读。
          </div>
          {checkbox("允许数据库写操作", "dbAllowWrite")}
          {numberInput("查询结果行数上限", "dbMaxRows", { min: 10, max: 100000, step: 100 })}
          {numberInput("查询超时 (ms)", "dbQueryTimeoutMs", { min: 1000, max: 600000, step: 1000 })}

          <UpdateSection />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
          <button
            type="button"
            disabled={!settingsPath}
            onClick={() => {
              if (settingsPath) {
                close();
                void openFile(settingsPath);
              }
            }}
            title={settingsPath ?? "设置文件路径不可用"}
            className="rounded border border-line px-2.5 py-1 text-[12px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            打开 settings.json
          </button>
          <button
            type="button"
            onClick={close}
            className="rounded bg-accent px-3 py-1 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
