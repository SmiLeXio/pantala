import { useEffect, useRef, useState } from "react";

import { copyText } from "../lib/tauri";

export interface ToastActionButton {
  label: string;
  onClick: () => void;
  testId?: string;
}

interface Props {
  description?: string;
  detail?: string;
  actions?: ToastActionButton[];
  /** When set, renders the default "复制详情" button that copies this text. */
  copyValue?: string;
}

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await copyText(text);
    return true;
  } catch {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the failed state.
    }
    return false;
  }
}

/**
 * Rendered inside a sonner toast description. Keeps long error details folded
 * behind a disclosure and puts the copy / contextual actions below the message
 * so several actions never squeeze the toast title.
 */
export function ToastBody({ description, detail, actions = [], copyValue }: Props) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!copyValue) return;
    const ok = await writeToClipboard(copyValue);
    setCopyState(ok ? "copied" : "failed");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyState("idle"), 1600);
  };

  return (
    <div className="pantala-toast-body">
      {description && <div className="pantala-toast-desc">{description}</div>}
      {detail && (
        <details className="pantala-toast-detail">
          <summary>查看详情</summary>
          <pre>{detail}</pre>
        </details>
      )}
      {(copyValue || actions.length > 0) && (
        <div className="pantala-toast-actions">
          {copyValue && (
            <button
              type="button"
              data-testid="toast-copy-detail"
              className="pantala-toast-action"
              onClick={() => void handleCopy()}
            >
              {copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制详情"}
            </button>
          )}
          {actions.map((action, index) => (
            <button
              key={`${action.label}-${index}`}
              type="button"
              data-testid={action.testId ?? "toast-action"}
              className="pantala-toast-action"
              onClick={() => action.onClick()}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
