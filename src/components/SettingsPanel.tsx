import type { EditorSettings } from "../lib/settings";
import { useWorkspace } from "../stores/workspace";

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
            数据库
          </p>
          <div className="pb-1 text-[11px] leading-relaxed text-muted/80">
            默认只读，不会执行任何修改数据的语句。开启写操作后，UPDATE / DELETE / DDL 仍需逐次确认，无 WHERE 的 UPDATE / DELETE 会额外警告；单个连接也可单独设为只读。
          </div>
          {checkbox("允许数据库写操作", "dbAllowWrite")}
          {numberInput("查询结果行数上限", "dbMaxRows", { min: 10, max: 100000, step: 100 })}
          {numberInput("查询超时 (ms)", "dbQueryTimeoutMs", { min: 1000, max: 600000, step: 1000 })}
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
