import { useEffect } from "react";

interface ShortcutGroup {
  title: string;
  items: { keys: string; description: string }[];
}

const GROUPS: ShortcutGroup[] = [
  {
    title: "文件",
    items: [
      { keys: "Ctrl+S", description: "保存当前文件" },
      { keys: "Ctrl+Shift+S", description: "保存所有未保存的文件" },
      { keys: "Ctrl+W", description: "关闭当前标签页" },
      { keys: "Ctrl+,", description: "打开设置" },
      { keys: "Ctrl+Shift+,", description: "打开设置文件 settings.json" },
    ],
  },
  {
    title: "导航与面板",
    items: [
      { keys: "Ctrl+P", description: "快速打开文件（跨项目）" },
      { keys: "Ctrl+Shift+P", description: "命令面板" },
      { keys: "Ctrl+Shift+F", description: "全局内容搜索" },
      { keys: "Ctrl+G", description: "跳转到行" },
      { keys: "Ctrl+Tab / Ctrl+Shift+Tab", description: "切换到下一个 / 上一个标签页" },
      { keys: "Ctrl+B", description: "显示 / 隐藏侧栏" },
      { keys: "Ctrl+Shift+E", description: "切换到资源管理器" },
      { keys: "Ctrl+Shift+G", description: "切换到源代码管理" },
      { keys: "Ctrl+`", description: "在外部终端打开当前目录" },
      { keys: "F1", description: "打开本快捷键列表" },
    ],
  },
  {
    title: "编辑",
    items: [
      { keys: "Ctrl+F", description: "查找" },
      { keys: "Ctrl+H", description: "查找和替换" },
      { keys: "Ctrl+D", description: "选中下一个相同词（多光标）" },
      { keys: "Ctrl+Alt+↑ / ↓", description: "在上方 / 下方添加光标" },
      { keys: "Ctrl+/", description: "切换行注释" },
      { keys: "Ctrl+Z / Ctrl+Y", description: "撤销 / 重做" },
      { keys: "Tab / Shift+Tab", description: "缩进 / 反缩进" },
    ],
  },
  {
    title: "布局与 Git",
    items: [
      { keys: "Ctrl+\\", description: "拆分 / 关闭左右分栏" },
      { keys: "Ctrl+Enter", description: "在提交信息框中提交" },
      { keys: "Esc", description: "关闭对话框 / 差异视图 / 审阅模式" },
      { keys: "F2", description: "性能面板（?perf）" },
    ],
  },
];

export function ShortcutsPanel({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[86] flex items-start justify-center bg-black/45 pt-[8vh]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label="快捷键"
        data-testid="shortcuts-panel"
        className="flex max-h-[82vh] w-[720px] max-w-[94vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
          <span className="text-[13px] font-medium text-ink">键盘快捷键</span>
          <button
            type="button"
            aria-label="关闭快捷键面板"
            title="关闭 (Esc)"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 overflow-y-auto p-4 sm:grid-cols-2">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h2 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
                {group.title}
              </h2>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 rounded px-1.5 py-1 text-[12px] hover:bg-panel"
                  >
                    <span className="text-muted">{item.description}</span>
                    <kbd className="shrink-0 rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] text-ink">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className="shrink-0 border-t border-line px-4 py-1.5 text-[11px] text-muted">
          按 F1 可随时打开本列表；Esc 关闭。
        </div>
      </div>
    </div>
  );
}
