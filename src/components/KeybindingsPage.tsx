import { useEffect, useMemo, useRef, useState } from "react";
import {
  Cancel01Icon,
  Refresh01Icon,
  Search01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import {
  KEYBINDINGS,
  KEYBINDING_GROUPS,
  comboFromEvent,
  effectiveKeys,
  findConflict,
  formatKeyList,
  isCapturableCombo,
  isModifiedKeybinding,
  type KeybindingDef,
} from "../lib/keybindings";
import { notify } from "../lib/notify";
import type { KeybindingsMap } from "../lib/settings";

interface ConflictState {
  commandId: string;
  combo: string;
  owner: KeybindingDef;
}

/** Shortcuts category inside the settings dialog: search, record, unbind, conflict and reset. */
export function KeybindingsPage({
  overrides,
  onChange,
}: {
  overrides: KeybindingsMap;
  onChange: (next: KeybindingsMap) => void;
}) {
  const [query, setQuery] = useState("");
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const hasAnyOverride = useMemo(
    () => KEYBINDINGS.some((def) => isModifiedKeybinding(def, overrides)),
    [overrides],
  );

  const stopRecording = () => {
    setRecordingId(null);
    setRecordError(null);
    setConflict(null);
  };

  // Capture the next combo while recording (capture phase so the dialog / app never see it).
  useEffect(() => {
    if (!recordingId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        stopRecording();
        return;
      }
      const plainBackspace =
        event.key === "Backspace" && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
      if (plainBackspace) {
        const next = { ...overrides, [recordingId]: null };
        onChange(next);
        const label = KEYBINDINGS.find((def) => def.id === recordingId)?.label ?? recordingId;
        notify.info(`已解绑快捷键：${label}`);
        stopRecording();
        return;
      }
      const combo = comboFromEvent(event);
      if (!combo) return; // waiting for a non-modifier key
      if (!isCapturableCombo(combo)) {
        setRecordError("请同时按下 Ctrl / Alt 等修饰键与一个按键（Esc 取消，Backspace 解绑）");
        return;
      }
      setRecordError(null);
      const owner = findConflict(overrides, combo, recordingId);
      if (owner) {
        setConflict({ commandId: recordingId, combo, owner });
        return;
      }
      const next = { ...overrides, [recordingId]: combo };
      onChange(next);
      const label = KEYBINDINGS.find((def) => def.id === recordingId)?.label ?? recordingId;
      notify.success(`已更新快捷键：${label} → ${formatKeyList([combo])}`);
      stopRecording();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recordingId, overrides, onChange]);

  const resetOne = (def: KeybindingDef) => {
    const next = { ...overrides };
    delete next[def.id];
    onChange(next);
    if (recordingId === def.id) stopRecording();
    notify.info(`已恢复默认快捷键：${def.label}（${formatKeyList(def.defaultKeys)}）`);
  };

  const resetAll = () => {
    onChange({});
    stopRecording();
    notify.info("已恢复全部默认快捷键");
  };

  const replaceConflict = () => {
    if (!conflict) return;
    if (!conflict.owner.allowUser) return;
    const next: KeybindingsMap = {
      ...overrides,
      [conflict.owner.id]: null,
      [conflict.commandId]: conflict.combo,
    };
    onChange(next);
    const label = KEYBINDINGS.find((def) => def.id === conflict.commandId)?.label ?? conflict.commandId;
    notify.success(
      `已更新快捷键：${label} → ${formatKeyList([conflict.combo])}（原「${conflict.owner.label}」已解绑）`,
    );
    stopRecording();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return KEYBINDINGS.filter((def) => {
      if (!q) return true;
      const keys = formatKeyList(effectiveKeys(def, overrides)).toLowerCase();
      const rawKeys = effectiveKeys(def, overrides).join(" ").toLowerCase();
      return (
        def.label.toLowerCase().includes(q) ||
        def.group.toLowerCase().includes(q) ||
        keys.includes(q) ||
        rawKeys.includes(q) ||
        (def.note?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [query, overrides]);

  const grouped = useMemo(
    () =>
      KEYBINDING_GROUPS.map((group) => ({
        group,
        items: filtered.filter((def) => def.group === group),
      })).filter((entry) => entry.items.length > 0),
    [filtered],
  );

  const recordingDef = recordingId ? KEYBINDINGS.find((def) => def.id === recordingId) ?? null : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="keybindings-page">
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <div className="relative min-w-[180px] flex-1">
          <UiIcon
            icon={Search01Icon}
            size={12}
            strokeWidth={1.8}
            className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted"
          />
          <input
            ref={searchRef}
            type="text"
            data-testid="keybindings-search"
            aria-label="搜索快捷键"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索快捷键（名称或按键）"
            spellCheck={false}
            className="h-7 w-full rounded-md border border-line/80 bg-bg pr-2 pl-7 text-[11.5px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
          />
        </div>
        <button
          type="button"
          data-testid="keybindings-reset-all"
          disabled={!hasAnyOverride}
          onClick={resetAll}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-line/80 px-2.5 text-[11px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
        >
          <UiIcon icon={Refresh01Icon} size={12} strokeWidth={1.7} />
          全部恢复默认
        </button>
      </div>

      {recordingDef && (
        <div
          data-testid="keybindings-recording"
          className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-accent/50 bg-accent/10 px-2.5 py-1.5 text-[11px] text-accent-2"
        >
          <span className="min-w-0 flex-1">
            正在录制「{recordingDef.label}」：请按下新的快捷键…（Esc 取消，Backspace 解绑）
          </span>
          <button
            type="button"
            aria-label="取消录制"
            title="取消录制 (Esc)"
            onClick={stopRecording}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={12} strokeWidth={1.8} />
          </button>
        </div>
      )}

      {recordError && (
        <div
          data-testid="keybindings-record-error"
          className="mb-2 shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300"
        >
          {recordError}
        </div>
      )}

      {conflict && (
        <div
          data-testid="keybindings-conflict"
          className="mb-2 flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200"
        >
          <span className="min-w-0 flex-1">
            <kbd className="rounded border border-line bg-bg px-1 font-mono text-[10px] text-ink">
              {formatKeyList([conflict.combo])}
            </kbd>{" "}
            {conflict.owner.allowUser
              ? `已被「${conflict.owner.label}」使用，是否替换？`
              : `已被内置快捷键「${conflict.owner.label}」使用，无法覆盖。`}
          </span>
          {conflict.owner.allowUser && (
            <button
              type="button"
              data-testid="keybindings-conflict-replace"
              onClick={replaceConflict}
              className="h-6 shrink-0 rounded bg-red-500/80 px-2 text-[10.5px] font-medium text-white hover:bg-red-500"
            >
              替换
            </button>
          )}
          <button
            type="button"
            data-testid="keybindings-conflict-cancel"
            onClick={stopRecording}
            className="h-6 shrink-0 rounded border border-line px-2 text-[10.5px] text-muted hover:bg-panel hover:text-ink"
          >
            取消
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        {grouped.length === 0 ? (
          <p className="px-2 py-8 text-center text-[12px] text-muted">没有匹配的快捷键。</p>
        ) : (
          grouped.map(({ group, items }) => (
            <section key={group} data-testid={`keybinding-group-${group}`}>
              <h3 className="mb-1 px-0.5 text-[11px] font-semibold tracking-wider text-muted">
                {group}
              </h3>
              <div className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line bg-panel-2/60">
                {items.map((def) => {
                  const keys = effectiveKeys(def, overrides);
                  const modified = isModifiedKeybinding(def, overrides);
                  const recording = recordingId === def.id;
                  return (
                    <div
                      key={def.id}
                      data-testid={`keybinding-row-${def.id}`}
                      className={`flex items-center justify-between gap-3 px-3 py-2 ${
                        recording ? "bg-accent/10" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[12px] text-ink">
                          <span className="min-w-0 truncate">{def.label}</span>
                          {modified && (
                            <span
                              title="已修改"
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                            />
                          )}
                          {!def.allowUser && (
                            <span
                              title={def.note ?? "仅展示，暂不支持自定义"}
                              className="shrink-0 rounded bg-panel px-1 text-[9px] leading-4 text-muted"
                            >
                              内置
                            </span>
                          )}
                        </div>
                        {def.note && (
                          <div className="mt-0.5 text-[10px] leading-relaxed text-muted/80">
                            {def.note}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {modified && (
                          <button
                            type="button"
                            aria-label={`恢复默认 ${def.label}`}
                            title={`恢复默认（${formatKeyList(def.defaultKeys)}）`}
                            onClick={() => resetOne(def)}
                            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
                          >
                            <UiIcon icon={Undo02Icon} size={13} strokeWidth={1.7} />
                          </button>
                        )}
                        {def.allowUser ? (
                          <button
                            type="button"
                            data-testid={`keybinding-key-${def.id}`}
                            aria-label={`录制 ${def.label} 的快捷键`}
                            title="点击后按下新的快捷键"
                            disabled={!!conflict}
                            onClick={() => {
                              if (recording) stopRecording();
                              else {
                                setConflict(null);
                                setRecordError(null);
                                setRecordingId(def.id);
                              }
                            }}
                            className={`flex h-6 min-w-[84px] items-center justify-center rounded-md border px-2 text-[10.5px] transition-colors ${
                              recording
                                ? "border-accent/70 bg-accent/15 text-accent-2"
                                : modified
                                  ? "border-accent/40 bg-accent/10 text-accent-2 hover:border-accent/70"
                                  : "border-line bg-bg/60 text-ink hover:border-accent/50 hover:bg-panel"
                            }`}
                          >
                            {recording ? (
                              "录制中…"
                            ) : keys.length > 0 ? (
                              <kbd className="font-mono">{formatKeyList(keys)}</kbd>
                            ) : (
                              <span className="text-muted">未绑定</span>
                            )}
                          </button>
                        ) : (
                          <span className="flex h-6 min-w-[84px] items-center justify-center rounded-md border border-line/60 bg-bg/40 px-2 text-[10.5px] text-muted">
                            <kbd className="font-mono">{formatKeyList(keys)}</kbd>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        )}
        <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted/80">
          点击按键后按下新的组合键（Esc 取消，Backspace 解绑）；自定义结果保存在 settings.json 的
          keybindings 中，立即生效。标有「内置」的编辑器快捷键由 CodeMirror 内置键位处理，暂不支持自定义。
        </p>
      </div>
    </div>
  );
}
