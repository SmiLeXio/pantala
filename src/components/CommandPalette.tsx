import { useEffect, useMemo, useRef, useState } from "react";

import { fuzzyMatch } from "../lib/fuzzy";
import { isMarkdownPath } from "../lib/languages";
import { repoForPath, useGit } from "../stores/git";
import { useSearch } from "../stores/search";
import { useWorkspace } from "../stores/workspace";

interface Command {
  id: string;
  title: string;
  shortcut?: string;
  run: () => void | Promise<void>;
}

const THEME_LABEL: Record<string, string> = {
  dark: "深色",
  light: "浅色",
  system: "跟随系统",
};

export function CommandPalette() {
  const setOpen = useWorkspace((s) => s.setCommandPaletteOpen);
  // Subscribe so dynamic command titles stay current while the palette is open.
  const settings = useWorkspace((s) => s.settings);
  const splitOpen = useWorkspace((s) => s.splitOpen);
  const sidebarVisible = useWorkspace((s) => s.sidebarVisible);
  const activeTabId = useWorkspace((s) => s.activeTabId);

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => setOpen(false);

  const commands = useMemo<Command[]>(() => {
    const s = () => useWorkspace.getState();
    const nextTheme = (): "dark" | "light" | "system" =>
      s().settings.theme === "dark" ? "light" : s().settings.theme === "light" ? "system" : "dark";
    const list: Command[] = [
      {
        id: "quick-open",
        title: "快速打开文件…",
        shortcut: "Ctrl+P",
        run: () => {
          close();
          s().setQuickOpenOpen(true);
        },
      },
      {
        id: "content-search",
        title: "搜索: 全局内容搜索…",
        shortcut: "Ctrl+Shift+F",
        run: () => {
          close();
          const st = s();
          if (!st.sidebarVisible) st.toggleSidebar();
          useGit.getState().setSidebarMode("search");
          useSearch.getState().requestFocus();
        },
      },
      {
        id: "find",
        title: "查找",
        shortcut: "Ctrl+F",
        run: () => {
          close();
          s().openFind(s().activePane, false);
        },
      },
      {
        id: "replace",
        title: "查找和替换",
        shortcut: "Ctrl+H",
        run: () => {
          close();
          s().openFind(s().activePane, true);
        },
      },
      {
        id: "goto",
        title: "跳转到行…",
        shortcut: "Ctrl+G",
        run: () => {
          close();
          s().setGotoOpen(true);
        },
      },
      {
        id: "save",
        title: "保存文件",
        shortcut: "Ctrl+S",
        run: () => {
          close();
          void s().saveActive();
        },
      },
      {
        id: "save-all",
        title: "保存所有文件",
        shortcut: "Ctrl+Shift+S",
        run: () => {
          close();
          void s().saveAll();
        },
      },
      {
        id: "close-tab",
        title: "关闭当前标签页",
        shortcut: "Ctrl+W",
        run: () => {
          close();
          const st = s();
          if (st.activeTabId) st.requestCloseTab(st.activeTabId);
        },
      },
      {
        id: "split",
        title: splitOpen ? "关闭分栏" : "拆分编辑器（左右两栏）",
        shortcut: "Ctrl+\\",
        run: () => {
          close();
          s().toggleSplit();
        },
      },
      {
        id: "sidebar",
        title: sidebarVisible ? "隐藏侧栏" : "显示侧栏",
        shortcut: "Ctrl+B",
        run: () => {
          close();
          s().toggleSidebar();
        },
      },
      {
        id: "terminal",
        title: "终端: 显示或隐藏终端面板",
        shortcut: "Ctrl+`",
        run: () => {
          close();
          void s().openTerminalHere();
        },
      },
      {
        id: "wrap",
        title: settings.wordWrap ? "关闭自动换行" : "开启自动换行",
        run: () => {
          close();
          void s().updateSettings({ wordWrap: !s().settings.wordWrap });
        },
      },
      {
        id: "line-numbers",
        title: settings.lineNumbers ? "隐藏行号" : "显示行号",
        run: () => {
          close();
          void s().updateSettings({ lineNumbers: !s().settings.lineNumbers });
        },
      },
      {
        id: "smooth-caret",
        title: settings.cursorSmoothCaretAnimation
          ? "关闭光标平滑插入动画"
          : "开启光标平滑插入动画",
        run: () => {
          close();
          void s().updateSettings({
            cursorSmoothCaretAnimation: !s().settings.cursorSmoothCaretAnimation,
          });
        },
      },
      {
        id: "markdown-read",
        title: "Markdown: 切换聚焦编辑视图（点击段落编辑）",
        run: () => {
          close();
          const st = s();
          const tab = st.tabs.find((t) => t.id === st.activeTabId);
          if (!tab || !isMarkdownPath(tab.path)) return;
          const current = st.markdownModes[tab.id] ?? "source";
          st.setMarkdownMode(tab.id, current === "read" ? "source" : "read");
        },
      },
      {
        id: "markdown-split",
        title: "Markdown: 切换对照视图（左源码右预览）",
        run: () => {
          close();
          const st = s();
          const tab = st.tabs.find((t) => t.id === st.activeTabId);
          if (!tab || !isMarkdownPath(tab.path)) return;
          const current = st.markdownModes[tab.id] ?? "source";
          st.setMarkdownMode(tab.id, current === "split" ? "source" : "split");
        },
      },
      {
        id: "trim",
        title: settings.trimTrailingWhitespace ? "关闭保存时清理行尾空白" : "开启保存时清理行尾空白",
        run: () => {
          close();
          void s().updateSettings({ trimTrailingWhitespace: !s().settings.trimTrailingWhitespace });
        },
      },
      {
        id: "auto-save",
        title: settings.autoSave ? "关闭自动保存" : "开启自动保存",
        run: () => {
          close();
          void s().updateSettings({ autoSave: !s().settings.autoSave });
        },
      },
      {
        id: "theme",
        title: `切换主题（当前：${THEME_LABEL[settings.theme] ?? settings.theme}）`,
        run: () => {
          close();
          void s().updateSettings({ theme: nextTheme() });
        },
      },
      {
        id: "show-ignored",
        title: settings.showIgnored ? "隐藏被忽略文件" : "显示被忽略文件（.gitignore / .ignore）",
        run: () => {
          close();
          void s().updateSettings({ showIgnored: !s().settings.showIgnored });
        },
      },
      {
        id: "show-hidden",
        title: settings.showHidden ? "隐藏隐藏文件" : "显示隐藏文件",
        run: () => {
          close();
          void s().updateSettings({ showHidden: !s().settings.showHidden });
        },
      },
      {
        id: "git-sidebar",
        title: "Git: 打开源代码管理",
        run: () => {
          close();
          const st = s();
          if (!st.sidebarVisible) st.toggleSidebar();
          useGit.getState().setSidebarMode("git");
          useGit.getState().setGitView("changes");
        },
      },
      {
        id: "git-branches",
        title: "Git: 切换分支…",
        run: () => {
          close();
          const wst = s();
          if (!wst.sidebarVisible) wst.toggleSidebar();
          const git = useGit.getState();
          git.setSidebarMode("git");
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo = repoForPath(git.repos, tab?.path) ?? git.activeRepo;
          if (repo) git.openBranchPanel(repo);
        },
      },
      {
        id: "git-review",
        title: "Git: 审阅更改（逐块暂存 / 丢弃）",
        run: () => {
          close();
          const git = useGit.getState();
          const wst = s();
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo =
            repoForPath(git.repos, tab?.path) ??
            git.activeRepo ??
            Object.keys(git.repos)[0];
          if (repo) git.openReview(repo);
        },
      },
      {
        id: "git-history",
        title: "Git: 查看提交历史",
        run: () => {
          close();
          const wst = s();
          if (!wst.sidebarVisible) wst.toggleSidebar();
          const git = useGit.getState();
          git.setSidebarMode("git");
          git.setGitView("history");
        },
      },
      {
        id: "git-refresh",
        title: "Git: 刷新状态",
        run: () => {
          close();
          const git = useGit.getState();
          const wst = s();
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo = repoForPath(git.repos, tab?.path) ?? git.activeRepo;
          if (repo) void git.refresh(repo);
          else void git.discover(wst.roots.map((r) => r.path));
        },
      },
      {
        id: "git-fetch",
        title: "Git: 获取远程更新 (fetch)",
        run: () => {
          close();
          const git = useGit.getState();
          const wst = s();
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo = repoForPath(git.repos, tab?.path) ?? git.activeRepo;
          if (repo) void git.fetch(repo);
        },
      },
      {
        id: "git-pull",
        title: "Git: 拉取 (pull)",
        run: () => {
          close();
          const git = useGit.getState();
          const wst = s();
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo = repoForPath(git.repos, tab?.path) ?? git.activeRepo;
          if (repo) void git.pull(repo);
        },
      },
      {
        id: "git-push",
        title: "Git: 推送 (push)",
        run: () => {
          close();
          const git = useGit.getState();
          const wst = s();
          const tab = wst.tabs.find((t) => t.id === wst.activeTabId);
          const repo = repoForPath(git.repos, tab?.path) ?? git.activeRepo;
          if (repo) void git.push(repo);
        },
      },
      {
        id: "add-root",
        title: "打开项目…",
        run: () => {
          close();
          void s().addRootDialog();
        },
      },
      {
        id: "settings",
        title: "打开设置",
        shortcut: "Ctrl+,",
        run: () => {
          close();
          s().setSettingsOpen(true);
        },
      },
      {
        id: "settings-file",
        title: "打开设置文件 (settings.json)",
        shortcut: "Ctrl+Shift+,",
        run: () => {
          close();
          const st = s();
          if (st.settingsPath) void st.openFile(st.settingsPath);
        },
      },
      {
        id: "shortcuts",
        title: "帮助: 键盘快捷键",
        shortcut: "F1",
        run: () => {
          close();
          s().setShortcutsOpen(true);
        },
      },
      {
        id: "perf",
        title: "开发: 切换性能面板 (?perf)",
        shortcut: "F2",
        run: () => {
          close();
          const st = s();
          st.setPerfOpen(!st.perfOpen);
        },
      },
    ];
    return list;
  }, [settings, splitOpen, sidebarVisible, activeTabId]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return commands;
    return commands.filter((c) => fuzzyMatch(q, c.title) || (c.shortcut && fuzzyMatch(q, c.shortcut)));
  }, [commands, query]);

  useEffect(() => {
    setQuery("");
    setSelected(0);
    const input = inputRef.current;
    if (input) {
      input.focus();
    }
  }, []);

  useEffect(() => {
    setSelected((s) => Math.min(s, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const runCommand = (cmd: Command | undefined) => {
    if (cmd) void cmd.run();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(filtered.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runCommand(filtered[selected]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start justify-center bg-black/40 pt-[12vh]"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-label="命令面板"
        className="flex w-[560px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <span className="shrink-0 text-[11px] font-semibold tracking-wide text-muted">›_</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            aria-label="输入命令"
            placeholder="输入命令…"
            spellCheck={false}
            className="h-10 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/70"
          />
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted">没有匹配的命令</div>
          ) : (
            filtered.map((cmd, index) => (
              <button
                key={cmd.id}
                type="button"
                data-index={index}
                onMouseEnter={() => setSelected(index)}
                onClick={() => runCommand(cmd)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[13px] ${
                  index === selected ? "bg-line text-ink" : "text-muted hover:bg-panel"
                }`}
              >
                <span className="truncate">{cmd.title}</span>
                {cmd.shortcut && (
                  <span className="shrink-0 rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted">
                    {cmd.shortcut}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-1 text-[11px] text-muted">
          <span>↑↓ 选择 · Enter 执行 · Esc 关闭</span>
          <span>{filtered.length} 条命令</span>
        </div>
      </div>
    </div>
  );
}
