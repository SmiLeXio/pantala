import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Cancel01Icon, Copy01Icon, PlayIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { formatError } from "../../lib/tauri";
import { remoteTemplateParams, type RemoteScript, type TemplateParam } from "../../lib/remote";
import { useRemote, type ScriptRunTarget } from "../../stores/remote";
import { useTerminals } from "../../stores/terminal";

const inputClass =
  "w-full rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink outline-none transition-colors placeholder:text-muted/55 focus:border-accent/70";
const labelClass = "mb-1 block text-[11px] font-medium text-muted";

type TargetMode = "session" | "host";

function previewCommand(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([^{}:]+)(?::([^{}]*))?\}\}/g, (match, rawName: string, fallback?: string) => {
    const name = rawName.trim();
    const value = values[name];
    if (value !== undefined && value !== "") return value;
    if (fallback !== undefined) return fallback;
    return match;
  });
}

export function ScriptRunDialog() {
  const request = useRemote((state) => state.scriptRun);
  const scripts = useRemote((state) => state.scripts);
  const hosts = useRemote((state) => state.hosts);
  const tabs = useTerminals((state) => state.tabs);

  const script: RemoteScript | undefined = request
    ? scripts.find((item) => item.id === request.scriptId)
    : undefined;

  const [params, setParams] = useState<TemplateParam[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [paramsError, setParamsError] = useState<string | null>(null);
  const [mode, setMode] = useState<TargetMode>("session");
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"run" | "copy" | null>(null);

  const sessions = useMemo(
    () =>
      tabs.filter(
        (tab) =>
          tab.kind === "ssh" &&
          tab.ptyId !== null &&
          !tab.exited &&
          tab.sshState === "connected",
      ),
    [tabs],
  );

  const fixedTab = useMemo(() => {
    if (!request || request.allowTargetChoice || request.sessionId === null) return undefined;
    return tabs.find((tab) => tab.kind === "ssh" && tab.ptyId === request.sessionId);
  }, [request, tabs]);

  // Reset form whenever the requested script/session changes.
  useEffect(() => {
    if (!request) return;
    setValues({});
    setParams([]);
    setParamsError(null);
    setError(null);
    setBusy(null);
    setMode("session");
    setSelectedSessionId(request.sessionId ?? null);
    setSelectedHostId(hosts[0]?.id ?? null);
    if (!script) return;
    let cancelled = false;
    remoteTemplateParams(script.command)
      .then((next) => {
        if (cancelled) return;
        setParams(next);
        const initial: Record<string, string> = {};
        for (const param of next) {
          initial[param.name] = param.default ?? "";
        }
        setValues(initial);
      })
      .catch((err) => {
        if (cancelled) return;
        setParamsError(formatError(err));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.scriptId, request?.sessionId, request?.allowTargetChoice, script?.id]);

  useEffect(() => {
    if (!request) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        useRemote.getState().closeScriptRun();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request]);

  if (!request) return null;

  const close = () => useRemote.getState().closeScriptRun();

  const missing = params.filter((param) => {
    if (!param.required) return false;
    const value = values[param.name];
    return value === undefined || value.trim() === "";
  });
  const preview = script ? previewCommand(script.command, values) : "";

  const resolveTarget = (): ScriptRunTarget | null => {
    if (!request.allowTargetChoice && request.sessionId !== null) {
      if (!fixedTab || fixedTab.ptyId === null || fixedTab.exited || fixedTab.sshState !== "connected") {
        return null;
      }
      return {
        type: "session",
        sessionId: request.sessionId,
        hostId: fixedTab.hostId ?? null,
        hostName: fixedTab.hostName ?? fixedTab.title,
      };
    }
    if (mode === "session") {
      const tab = sessions.find((item) => item.ptyId === selectedSessionId);
      if (!tab || tab.ptyId === null) return null;
      return {
        type: "session",
        sessionId: tab.ptyId,
        hostId: tab.hostId ?? null,
        hostName: tab.hostName ?? tab.title,
      };
    }
    const host = hosts.find((item) => item.id === selectedHostId);
    if (!host) return null;
    return { type: "host", hostId: host.id, hostName: host.name };
  };

  const run = async (action: "run" | "copy") => {
    if (!script) return;
    setError(null);
    if (action === "run" && missing.length > 0) {
      setError(`请填写必填参数：${missing.map((item) => item.name).join("、")}`);
      return;
    }
    const target = resolveTarget();
    if (action === "run" && !target) {
      setError(
        request.allowTargetChoice
          ? mode === "session"
            ? "请选择一个已连接的 SSH 终端，或选择新开主机会话"
            : "请选择要连接的主机"
          : "当前 SSH 会话已断开，无法发送脚本",
      );
      return;
    }
    if (action === "run" && target?.type === "host" && preview.length > 4000) {
      setError("命令过长，请缩短后再运行");
      return;
    }
    setBusy(action);
    try {
      const ok = await useRemote.getState().runScript({
        scriptId: script.id,
        values,
        action,
        target: action === "run" ? target : null,
      });
      if (ok) close();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(null);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    void run("run");
  };

  // If the script was deleted while the dialog is open (e.g. via another window).
  if (!script) {
    return (
      <ModalShell title="运行脚本" onClose={close}>
        <div className="px-3.5 py-4 text-[12px] text-muted">脚本不存在或已被删除。</div>
        <Footer>
          <button
            type="button"
            onClick={close}
            className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            关闭
          </button>
        </Footer>
      </ModalShell>
    );
  }

  return (
    <ModalShell title={`运行脚本 · ${script.name}`} testId="remote-script-run" onClose={close}>
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
          {script.description && <p className="text-[11.5px] leading-relaxed text-muted">{script.description}</p>}

          {paramsError && (
            <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-400">
              {paramsError}
            </p>
          )}

          {params.length > 0 && (
            <div className="space-y-2.5" data-testid="remote-script-run-params">
              {params.map((param, index) => (
                <div key={param.name}>
                  <label className={labelClass} htmlFor={`remote-script-run-param-${index}`}>
                    <span className="font-mono text-ink">{param.name}</span>
                    {param.required ? (
                      <span className="ml-1 text-red-400">*</span>
                    ) : (
                      <span className="ml-1 text-muted/80">（可选）</span>
                    )}
                  </label>
                  <input
                    id={`remote-script-run-param-${index}`}
                    data-testid={`remote-script-run-param-${index}`}
                    value={values[param.name] ?? ""}
                    onChange={(event) =>
                      setValues((prev) => ({ ...prev, [param.name]: event.target.value }))
                    }
                    placeholder={param.default !== null ? `默认：${param.default}` : `输入 ${param.name}`}
                    spellCheck={false}
                    autoFocus={index === 0}
                    className={`${inputClass} font-mono text-[11.5px]`}
                  />
                </div>
              ))}
            </div>
          )}

          <div>
            <span className={labelClass}>命令预览</span>
            <pre
              data-testid="remote-script-run-preview"
              className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-panel-2 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink"
            >
              {preview}
            </pre>
          </div>

          {!request.allowTargetChoice && request.sessionId !== null && (
            <div className="rounded-md border border-line bg-panel-2/50 px-2.5 py-2 text-[11.5px] text-muted">
              目标会话：
              <span className="text-ink">
                {fixedTab && !fixedTab.exited && fixedTab.sshState === "connected"
                  ? resultingHostLabel(fixedTab.hostName, fixedTab.username, fixedTab.address)
                  : "当前会话已断开"}
              </span>
            </div>
          )}

          {request.allowTargetChoice && (
            <div className="space-y-2 rounded-md border border-line bg-panel-2/50 p-2.5">
              <span className={labelClass}>运行目标</span>
              <div className="flex items-center gap-4 text-[12px] text-ink">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="remote-script-run-target"
                    checked={mode === "session"}
                    onChange={() => setMode("session")}
                    className="accent-[var(--color-accent)]"
                  />
                  已连接的终端（{sessions.length}）
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="remote-script-run-target"
                    checked={mode === "host"}
                    onChange={() => setMode("host")}
                    className="accent-[var(--color-accent)]"
                  />
                  新开会话
                </label>
              </div>
              {mode === "session" ? (
                <div className="max-h-36 space-y-0.5 overflow-y-auto">
                  {sessions.length === 0 && (
                    <p className="px-1 py-1 text-[11px] text-muted">当前没有已连接的 SSH 终端，请选择「新开会话」。</p>
                  )}
                  {sessions.map((tab) => (
                    <label
                      key={tab.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11.5px] text-ink hover:bg-panel-2"
                    >
                      <input
                        type="radio"
                        name="remote-script-run-session"
                        checked={selectedSessionId === tab.ptyId}
                        onChange={() => setSelectedSessionId(tab.ptyId)}
                        className="accent-[var(--color-accent)]"
                      />
                      <span className="truncate">
                        {resultingHostLabel(tab.hostName ?? tab.title, tab.username, tab.address)}
                      </span>
                      <span className="ml-auto shrink-0 text-[10.5px] text-muted">#{tab.ptyId}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className="max-h-40 space-y-0.5 overflow-y-auto">
                  {hosts.length === 0 && (
                    <p className="px-1 py-1 text-[11px] text-muted">还没有主机，请先在「主机」页添加。</p>
                  )}
                  {hosts.map((host) => (
                    <label
                      key={host.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11.5px] text-ink hover:bg-panel-2"
                    >
                      <input
                        type="radio"
                        name="remote-script-run-host"
                        checked={selectedHostId === host.id}
                        onChange={() => setSelectedHostId(host.id)}
                        className="accent-[var(--color-accent)]"
                      />
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: host.color ?? "#6b7280" }} />
                      <span className="truncate">{host.name}</span>
                      <span className="truncate text-[10.5px] text-muted">
                        {host.username}@{host.address}:{host.port}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <p
              data-testid="remote-script-run-error"
              className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-red-400"
            >
              {error}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-3.5 py-2.5">
          <button
            type="button"
            data-testid="remote-script-run-copy"
            disabled={busy !== null || missing.length > 0}
            onClick={() => {
              setError(null);
              if (missing.length > 0) {
                setError(`请填写必填参数：${missing.map((item) => item.name).join("、")}`);
                return;
              }
              void run("copy");
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            <UiIcon icon={Copy01Icon} size={13} />
            复制命令
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="remote-script-run-cancel"
              onClick={close}
              className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="remote-script-run-submit"
              disabled={busy !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-50"
            >
              <UiIcon icon={PlayIcon} size={13} strokeWidth={1.9} />
              {busy === "run" ? "执行中…" : "运行"}
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}

function resultingHostLabel(hostName?: string, username?: string, address?: string): string {
  const right = username && address ? `${username}@${address}` : address ?? "";
  if (hostName && right) return `${hostName}（${right}）`;
  return hostName ?? right ?? "SSH 会话";
}

function ModalShell({
  title,
  testId,
  onClose,
  children,
}: {
  title: string;
  testId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="flex max-h-[88vh] w-[min(520px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3.5">
          <span className="truncate pr-2 text-[12.5px] font-medium text-ink">{title}</span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">{children}</div>;
}

