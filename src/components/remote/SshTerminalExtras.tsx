import { useEffect, useMemo } from "react";
import { CommandLineIcon, Refresh01Icon, Unlink01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { scriptsForHost, useRemote } from "../../stores/remote";
import { useTerminals, type TerminalTab } from "../../stores/terminal";

interface Props {
  tab: TerminalTab;
  active: boolean;
}

/** Status strip and quick-script chips rendered above the xterm viewport for SSH tabs. */
export default function SshTerminalExtras({ tab, active }: Props) {
  const scripts = useRemote((state) => state.scripts);
  const scriptsLoaded = useRemote((state) => state.scriptsLoaded);
  const hosts = useRemote((state) => state.hosts);
  const session = useRemote((state) => (tab.ptyId !== null ? state.sshSessions[tab.ptyId] : undefined));

  useEffect(() => {
    if (!scriptsLoaded) void useRemote.getState().loadScripts();
  }, [scriptsLoaded]);

  const host = useMemo(() => hosts.find((item) => item.id === tab.hostId), [hosts, tab.hostId]);
  const quickScripts = useMemo(
    () => (tab.hostId ? scriptsForHost(scripts, tab.hostId, host?.group ?? null) : []),
    [scripts, tab.hostId, host?.group],
  );

  const state = tab.sshState ?? session?.state ?? "connected";
  const connected = state === "connected" && !tab.exited && tab.ptyId !== null;
  const message = tab.sshMessage ?? session?.message ?? "";
  const exitCode = tab.exitCode ?? session?.exitCode ?? null;
  const label =
    state === "connected"
      ? tab.exited
        ? "已断开"
        : "已连接"
      : state === "connecting"
        ? "连接中"
        : state === "error"
          ? "连接出错"
          : "已断开";
  const dotClass =
    state === "connected" && !tab.exited
      ? "bg-emerald-400"
      : state === "connecting"
        ? "bg-amber-400"
        : "bg-red-400/80";

  const reconnect = () => void useTerminals.getState().restartTab(tab.id);
  const disconnect = () => {
    if (tab.ptyId !== null) void useRemote.getState().disconnectSession(tab.ptyId);
  };

  return (
    <div
      data-testid="ssh-extras"
      data-active={active ? "true" : "false"}
      className="flex h-7 shrink-0 items-center gap-2 overflow-hidden border-b border-line bg-panel-2/50 px-2.5 text-[11px]"
    >
      <span data-testid="ssh-status" className="flex shrink-0 items-center gap-1.5 text-muted" title={message || undefined}>
        <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
        <span className="text-ink">{label}</span>
      </span>
      <span className="min-w-0 truncate text-muted" title={tab.cwd}>
        {tab.username && tab.address ? `${tab.username}@${tab.address}` : tab.address ?? tab.title}
      </span>
      {exitCode !== null && state !== "connecting" && (
        <span className="shrink-0 rounded bg-panel px-1 font-mono text-[10px] text-muted">exit {exitCode}</span>
      )}
      {!connected && message && (
        <span className="min-w-0 truncate text-[10.5px] text-amber-400/90" title={message}>
          {message}
        </span>
      )}

      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {!connected && (
          <button
            type="button"
            data-testid="ssh-reconnect"
            onClick={reconnect}
            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-muted hover:bg-panel hover:text-ink"
            title="重新连接 SSH"
          >
            <UiIcon icon={Refresh01Icon} size={12} />
            重新连接
          </button>
        )}
        {connected && (
          <button
            type="button"
            data-testid="ssh-disconnect"
            onClick={disconnect}
            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-muted hover:bg-panel hover:text-ink"
            title="断开 SSH 会话"
          >
            <UiIcon icon={Unlink01Icon} size={12} />
            断开
          </button>
        )}
      </span>

      {connected && quickScripts.length > 0 && (
        <>
          <span className="h-3.5 w-px shrink-0 bg-line" />
          <span className="flex shrink-0 items-center gap-1 text-muted" title="快捷脚本">
            <UiIcon icon={CommandLineIcon} size={12} />
          </span>
          <div data-testid="ssh-quick-scripts" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {quickScripts.map((script) => (
              <button
                key={script.id}
                type="button"
                data-testid={`ssh-quick-script-${script.id}`}
                title={script.description || script.command}
                onClick={() => {
                  if (tab.ptyId !== null) void useRemote.getState().quickRunScript(script.id, tab.ptyId);
                }}
                className="h-5 shrink-0 rounded border border-line bg-panel px-1.5 text-[10.5px] text-muted hover:border-accent/50 hover:text-ink"
              >
                {script.name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
