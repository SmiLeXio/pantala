import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { formatError } from "../../lib/tauri";
import { remoteTemplateParams, type RemoteScript, type TemplateParam } from "../../lib/remote";
import { allHostGroups, useRemote } from "../../stores/remote";

const inputClass =
  "w-full rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink outline-none transition-colors placeholder:text-muted/55 focus:border-accent/70";
const labelClass = "mb-1 block text-[11px] font-medium text-muted";

export function ScriptEditorModal({ script, onClose }: { script: RemoteScript | null; onClose: () => void }) {
  const hosts = useRemote((state) => state.hosts);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [command, setCommand] = useState("");
  const [targetAll, setTargetAll] = useState(true);
  const [targetHostIds, setTargetHostIds] = useState<string[]>([]);
  const [targetGroups, setTargetGroups] = useState<string[]>([]);
  const [hostSearch, setHostSearch] = useState("");
  const [params, setParams] = useState<TemplateParam[]>([]);
  const [paramsError, setParamsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const groups = useMemo(() => allHostGroups(hosts), [hosts]);

  useEffect(() => {
    setName(script?.name ?? "");
    setDescription(script?.description ?? "");
    setCommand(script?.command ?? "");
    setTargetAll(script ? script.targetAll : true);
    setTargetHostIds(script?.targetHostIds ?? []);
    setTargetGroups(script?.targetGroups ?? []);
    setHostSearch("");
    setError(null);
  }, [script]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const handle = window.setTimeout(() => {
      remoteTemplateParams(command)
        .then((next) => {
          if (cancelled) return;
          setParams(next);
          setParamsError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setParams([]);
          setParamsError(formatError(err));
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [command]);

  const filteredHosts = useMemo(() => {
    const query = hostSearch.trim().toLowerCase();
    if (!query) return hosts;
    return hosts.filter((host) =>
      `${host.name} ${host.username} ${host.address} ${host.group ?? ""}`.toLowerCase().includes(query),
    );
  }, [hosts, hostSearch]);

  const toggleHost = (id: string) => {
    setTargetHostIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };
  const toggleGroup = (group: string) => {
    setTargetGroups((prev) => (prev.includes(group) ? prev.filter((item) => item !== group) : [...prev, group]));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) return setError("请输入脚本名称");
    if (!command.trim()) return setError("请输入命令内容");
    if (!targetAll && targetHostIds.length === 0 && targetGroups.length === 0) {
      return setError("请选择至少一台目标主机或一个分组");
    }
    setSaving(true);
    try {
      await useRemote.getState().saveScript({
        id: script?.id ?? null,
        name: name.trim(),
        description: description.trim(),
        command,
        targetAll,
        targetHostIds: targetAll ? [] : targetHostIds,
        targetGroups: targetAll ? [] : targetGroups,
      });
      notify.success(script ? "脚本已更新" : "脚本已创建", { description: name.trim(), key: "script-save" });
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  };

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
        aria-label={script ? "编辑脚本" : "新建脚本"}
        data-testid="remote-script-modal"
        className="flex max-h-[88vh] w-[min(560px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3.5">
          <span className="text-[12.5px] font-medium text-ink">{script ? "编辑脚本" : "新建脚本"}</span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="remote-script-name">
                  名称
                </label>
                <input
                  id="remote-script-name"
                  data-testid="remote-script-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：查看磁盘占用"
                  className={inputClass}
                  autoFocus
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="remote-script-description">
                  描述
                </label>
                <input
                  id="remote-script-description"
                  data-testid="remote-script-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="可选"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="remote-script-command">
                命令内容
              </label>
              <textarea
                id="remote-script-command"
                data-testid="remote-script-command"
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                rows={5}
                spellCheck={false}
                placeholder={"df -h {{path:/\n你可以使用 {{参数名}} 或 {{参数名:默认值}} 定义运行参数"}
                className={`${inputClass} resize-y font-mono text-[11.5px] leading-relaxed`}
              />
              <p className="mt-1 text-[10.5px] leading-relaxed text-muted/80">
                使用 <code className="text-ink">{"{{参数名}}"}</code> 定义必填参数，使用{" "}
                <code className="text-ink">{"{{参数名:默认值}}"}</code> 定义带默认值的可选参数。
              </p>
            </div>

            <div data-testid="remote-script-params-preview">
              {paramsError ? (
                <p className="text-[11px] text-red-400">{paramsError}</p>
              ) : params.length === 0 ? (
                <p className="text-[11px] text-muted">未检测到模板参数</p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted">检测到参数：</span>
                  {params.map((param) => (
                    <span
                      key={param.name}
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-panel-2 px-1.5 py-0.5 text-[10.5px] text-ink"
                    >
                      <span className="font-mono">{param.name}</span>
                      <span className="text-muted">
                        {param.required ? "必填" : `默认 ${JSON.stringify(param.default ?? "")}`}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <span className={labelClass}>适用目标</span>
              <div className="space-y-2 rounded-md border border-line bg-panel-2/50 p-2.5">
                <div className="flex items-center gap-4 text-[12px] text-ink">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="remote-script-target"
                      checked={targetAll}
                      onChange={() => setTargetAll(true)}
                      className="accent-[var(--color-accent)]"
                    />
                    所有主机
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="remote-script-target"
                      checked={!targetAll}
                      onChange={() => setTargetAll(false)}
                      className="accent-[var(--color-accent)]"
                    />
                    指定主机或分组
                  </label>
                </div>
                {!targetAll && (
                  <div className="space-y-2 border-t border-line pt-2">
                    {groups.length > 0 && (
                      <div>
                        <span className="mb-1 block text-[10.5px] text-muted">分组</span>
                        <div className="flex flex-wrap gap-1.5">
                          {groups.map((group) => (
                            <button
                              key={group}
                              type="button"
                              onClick={() => toggleGroup(group)}
                              className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                                targetGroups.includes(group)
                                  ? "border-accent/70 bg-accent/15 text-ink"
                                  : "border-line bg-panel text-muted hover:text-ink"
                              }`}
                            >
                              {group}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div>
                      <span className="mb-1 block text-[10.5px] text-muted">主机</span>
                      <div className="relative mb-1.5">
                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted">
                          <UiIcon icon={Search01Icon} size={12} />
                        </span>
                        <input
                          value={hostSearch}
                          onChange={(event) => setHostSearch(event.target.value)}
                          placeholder="搜索主机"
                          className={`${inputClass} pl-7`}
                        />
                      </div>
                      <div className="max-h-36 space-y-0.5 overflow-y-auto">
                        {hosts.length === 0 && (
                          <p className="px-1 py-2 text-[11px] text-muted">还没有主机，先到「主机」页添加。</p>
                        )}
                        {hosts.length > 0 && filteredHosts.length === 0 && (
                          <p className="px-1 py-2 text-[11px] text-muted">没有匹配的主机</p>
                        )}
                        {filteredHosts.map((host) => (
                          <label
                            key={host.id}
                            className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11.5px] text-ink hover:bg-panel-2"
                          >
                            <input
                              type="checkbox"
                              checked={targetHostIds.includes(host.id)}
                              onChange={() => toggleHost(host.id)}
                              className="accent-[var(--color-accent)]"
                            />
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: host.color ?? "#6b7280" }} />
                            <span className="truncate">{host.name}</span>
                            <span className="truncate text-[10.5px] text-muted">
                              {host.username}@{host.address}
                            </span>
                            {host.group && (
                              <span className="ml-auto shrink-0 rounded bg-panel-2 px-1 text-[10px] text-muted">
                                {host.group}
                              </span>
                            )}
                          </label>
                        ))}
                      </div>
                      <p className="mt-1 text-[10.5px] text-muted">
                        已选 {targetGroups.length} 个分组、{targetHostIds.length} 台主机
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {error && (
              <p
                data-testid="remote-script-error"
                className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-red-400"
              >
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
            <button
              type="button"
              data-testid="remote-script-cancel"
              onClick={onClose}
              className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="remote-script-save"
              disabled={saving}
              className="h-8 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
