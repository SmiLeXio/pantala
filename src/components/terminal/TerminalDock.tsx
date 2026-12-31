import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import {
  Cancel01Icon,
  CommandLineIcon,
  ComputerTerminal01Icon,
  PlusSignIcon,
  Refresh01Icon,
  ServerStackIcon,
} from "@hugeicons/core-free-icons";

import { GitOutputPanel } from "../git/GitOutputPanel";
import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { activeRootOf } from "../../lib/project";
import { formatError, openExternalUrl } from "../../lib/tauri";
import { useResolvedDark } from "../../lib/theme";
import { useGit } from "../../stores/git";
import { attachTerminalSink, useTerminals, type TerminalTab } from "../../stores/terminal";
import { useWorkspace } from "../../stores/workspace";

const SshTerminalExtras = lazy(() => import("../remote/SshTerminalExtras"));

const MIN_HEIGHT = 120;

const DARK_THEME: ITheme = {
  background: "#1a1a1e",
  foreground: "#e4e4e8",
  cursor: "#f0b429",
  cursorAccent: "#1a1a1e",
  selectionBackground: "#3d3d48",
  black: "#1a1a1e",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#f0b429",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e4e4e8",
  brightBlack: "#6b6b78",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#ffd166",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#ffffff",
};

const LIGHT_THEME: ITheme = {
  background: "#ffffff",
  foreground: "#1f2328",
  cursor: "#b45309",
  cursorAccent: "#ffffff",
  selectionBackground: "#cbd5e1",
  black: "#1f2328",
  red: "#dc2626",
  green: "#15803d",
  yellow: "#b45309",
  blue: "#1d4ed8",
  magenta: "#9333ea",
  cyan: "#0e7490",
  white: "#f4f4f6",
  brightBlack: "#6b7280",
  brightRed: "#ef4444",
  brightGreen: "#16a34a",
  brightYellow: "#d97706",
  brightBlue: "#2563eb",
  brightMagenta: "#a855f7",
  brightCyan: "#0891b2",
  brightWhite: "#111827",
};

function TerminalSession({
  tab,
  ptyId,
  active,
}: {
  tab: TerminalTab;
  ptyId: number;
  active: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const theme = useWorkspace((s) => s.settings.theme);
  const terminalFontSize = useWorkspace((s) => s.settings.terminalFontSize);
  const dark = useResolvedDark(theme);
  const darkRef = useRef(dark);
  darkRef.current = dark;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const openLink = (url: string) => {
      void openExternalUrl(url).catch((err) => {
        notify.error("无法打开链接", {
          description: formatError(err),
          key: "terminal-link",
        });
      });
    };
    const linkModifier = (event: MouseEvent) => event.ctrlKey || event.metaKey;
    const activateLink = (event: MouseEvent, url: string) => {
      if (!linkModifier(event)) return;
      event.preventDefault();
      openLink(url);
    };
    const openHyperlink = (event: MouseEvent, url: string) => {
      if (!linkModifier(event)) return;
      event.preventDefault();
      openLink(url);
    };

    const term = new Terminal({
      fontSize: terminalFontSize,
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, "Courier New", monospace',
      cursorBlink: true,
      cursorStyle: "bar",
      lineHeight: 1.15,
      scrollback: 5000,
      theme: darkRef.current ? DARK_THEME : LIGHT_THEME,
      linkHandler: {
        activate: activateLink,
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const webLinks = new WebLinksAddon(openHyperlink);
    term.loadAddon(webLinks);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;

    const fitNow = () => {
      if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
      try {
        fit.fit();
      } catch {
        // Container not measurable yet.
      }
    };
    fitNow();
    if (term.cols > 0 && term.rows > 0) {
      useTerminals.getState().setSize(ptyId, term.cols, term.rows);
    }

    const dataDisp = term.onData((data) => useTerminals.getState().writeInput(ptyId, data));
    const resizeDisp = term.onResize(({ cols, rows }) =>
      useTerminals.getState().setSize(ptyId, cols, rows),
    );
    const detach = attachTerminalSink(ptyId, {
      write: (data) => term.write(data),
      exit: (info) => {
        const label =
          info?.message ||
          (info?.code !== undefined ? `进程已退出（退出码 ${info.code}）` : "进程已退出");
        term.write(`\r\n\x1b[90m[${label}]\x1b[0m\r\n`);
      },
    });

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown" || !event.ctrlKey || !event.shiftKey) return true;
      const key = event.key.toLowerCase();
      if (key === "c") {
        const selection = term.getSelection();
        if (selection) {
          void navigator.clipboard.writeText(selection).catch(() => {});
          return false;
        }
        return true;
      }
      if (key === "v") {
        void navigator.clipboard
          .readText()
          .then((text) => {
            if (text) useTerminals.getState().writeInput(ptyId, text);
          })
          .catch(() => {});
        return false;
      }
      return true;
    });

    let raf = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fitNow);
    });
    observer.observe(host);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      detach();
      dataDisp.dispose();
      resizeDisp.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [ptyId]);

  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      const host = hostRef.current;
      if (host && host.clientWidth > 0 && host.clientHeight > 0) {
        try {
          fitRef.current?.fit();
        } catch {
          // ignore
        }
      }
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active, ptyId, tab.id]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = dark ? DARK_THEME : LIGHT_THEME;
    }
  }, [dark]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = terminalFontSize;
    try {
      fitRef.current?.fit();
    } catch {
      // Container not measurable yet.
    }
  }, [terminalFontSize]);

  return (
    <div className="terminal-host h-full w-full bg-bg px-2 pt-1.5 pb-1">
      <div ref={hostRef} className="h-full w-full" />
    </div>
  );
}

