import { Alert02Icon, CheckIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import { useGit } from "../stores/git";

/** Floating transient toast for Git operations (e.g. merge success/conflict). */
export function GitToast() {
  const toast = useGit((s) => s.toast);
  if (!toast) return null;
  const error = toast.kind === "error";
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-[95] max-w-[min(440px,calc(100vw-2rem))]">
      <div
        role="status"
        data-testid="git-toast"
        data-kind={toast.kind}
        className={`flex items-start gap-2 rounded-lg border bg-panel-2 px-3 py-2 text-xs leading-relaxed shadow-2xl ${
          error ? "border-red-500/40 text-red-300" : "border-accent/40 text-ink"
        }`}
      >
        <UiIcon
          icon={error ? Alert02Icon : CheckIcon}
          size={15}
          strokeWidth={1.9}
          className={`mt-0.5 shrink-0 ${error ? "text-red-400" : "text-accent-2"}`}
        />
        <span className="min-w-0 break-words">{toast.text}</span>
      </div>
    </div>
  );
}
