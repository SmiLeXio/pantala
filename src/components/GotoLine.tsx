import { useEffect, useRef, useState } from "react";

import { gotoLineInPane } from "../lib/editorStates";
import { useWorkspace } from "../stores/workspace";

export function GotoLine() {
  const setOpen = useWorkspace((s) => s.setGotoOpen);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue("");
    setError(null);
    inputRef.current?.focus();
  }, []);

  const close = () => setOpen(false);

  const submit = () => {
    const match = /^\s*:?\s*(\d+)(?:\s*[:：,]\s*(\d+))?\s*$/.exec(value);
    if (!match) {
      setError("请输入有效的行号，如 42 或 42:8");
      return;
    }
    const line = Number(match[1]);
    const column = match[2] ? Number(match[2]) : 1;
    if (!Number.isFinite(line) || line < 1) {
      setError("行号必须是从 1 开始的正整数");
      return;
    }
    const store = useWorkspace.getState();
    if (!store.activeTabId) {
      setError("当前没有打开的文件");
      return;
    }
    if (!gotoLineInPane(store.activePane, line, column)) {
      setError("当前编辑器尚未就绪");
      return;
    }
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/30 pt-[16vh]"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-label="跳转到行"
        className="w-[380px] max-w-[92vw] overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <span className="shrink-0 text-[11px] text-muted">行</span>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={onKeyDown}
            aria-label="行号"
            placeholder="行号或 行:列（如 42 或 42:8）"
            spellCheck={false}
            className="h-9 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/70"
          />
        </div>
        {error && (
          <p className="border-b border-line px-3 py-1.5 text-[11px] text-red-400">{error}</p>
        )}
        <div className="px-3 py-1 text-[11px] text-muted">Enter 跳转 · Esc 取消</div>
      </div>
    </div>
  );
}