/** Bottom terminal dock: tabs, resize handle and persistent xterm sessions. */
export function TerminalDock() {
  const tabs = useTerminals((s) => s.tabs);
  const visible = useTerminals((s) => s.visible);
  const activeId = useTerminals((s) => s.activeId);
  const height = useTerminals((s) => s.height);
  const setActive = useTerminals((s) => s.setActive);
  const setVisible = useTerminals((s) => s.setVisible);
  const setHeight = useTerminals((s) => s.setHeight);
  const closeTab = useTerminals((s) => s.closeTab);
  const restartTab = useTerminals((s) => s.restartTab);
  const outputOpen = useGit((s) => s.outputOpen);
  const outputActive = useGit((s) => s.outputActive);
  const setOutputActive = useGit((s) => s.setOutputActive);
  const closeOutput = useGit((s) => s.closeOutput);

  const roots = useWorkspace((s) => s.roots);
  const activeRootPath = useWorkspace((s) => s.activeRootPath);
  const activeRoot = activeRootOf(roots, activeRootPath);
  const projectCwd = activeRoot?.path ?? roots[0]?.path ?? null;

  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const maxHeight = Math.max(MIN_HEIGHT, viewportHeight - 200);
  const shownHeight = Math.min(dragHeight ?? height, maxHeight);

  const finishDrag = (commit: boolean) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.classList.remove("row-resizing");
    if (commit) {
      const current = useTerminals.getState().height;
      setHeight(Math.min(current, maxHeight));
    }
    setDragHeight(null);
  };

  const onSeparatorDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragRef.current = { startY: event.clientY, startHeight: shownHeight };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // best effort
    }
    document.body.classList.add("row-resizing");
  };

  const onSeparatorMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = Math.max(
      MIN_HEIGHT,
      Math.min(maxHeight, drag.startHeight + (drag.startY - event.clientY)),
    );
    setDragHeight(next);
    useTerminals.setState({ height: Math.round(next) });
  };

  const onSeparatorUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = Math.max(
      MIN_HEIGHT,
      Math.min(maxHeight, drag.startHeight + (drag.startY - event.clientY)),
    );
    useTerminals.setState({ height: Math.round(next) });
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    finishDrag(true);
  };

  if (tabs.length === 0 && !outputOpen) return null;
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null;
  const showOutput = outputOpen && outputActive;

  return (
    <>
      {visible && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整终端高度"
          aria-valuemin={MIN_HEIGHT}
          aria-valuemax={maxHeight}
          aria-valuenow={shownHeight}
          title="拖动调整终端高度，双击重置"
          data-testid="terminal-resizer"
          onPointerDown={onSeparatorDown}
          onPointerMove={onSeparatorMove}
          onPointerUp={onSeparatorUp}
          onPointerCancel={() => finishDrag(false)}
          onLostPointerCapture={() => finishDrag(true)}
          onDoubleClick={() => setHeight(260)}
          className="relative h-1.5 shrink-0 cursor-row-resize touch-none bg-transparent outline-none hover:bg-accent/20"
        />
      )}
      <section
        data-testid="terminal-panel"
        data-terminal-panel
        aria-label="终端面板"
        hidden={!visible}
        className={`${visible ? "flex" : "hidden"} min-h-0 shrink-0 flex-col border-t border-line bg-bg`}
        style={{ height: visible ? shownHeight : undefined }}
      >
        <div className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-line bg-panel pr-1 pl-1.5">
          <div
            role="tablist"
            aria-label="终端标签页"
            className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((tab) => {
              const selected = tab.id === activeTab?.id && !showOutput;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={selected}
                  aria-label={`终端 ${tab.title}`}
                  title={tab.cwd}
                  data-testid="terminal-tab"
                  tabIndex={0}
                  onClick={() => {
                    setActive(tab.id);
                    setOutputActive(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setActive(tab.id);
                    }
                  }}
                  className={`group flex h-6 max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-colors outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent)] ${
                    selected
                      ? "bg-panel-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                      : "text-muted hover:bg-panel-2/60 hover:text-ink"
                  }`}
                >
                  <UiIcon
                    icon={tab.kind === "ssh" ? ServerStackIcon : ComputerTerminal01Icon}
                    size={12}
                    strokeWidth={1.7}
                    className="shrink-0"
                  />
                  <span className="truncate">{tab.title}</span>
                  {tab.kind === "ssh" && !tab.exited && (
                    <span
                      title={`SSH ${tab.cwd}`}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        tab.sshState === "connected" ? "bg-emerald-400" : "bg-amber-400"
                      }`}
                    />
                  )}
                  {tab.exited && (
                    <span className="shrink-0 rounded bg-red-500/10 px-1 text-[9px] leading-4 text-red-400">
                      {tab.kind === "ssh" ? "已断开" : "已退出"}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`关闭终端 ${tab.title}`}
                    title="关闭终端"
                    onClick={(event) => {
                      event.stopPropagation();
                      void closeTab(tab.id);
                      // Keep the dock visible for the Git output tab when the last shell closes.
                      if (tabs.length === 1 && outputOpen) setVisible(true);
                    }}
                    className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-line hover:text-ink"
                  >
                    <UiIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
                  </button>
                </div>
              );
            })}
            {outputOpen && (
              <div
                role="tab"
                aria-selected={showOutput}
                aria-label="Git 输出"
                title="Git 命令与原始输出"
                data-testid="git-output-tab"
                tabIndex={0}
                onClick={() => setOutputActive(true)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setOutputActive(true);
                  }
                }}
                className={`group flex h-6 max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-colors outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent)] ${
                  showOutput
                    ? "bg-panel-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:bg-panel-2/60 hover:text-ink"
                }`}
              >
                <UiIcon icon={CommandLineIcon} size={12} strokeWidth={1.7} className="shrink-0" />
                <span className="truncate">Git 输出</span>
                <button
                  type="button"
                  data-testid="git-output-tab-close"
                  aria-label="关闭 Git 输出"
                  title="关闭 Git 输出"
                  onClick={(event) => {
                    event.stopPropagation();
                    closeOutput();
                  }}
                  className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-line hover:text-ink"
                >
                  <UiIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
                </button>
              </div>
            )}
            <button
              type="button"
              aria-label="新建终端"
              title={projectCwd ? `在当前项目新建终端` : "新建终端"}
              disabled={!projectCwd}
              onClick={() => {
                if (projectCwd) void useTerminals.getState().newTab(projectCwd);
              }}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-40"
            >
              <UiIcon icon={PlusSignIcon} size={14} strokeWidth={1.7} />
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {activeTab && !showOutput && (
              <button
                type="button"
                aria-label={activeTab.kind === "ssh" ? "重新连接 SSH" : "重新启动终端"}
                title={activeTab.kind === "ssh" ? "重新连接 SSH" : "重新启动终端"}
                onClick={() => void restartTab(activeTab.id)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
              >
                <UiIcon icon={Refresh01Icon} size={13} strokeWidth={1.7} />
              </button>
            )}
            <button
              type="button"
              aria-label="隐藏底部面板"
              title="隐藏底部面板 (Ctrl+`)"
              onClick={() => setVisible(false)}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
            >
              <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.7} />
            </button>
          </div>
        </div>

        {activeTab?.kind === "ssh" && activeTab.ptyId !== null && !showOutput && (
          <Suspense fallback={null}>
            <SshTerminalExtras tab={activeTab} active={visible} />
          </Suspense>
        )}
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {outputOpen && (
            <div
              className={`absolute inset-0 ${showOutput ? "block" : "hidden"}`}
              data-testid="git-output-pane"
            >
              <GitOutputPanel />
            </div>
          )}
          {tabs.map((tab) => {
            const selected = tab.id === activeTab?.id && !showOutput;
            return (
              <div
                key={tab.id}
                className={`absolute inset-0 ${selected ? "block" : "hidden"}`}
                data-testid="terminal-pane"
              >
                {tab.ptyId !== null ? (
                  <TerminalSession
                    key={`${tab.id}-${tab.ptyId}`}
                    tab={tab}
                    ptyId={tab.ptyId}
                    active={visible && selected}
                  />
                ) : tab.kind === "ssh" && tab.sshState === "connecting" ? (
                  <div className="flex h-full items-center justify-center text-[12px] text-muted">
                    正在连接 SSH…
                  </div>
                ) : tab.kind === "ssh" && (tab.sshState === "closed" || tab.sshState === "error" || tab.error) ? (
                  <div
                    data-testid="ssh-reconnect-failed"
                    className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
                  >
                    <p className="text-[12px] text-muted">
                      {tab.sshState === "error" || tab.error ? "SSH 连接失败" : "SSH 连接已断开"}
                    </p>
                    {(tab.sshMessage || tab.error) && (
                      <p className="max-w-[320px] break-words text-[11px] leading-relaxed text-muted/80">
                        {tab.sshMessage || tab.error}
                      </p>
                    )}
                    <button
                      type="button"
                      data-testid="ssh-reconnect-btn"
                      onClick={() => void restartTab(tab.id)}
                      className="rounded border border-line px-2.5 py-1 text-[11px] text-ink hover:bg-panel-2"
                    >
                      重新连接
                    </button>
                  </div>
                ) : tab.error ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                    <p className="text-[12px] text-muted">终端启动失败</p>
                    <button
                      type="button"
                      onClick={() => void restartTab(tab.id)}
                      className="rounded border border-line px-2.5 py-1 text-[11px] text-ink hover:bg-panel-2"
                    >
                      重试
                    </button>
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center text-[12px] text-muted">
                    正在启动终端…
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
