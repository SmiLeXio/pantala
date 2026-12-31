import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CommandLineIcon,
  Copy01Icon,
  Delete02Icon,
  Download04Icon,
  Edit02Icon,
  HistoryIcon,
  PlayIcon,
  PlusSignIcon,
  Search01Icon,
  ServerStackIcon,
  Upload04Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import { notify } from "../lib/notify";
import { copyText, formatError } from "../lib/tauri";
import type { RemoteHost, RemoteScript } from "../lib/remote";
import {
  useRemote,
  type RemotePanelTab,
} from "../stores/remote";
import { useTerminals } from "../stores/terminal";
import { HostEditorModal } from "./remote/HostEditorModal";
import { ScriptEditorModal } from "./remote/ScriptEditorModal";
import { SftpPanel } from "./remote/SftpPanel";

interface ConfirmState {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

const TABS: { id: RemotePanelTab; label: string }[] = [
  { id: "hosts", label: "主机" },
  { id: "scripts", label: "脚本" },
  { id: "files", label: "文件" },
];

function formatHistoryTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
}

export default function RemotePanel() {
  const panelTab = useRemote((state) => state.panelTab);
  const hosts = useRemote((state) => state.hosts);
  const hostsLoaded = useRemote((state) => state.hostsLoaded);
  const scripts = useRemote((state) => state.scripts);
  const scriptsLoaded = useRemote((state) => state.scriptsLoaded);
  const history = useRemote((state) => state.history);
  const connectingHosts = useRemote((state) => state.connectingHosts);
  const tabs = useTerminals((state) => state.tabs);

  const [hostModal, setHostModal] = useState<{ host: RemoteHost | null } | null>(null);
  const [scriptModal, setScriptModal] = useState<{ script: RemoteScript | null } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [hostSearch, setHostSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; hostId: string } | null>(null);
  const [scriptView, setScriptView] = useState<"library" | "history">("library");
  const [scriptSearch, setScriptSearch] = useState("");
  const [historySearch, setHistorySearch] = useState("");

  useEffect(() => {
    const state = useRemote.getState();
    if (!state.hostsLoaded) void state.loadHosts();
    if (!state.scriptsLoaded) void state.loadScripts();
  }, []);

  useEffect(() => {
    if (panelTab === "scripts" && scriptView === "history") {
      void useRemote.getState().loadHistory().catch(() => {});
    }
  }, [panelTab, scriptView]);

  // Close the host context menu on outside click / escape / scroll.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const connectedHostIds = useMemo(() => {
    const set = new Set<string>();
    for (const tab of tabs) {
      if (tab.kind !== "ssh" || !tab.hostId) continue;
      if (tab.sshState === "connected" && !tab.exited && tab.ptyId !== null) set.add(tab.hostId);
    }
    return set;
  }, [tabs]);

  const activeHostIds = useMemo(() => {
    const set = new Set<string>();
    for (const tab of tabs) {
      if (tab.kind !== "ssh" || !tab.hostId) continue;
      if (tab.sshState === "connecting") set.add(tab.hostId);
    }
    return set;
  }, [tabs]);

  const filteredHosts = useMemo(() => {
    const query = hostSearch.trim().toLowerCase();
    if (!query) return hosts;
    return hosts.filter((host) =>
      `${host.name} ${host.username} ${host.address} ${host.port} ${host.group ?? ""} ${host.note ?? ""}`
        .toLowerCase()
        .includes(query),
    );
  }, [hosts, hostSearch]);

  const hasAnyGroup = useMemo(() => hosts.some((host) => (host.group ?? "").trim().length > 0), [hosts]);

  const hostGroups = useMemo(() => {
    if (!hasAnyGroup) return [] as { key: string; label: string; hosts: RemoteHost[] }[];
    const map = new Map<string, RemoteHost[]>();
    for (const host of filteredHosts) {
      const key = (host.group ?? "").trim();
      const list = map.get(key);
      if (list) list.push(host);
      else map.set(key, [host]);
    }
    return Array.from(map.entries())
      .map(([key, list]) => ({ key, label: key || "未分组", hosts: list }))
      .sort((a, b) => {
        if (a.key === "" && b.key !== "") return 1;
        if (a.key !== "" && b.key === "") return -1;
        return a.label.localeCompare(b.label);
      });
  }, [filteredHosts, hasAnyGroup]);

  const filteredScripts = useMemo(() => {
    const query = scriptSearch.trim().toLowerCase();
    if (!query) return scripts;
    return scripts.filter((script) =>
      `${script.name} ${script.description} ${script.command}`.toLowerCase().includes(query),
    );
  }, [scripts, scriptSearch]);

  const filteredHistory = useMemo(() => {
    const query = historySearch.trim().toLowerCase();
    if (!query) return history;
    return history.filter((entry) =>
      `${entry.scriptName} ${entry.hostName} ${entry.command} ${entry.result} ${entry.detail ?? ""}`
        .toLowerCase()
        .includes(query),
    );
  }, [history, historySearch]);

  const connect = (host: RemoteHost) => {
    setMenu(null);
    void useRemote.getState().connectHost(host.id).catch(() => {});
  };

  const copyAddress = async (host: RemoteHost) => {
    try {
      const address = `${host.username}@${host.address}:${host.port}`;
      await copyText(address);
      notify.success("地址已复制", { description: address, key: "remote-copy-address" });
    } catch (err) {
      notify.error("复制失败", { description: formatError(err) });
    }
  };

  const askDeleteHost = (host: RemoteHost) => {
    setMenu(null);
    setConfirm({
      title: "删除主机",
      message: (
        <>
          确定删除主机「<span className="text-ink">{host.name}</span>」吗？该主机的已保存凭据和 SSH 会话也会一并清除。
        </>
      ),
      confirmLabel: "删除",
      danger: true,
      onConfirm: async () => {
        await useRemote.getState().deleteHost(host.id);
      },
    });
  };

  const askDeleteScript = (script: RemoteScript) => {
    setConfirm({
      title: "删除脚本",
      message: (
        <>
          确定删除脚本「<span className="text-ink">{script.name}</span>」吗？此操作不可撤销。
        </>
      ),
      confirmLabel: "删除",
      danger: true,
      onConfirm: async () => {
        await useRemote.getState().deleteScript(script.id);
        notify.success("脚本已删除", { description: script.name, key: `script-delete-${script.id}` });
      },
    });
  };

  const pickImport = async () => {
    try {
      const result = await open({
        title: "导入脚本库",
        multiple: false,
        directory: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (typeof result !== "string") return;
      await useRemote.getState().importScriptsFromFile(result);
    } catch (err) {
      notify.error("导入脚本失败", { description: formatError(err), key: "scripts-import" });
    }
  };

  const pickExport = async () => {
    try {
      const result = await save({
        title: "导出脚本库",
        defaultPath: "pantala-scripts.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (typeof result !== "string") return;
      await useRemote.getState().exportScriptsToFile(result, null);
    } catch (err) {
      notify.error("导出脚本失败", { description: formatError(err), key: "scripts-export" });
    }
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderHostRow = (host: RemoteHost) => {
    const connected = connectedHostIds.has(host.id);
    const busy = !!connectingHosts[host.id] || activeHostIds.has(host.id);
    const selected = selectedHostId === host.id;
    return (
      <div
        key={host.id}
        role="button"
        tabIndex={0}
        data-testid={`remote-host-row-${host.id}`}
        data-connected={connected ? "true" : "false"}
        title={`${host.name}\n${host.username}@${host.address}:${host.port}${host.group ? ` · ${host.group}` : ""}${
          host.note ? `\n${host.note}` : ""
        }\n双击或回车连接`}
        onClick={() => setSelectedHostId(host.id)}
        onDoubleClick={() => connect(host)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setSelectedHostId(host.id);
          const width = 176;
          const height = 168;
          setMenu({
            x: Math.min(event.clientX, window.innerWidth - width - 8),
            y: Math.min(event.clientY, window.innerHeight - height - 8),
            hostId: host.id,
          });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            connect(host);
          } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.left + 24, y: rect.bottom - 8, hostId: host.id });
          }
        }}
        className={`group flex cursor-default items-center gap-2 rounded-md border px-2 py-1.5 outline-none transition-colors focus-visible:border-accent/60 ${
          selected ? "border-accent/40 bg-panel-2" : "border-transparent hover:bg-panel-2/70"
        }`}
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-panel"
          style={{ backgroundColor: host.color ?? "#6b7280" }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12px] font-medium text-ink">{host.name}</span>
            {busy ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-amber-400" title="正在连接">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                连接中
              </span>
            ) : connected ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-emerald-400" title="已连接">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                已连接
              </span>
            ) : null}
          </div>
          <div className="truncate text-[10.5px] text-muted">
            {host.username}@{host.address}:{host.port}
          </div>
        </div>
        <button
          type="button"
          data-testid={`remote-host-connect-${host.id}`}
          aria-label={`连接 ${host.name}`}
          title="连接"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            connect(host);
          }}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-accent disabled:opacity-40 ${
            selected || busy ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          }`}
        >
          {busy ? (
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
          ) : (
            <UiIcon icon={PlayIcon} size={13} strokeWidth={1.8} />
          )}
        </button>
      </div>
    );
  };

  const menuHost = menu ? hosts.find((host) => host.id === menu.hostId) : undefined;

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="remote-panel">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <UiIcon icon={ServerStackIcon} size={15} strokeWidth={1.7} className="shrink-0 text-muted" />
        <span className="text-[12px] font-medium text-ink">SSH 远程</span>
      </div>

      {/* Top tabs */}
      <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-line px-2" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-testid={`remote-tab-${tab.id}`}
            aria-selected={panelTab === tab.id}
            onClick={() => useRemote.getState().setPanelTab(tab.id)}
            className={`h-7 rounded-md px-2 text-[11.5px] transition-colors ${
              panelTab === tab.id ? "bg-panel-2 font-medium text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Hosts tab */}
      {panelTab === "hosts" && (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="remote-hosts-pane">
          <div className="flex shrink-0 items-center gap-1.5 px-2 py-2">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">
                <UiIcon icon={Search01Icon} size={12} />
              </span>
              <input
                data-testid="remote-hosts-search"
                value={hostSearch}
                onChange={(event) => setHostSearch(event.target.value)}
                placeholder="搜索名称、地址、分组"
                className="h-7 w-full rounded-md border border-line bg-panel-2 pl-7 pr-6 text-[11.5px] text-ink outline-none placeholder:text-muted/55 focus:border-accent/70"
              />
              {hostSearch && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setHostSearch("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              data-testid="remote-host-new"
              title="新建主机"
              aria-label="新建主机"
              onClick={() => setHostModal({ host: null })}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-[#1a1405] hover:bg-accent-2"
            >
              <UiIcon icon={PlusSignIcon} size={14} strokeWidth={1.9} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
            {!hostsLoaded ? (
              <p className="px-2 py-6 text-center text-[11.5px] text-muted">正在加载主机…</p>
            ) : hosts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
                  <UiIcon icon={ServerStackIcon} size={18} strokeWidth={1.5} />
                </span>
                <p className="text-[12px] font-medium text-ink">还没有远程主机</p>
                <p className="text-[11px] leading-relaxed text-muted">
                  添加一台 SSH 主机来打开远程终端、浏览 SFTP 文件并运行快捷脚本。
                </p>
                <button
                  type="button"
                  data-testid="remote-host-empty-new"
                  onClick={() => setHostModal({ host: null })}
                  className="mt-1 inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-[11.5px] font-medium text-[#1a1405] hover:bg-accent-2"
                >
                  <UiIcon icon={PlusSignIcon} size={12} strokeWidth={1.9} />
                  新建主机
                </button>
              </div>
            ) : filteredHosts.length === 0 ? (
              <p className="px-2 py-6 text-center text-[11.5px] text-muted">没有匹配的主机</p>
            ) : !hasAnyGroup ? (
              <div className="space-y-0.5">{filteredHosts.map(renderHostRow)}</div>
            ) : (
              <div className="space-y-1">
                {hostGroups.map((group) => {
                  const collapsed = collapsedGroups.has(group.key);
                  return (
                    <div key={group.key || "__ungrouped"}>
                      <button
                        type="button"
                        data-testid={`remote-host-group-${group.key || "ungrouped"}`}
                        onClick={() => toggleGroup(group.key)}
                        className="flex h-6 w-full items-center gap-1 rounded px-1 text-[10.5px] font-medium text-muted hover:text-ink"
                      >
                        <UiIcon icon={collapsed ? ChevronRightIcon : ChevronDownIcon} size={12} />
                        <span className="truncate">{group.label}</span>
                        <span className="ml-auto tabular-nums opacity-70">{group.hosts.length}</span>
                      </button>
                      {!collapsed && (
                        <div className="ml-1 space-y-0.5 border-l border-line pl-1">
                          {group.hosts.map(renderHostRow)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Scripts tab */}
      {panelTab === "scripts" && (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="remote-scripts-pane">
          <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
            <button
              type="button"
              data-testid="remote-scripts-sub-library"
              onClick={() => setScriptView("library")}
              className={`h-6 rounded px-2 text-[11px] ${
                scriptView === "library" ? "bg-panel-2 font-medium text-ink" : "text-muted hover:text-ink"
              }`}
            >
              脚本库
            </button>
            <button
              type="button"
              data-testid="remote-scripts-sub-history"
              onClick={() => setScriptView("history")}
              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] ${
                scriptView === "history" ? "bg-panel-2 font-medium text-ink" : "text-muted hover:text-ink"
              }`}
            >
              <UiIcon icon={HistoryIcon} size={12} />
              历史
              {history.length > 0 && <span className="tabular-nums opacity-70">{history.length}</span>}
            </button>
          </div>

          {scriptView === "library" ? (
            <>
              <div className="flex shrink-0 items-center gap-1 px-2 py-2">
                <div className="relative min-w-0 flex-1">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">
                    <UiIcon icon={Search01Icon} size={12} />
                  </span>
                  <input
                    data-testid="remote-scripts-search"
                    value={scriptSearch}
                    onChange={(event) => setScriptSearch(event.target.value)}
                    placeholder="搜索脚本"
                    className="h-7 w-full rounded-md border border-line bg-panel-2 pl-7 pr-2 text-[11.5px] text-ink outline-none placeholder:text-muted/55 focus:border-accent/70"
                  />
                </div>
                <button
                  type="button"
                  data-testid="remote-script-import"
                  title="导入脚本库 JSON"
                  aria-label="导入脚本"
                  onClick={() => void pickImport()}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel-2 text-muted hover:text-ink"
                >
                  <UiIcon icon={Upload04Icon} size={13} />
                </button>
                <button
                  type="button"
                  data-testid="remote-script-export"
                  title="导出脚本库 JSON（不含凭据）"
                  aria-label="导出脚本"
                  disabled={scripts.length === 0}
                  onClick={() => void pickExport()}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel-2 text-muted hover:text-ink disabled:opacity-40"
                >
                  <UiIcon icon={Download04Icon} size={13} />
                </button>
                <button
                  type="button"
                  data-testid="remote-script-new"
                  title="新建脚本"
                  aria-label="新建脚本"
                  onClick={() => setScriptModal({ script: null })}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-[#1a1405] hover:bg-accent-2"
                >
                  <UiIcon icon={PlusSignIcon} size={14} strokeWidth={1.9} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
                {!scriptsLoaded ? (
                  <p className="px-2 py-6 text-center text-[11.5px] text-muted">正在加载脚本…</p>
                ) : scripts.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
                      <UiIcon icon={CommandLineIcon} size={18} strokeWidth={1.5} />
                    </span>
                    <p className="text-[12px] font-medium text-ink">还没有脚本</p>
                    <p className="text-[11px] leading-relaxed text-muted">
                      创建可复用的命令模板，支持 {"{{参数}}"} 与 {"{{参数:默认值}}"}，在 SSH 终端快捷条一键执行。
                    </p>
                    <button
                      type="button"
                      data-testid="remote-script-empty-new"
                      onClick={() => setScriptModal({ script: null })}
                      className="mt-1 inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-[11.5px] font-medium text-[#1a1405] hover:bg-accent-2"
                    >
                      <UiIcon icon={PlusSignIcon} size={12} strokeWidth={1.9} />
                      新建脚本
                    </button>
                  </div>
                ) : filteredScripts.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[11.5px] text-muted">没有匹配的脚本</p>
                ) : (
                  <div className="space-y-1">
                    {filteredScripts.map((script) => {
                      const targetHostCount = script.targetHostIds.length;
                      const targetLabel = script.targetAll
                        ? "所有主机"
                        : script.targetHostIds.length === 0 && script.targetGroups.length === 0
                          ? "所有主机"
                          : [
                              script.targetGroups.length > 0 ? `${script.targetGroups.length} 个分组` : "",
                              targetHostCount > 0 ? `${targetHostCount} 台主机` : "",
                            ]
                              .filter(Boolean)
                              .join("、") || "所有主机";
                      return (
                        <div
                          key={script.id}
                          data-testid={`remote-script-row-${script.id}`}
                          className="group rounded-md border border-transparent px-2 py-1.5 hover:border-line hover:bg-panel-2/70"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink" title={script.name}>
                              {script.name}
                            </span>
                            <span className="shrink-0 rounded bg-panel-2 px-1 text-[9.5px] text-muted" title="适用目标">
                              {targetLabel}
                            </span>
                          </div>
                          {script.description && (
                            <p className="mt-0.5 truncate text-[10.5px] text-muted" title={script.description}>
                              {script.description}
                            </p>
                          )}
                          <pre
                            className="mt-1 line-clamp-2 max-h-8 overflow-hidden whitespace-pre-wrap break-all font-mono text-[10px] leading-4 text-muted/90"
                            title={script.command}
                          >
                            {script.command}
                          </pre>
                          <div className="mt-1.5 flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`remote-script-run-${script.id}`}
                              onClick={() =>
                                useRemote.getState().openScriptRun(script.id, { allowTargetChoice: true })
                              }
                              className="inline-flex h-6 items-center gap-1 rounded border border-line bg-panel px-1.5 text-[10.5px] text-ink hover:border-accent/50"
                            >
                              <UiIcon icon={PlayIcon} size={11} strokeWidth={1.9} />
                              运行
                            </button>
                            <button
                              type="button"
                              data-testid={`remote-script-edit-${script.id}`}
                              onClick={() => setScriptModal({ script })}
                              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-panel hover:text-ink"
                            >
                              <UiIcon icon={Edit02Icon} size={11} />
                              编辑
                            </button>
                            <button
                              type="button"
                              data-testid={`remote-script-delete-${script.id}`}
                              onClick={() => askDeleteScript(script)}
                              className="ml-auto inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-panel hover:text-red-400"
                            >
                              <UiIcon icon={Delete02Icon} size={11} />
                              删除
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-1.5 px-2 py-2">
                <div className="relative min-w-0 flex-1">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">
                    <UiIcon icon={Search01Icon} size={12} />
                  </span>
                  <input
                    data-testid="remote-history-search"
                    value={historySearch}
                    onChange={(event) => setHistorySearch(event.target.value)}
                    placeholder="搜索历史"
                    className="h-7 w-full rounded-md border border-line bg-panel-2 pl-7 pr-2 text-[11.5px] text-ink outline-none placeholder:text-muted/55 focus:border-accent/70"
                  />
                </div>
                <button
                  type="button"
                  data-testid="remote-history-clear"
                  disabled={history.length === 0}
                  onClick={() =>
                    setConfirm({
                      title: "清空执行历史",
                      message: "确定清空全部脚本执行历史吗？此操作不可撤销。",
                      confirmLabel: "清空",
                      danger: true,
                      onConfirm: async () => {
                        await useRemote.getState().clearHistory();
                      },
                    })
                  }
                  className="h-7 shrink-0 rounded-md border border-line bg-panel-2 px-2 text-[11px] text-muted hover:text-red-400 disabled:opacity-40"
                >
                  清空
                </button>
              </div>
              <div data-testid="remote-history-list" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
                {history.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[11.5px] text-muted">
                    暂无执行历史（最多保留最近 200 条）
                  </p>
                ) : filteredHistory.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[11.5px] text-muted">没有匹配的历史</p>
                ) : (
                  <div className="space-y-1">
                    {filteredHistory.map((entry) => (
                      <div
                        key={entry.id}
                        data-testid={`remote-history-item-${entry.id}`}
                        className="rounded-md border border-line/60 bg-panel-2/40 px-2 py-1.5"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 truncate text-[11.5px] font-medium text-ink">{entry.scriptName}</span>
                          <span
                            className={`ml-auto shrink-0 text-[10px] ${
                              entry.result === "sent"
                                ? "text-emerald-400"
                                : entry.result === "copied"
                                  ? "text-sky-400"
                                  : "text-red-400"
                            }`}
                          >
                            {entry.result === "sent" ? "已发送" : entry.result === "copied" ? "已复制" : "失败"}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted">
                          <span className="truncate">{entry.hostName || "—"}</span>
                          <span className="ml-auto shrink-0 tabular-nums">{formatHistoryTime(entry.time)}</span>
                        </div>
                        <pre
                          className="mt-0.5 line-clamp-2 max-h-7 overflow-hidden whitespace-pre-wrap break-all font-mono text-[10px] leading-3.5 text-muted/90"
                          title={entry.command}
                        >
                          {entry.command}
                        </pre>
                        {entry.detail && <p className="mt-0.5 truncate text-[10px] text-red-400">{entry.detail}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Files tab */}
      {panelTab === "files" && (
        <div className="min-h-0 flex-1" data-testid="remote-files-pane">
          <SftpPanel />
        </div>
      )}

      {/* Host context menu */}
      {menu && menuHost && (
        <div
          data-testid="remote-host-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
          className="fixed z-[100] w-44 overflow-hidden rounded-lg border border-line bg-panel py-1 shadow-2xl"
        >
          <MenuItem
            testId="remote-host-menu-connect"
            icon={<UiIcon icon={PlayIcon} size={13} strokeWidth={1.8} />}
            label="连接"
            onClick={() => connect(menuHost)}
          />
          <MenuItem
            testId="remote-host-menu-edit"
            icon={<UiIcon icon={Edit02Icon} size={13} />}
            label="编辑"
            onClick={() => {
              setMenu(null);
              setHostModal({ host: menuHost });
            }}
          />
          <MenuItem
            testId="remote-host-menu-copy"
            icon={<UiIcon icon={Copy01Icon} size={13} />}
            label="复制地址"
            onClick={() => {
              setMenu(null);
              void copyAddress(menuHost);
            }}
          />
          <div className="my-1 h-px bg-line" />
          <MenuItem
            testId="remote-host-menu-delete"
            icon={<UiIcon icon={Delete02Icon} size={13} />}
            label="删除"
            danger
            onClick={() => askDeleteHost(menuHost)}
          />
        </div>
      )}

      {hostModal && <HostEditorModal host={hostModal.host} onClose={() => setHostModal(null)} />}
      {scriptModal && <ScriptEditorModal script={scriptModal.script} onClose={() => setScriptModal(null)} />}
      {confirm && <ConfirmModal state={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

function MenuItem({
  testId,
  icon,
  label,
  danger,
  onClick,
}: {
  testId: string;
  icon: ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className={`flex h-7 w-full items-center gap-2 px-2.5 text-left text-[11.5px] ${
        danger ? "text-red-400 hover:bg-red-500/10" : "text-ink hover:bg-panel-2"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function ConfirmModal({ state, onClose }: { state: ConfirmState; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await state.onConfirm();
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={state.title}
        data-testid="remote-confirm-modal"
        onSubmit={submit}
        className="w-[min(380px,100%)] overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 items-center border-b border-line px-3.5">
          <span className="text-[12.5px] font-medium text-ink">{state.title}</span>
        </div>
        <div className="px-3.5 py-3 text-[12px] leading-relaxed text-muted">
          {state.message}
          {error && <p className="mt-2 text-[11.5px] text-red-400">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
          <button
            type="button"
            data-testid="remote-confirm-cancel"
            disabled={busy}
            onClick={onClose}
            className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            data-testid="remote-confirm-confirm"
            disabled={busy}
            className={`h-8 rounded-md px-3.5 text-[12px] font-medium disabled:opacity-50 ${
              state.danger
                ? "bg-red-500/90 text-white hover:bg-red-500"
                : "bg-accent text-[#1a1405] hover:bg-accent-2"
            }`}
          >
            {busy ? "处理中…" : state.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
