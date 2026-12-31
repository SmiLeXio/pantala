import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { effectiveComboFor } from "../lib/keybindings";
import { notify } from "../lib/notify";
import {
  SETTINGS_SCHEMA,
  formatSettingValue,
  getSettingValue,
  settingPatch,
} from "../lib/settingsSchema";
import { repoForPath, useGit } from "../stores/git";
import { MODULE_LABELS, type ModuleKey } from "../lib/settings";
import { useSearch } from "../stores/search";
import { useTerminals } from "../stores/terminal";
import { useWorkspace } from "../stores/workspace";

interface Command {
  id: string;
  title: string;
  shortcut?: string;
  /** Section header shown in the palette ("命令" / "设置"). */
  category?: string;
  /** Extra terms matched by the palette filter (schema keys, descriptions, keywords). */
  keywords?: string[];
  run: () => void | Promise<void>;
}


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
    const keyOf = (id: string): string | undefined => {
      const label = effectiveComboFor(id, s().settings.keybindings);
      return label && label !== "未绑定" ? label : undefined;
    };    const list: Command[] = [
      {
        id: "quick-open",
        title: "快速打开文件…",
        shortcut: keyOf("nav.quickOpen"),
        run: () => {
          close();
          s().setQuickOpenOpen(true);
        },
      },
      {
        id: "content-search",
        title: "搜索: 全局内容搜索…",
        shortcut: keyOf("nav.globalSearch"),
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
        shortcut: keyOf("editor.find"),
        run: () => {
          close();
          s().openFind(s().activePane, false);
        },
      },
      {
        id: "replace",
        title: "查找和替换",
        shortcut: keyOf("editor.replace"),
        run: () => {
          close();
          s().openFind(s().activePane, true);
        },
      },
      {
        id: "goto",
        title: "跳转到行…",
        shortcut: keyOf("editor.gotoLine"),
        run: () => {
          close();
          s().setGotoOpen(true);
        },
      },
      {
        id: "save",
        title: "保存文件",
        shortcut: keyOf("file.save"),
        run: () => {
          close();
          void s().saveActive();
        },
      },
      {
        id: "save-all",
        title: "保存所有文件",
        shortcut: keyOf("file.saveAll"),
        run: () => {
          close();
          void s().saveAll();
        },
      },
      {
        id: "close-tab",
        title: "关闭当前标签页",
        shortcut: keyOf("file.closeTab"),
        run: () => {
          close();
          const st = s();
          if (st.activeTabId) st.requestCloseTab(st.activeTabId);
        },
      },
      {
        id: "split",
        title: splitOpen ? "关闭分栏" : "拆分编辑器（左右两栏）",
        shortcut: keyOf("view.toggleSplit"),
        run: () => {
          close();
          s().toggleSplit();
        },
      },
      {
        id: "sidebar",
        title: sidebarVisible ? "隐藏侧栏" : "显示侧栏",
        shortcut: keyOf("view.toggleSidebar"),
        run: () => {
          close();
          s().toggleSidebar();
        },
      },
      {
        id: "terminal",
        title: "终端: 显示或隐藏终端面板",
        shortcut: keyOf("view.toggleTerminal"),
        run: () => {
          close();
          void s().openTerminalHere();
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
        shortcut: keyOf("settings.open"),
        run: () => {
          close();
          s().setSettingsOpen(true);
        },
      },
      {
        id: "settings-file",
        title: "打开设置文件 (settings.json)",
        shortcut: keyOf("settings.openFile"),
        run: () => {
          close();
          const st = s();
          if (st.settingsPath) void st.openFile(st.settingsPath);
        },
      },
      {
        id: "shortcuts",
        title: "帮助: 键盘快捷键",
        shortcut: keyOf("settings.shortcuts"),
        run: () => {
          close();
          s().openSettings({ category: "keybindings" });
        },
      },
      {
        id: "perf",
        title: "开发: 切换性能面板 (?perf)",
        shortcut: keyOf("dev.perfPanel"),
        run: () => {
          close();
          const st = s();
          st.setPerfOpen(!st.perfOpen);
        },
      },
    ];

    // Schema-driven settings: one `设置：…` entry per schema item, plus a
    // `切换 …` command for every boolean toggle.
    for (const def of SETTINGS_SCHEMA) {
      const commonKeywords = [def.key, def.label, def.description, ...def.keywords, "设置", "settings"];
      if (def.control === "toggle") {
        list.push({
          id: `setting-toggle:${def.key}`,
          title: `切换 ${def.label}`,
          category: "设置",
          keywords: ["切换", "开启", "关闭", "开关", ...commonKeywords],
          run: () => {
            close();
            const st = s();
            const current = getSettingValue(st.settings, def.key);
            const next = !current;
            if (def.key.startsWith("modules.")) {
              const moduleKey = def.key.split(".")[1] as ModuleKey;
              const label = MODULE_LABELS[moduleKey] ?? def.label;
              // Modules with active sessions ask for confirmation in Settings → 模块.
              if (!next && moduleKey === "terminal" && useTerminals.getState().tabs.length > 0) {
                notify.info("终端模块正在使用中", {
                  description: "关闭会结束终端会话，请在设置 → 模块中确认关闭",
                });
                st.openSettings({ category: "modules", item: def.key });
                return;
              }
              if (!next && moduleKey === "database") {
                void import("../stores/db").then(({ useDbStore }) => {
                  if (useDbStore.getState().tabs.length > 0) {
                    notify.info("数据库模块正在使用中", {
                      description: "关闭会结束数据库标签并断开连接，请在设置 → 模块中确认关闭",
                    });
                    st.openSettings({ category: "modules", item: def.key });
                  } else {
                    void st.updateSettings(settingPatch(st.settings, def.key, next));
                    notify.success(`已关闭${label}模块`);
                  }
                });
                return;
              }
              void st.updateSettings(settingPatch(st.settings, def.key, next));
              notify.success(
                next ? `已开启${label}模块，可在左侧栏进入` : `已关闭${label}模块`,
              );
              return;
            }
            void st.updateSettings(settingPatch(st.settings, def.key, next));
            notify.success(`${def.label}已${next ? "开启" : "关闭"}`);
          },
        });
      }
      list.push({
        id: `setting:${def.key}`,
        title: `设置：${def.label}（当前 ${formatSettingValue(settings, def)}）`,
        category: "设置",
        keywords: commonKeywords,
        run: () => {
          close();
          s().openSettings({ category: def.group, item: def.key });
        },
      });
    }
    const modules = settings.modules;
    return list.filter((cmd) => {
      if (cmd.id === "terminal" && !modules.terminal) return false;
      if (cmd.id.startsWith("git-") && !modules.git) return false;
      return true;
    });
  }, [settings, splitOpen, sidebarVisible, activeTabId]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return commands;
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => {
      const haystack = [c.title, c.shortcut ?? "", ...(c.keywords ?? [])].join(" ").toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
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
            filtered.map((cmd, index) => {
              const category = cmd.category ?? "命令";
              const prev = index > 0 ? (filtered[index - 1].category ?? "命令") : null;
              return (
                <Fragment key={cmd.id}>
                  {category !== prev && (
                    <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      {category}
                    </div>
                  )}
                  <button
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
                </Fragment>
              );
            })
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
