import { createElement } from "react";
import { toast } from "sonner";

import { ToastBody, type ToastActionButton } from "../components/ToastBody";

export type NotifyKind = "error" | "success" | "info" | "warning";

export interface NotifyAction extends ToastActionButton {}

export interface NotifyOptions {
  description?: string;
  /** Full raw error / command output. Shown in a folded disclosure and copied by 「复制详情」. */
  detail?: string;
  action?: NotifyAction | NotifyAction[];
  actions?: NotifyAction[];
  /** Keep the toast until the user dismisses it (used for errors that offer 查看输出). */
  pin?: boolean;
  duration?: number;
  /** Explicit sonner toast id (replaces the automatic dedupe id). */
  id?: string;
  /** Extra dedupe key for the automatic id; defaults to title + description. */
  key?: string;
}

export interface NotifyPromiseOptions<T> {
  loading: string;
  success: string | ((value: T) => string);
  error: string | ((err: unknown) => string);
  description?: string;
  detail?: (err: unknown) => string;
}

const DEFAULT_DURATION: Record<NotifyKind, number> = {
  error: 6000,
  success: 2500,
  info: 2500,
  warning: 4000,
};

let activeIds: (string | number)[] = [];
let escapeInstalled = false;
let promiseSeq = 0;

/** Short stable hash so identical errors share a sonner id and collapse into one card. */
function hashKey(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function ensureEscapeListener() {
  if (escapeInstalled || typeof window === "undefined") return;
  escapeInstalled = true;
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || activeIds.length === 0) return;
    const id = activeIds[0];
    activeIds = activeIds.slice(1);
    toast.dismiss(id);
  });
}

function track(id: string | number) {
  activeIds = [id, ...activeIds.filter((item) => item !== id)];
  ensureEscapeListener();
}

function untrack(id: string | number) {
  activeIds = activeIds.filter((item) => item !== id);
}

function errorText(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as { message?: unknown; detail?: unknown };
    const message = String(e.message ?? "");
    return e.detail ? `${message}（${String(e.detail)}）` : message;
  }
  return String(err);
}

function normalizeActions(action?: NotifyAction | NotifyAction[]): NotifyAction[] {
  if (!action) return [];
  return Array.isArray(action) ? action : [action];
}

function show(kind: NotifyKind, title: string, options: NotifyOptions = {}): string | number {
  const extraActions = [
    ...normalizeActions(options.action),
    ...(options.actions ?? []),
  ];
  const showCopy = kind === "error";
  const needsBody = showCopy || !!options.detail || extraActions.length > 0;
  const description = needsBody
    ? createElement(ToastBody, {
        description: options.description,
        detail: options.detail,
        actions: extraActions,
        copyValue: showCopy
          ? [title, options.description, options.detail].filter(Boolean).join("\n")
          : undefined,
      })
    : options.description;

  const id =
    options.id ??
    `pantala-${kind}-${hashKey(options.key ?? `${title}\u0000${options.description ?? ""}`)}`;
  const duration = options.pin ? Infinity : (options.duration ?? DEFAULT_DURATION[kind]);
  const ext = {
    id,
    description,
    duration,
    dismissible: true,
    testId: `app-toast-${kind}`,
    onDismiss: () => untrack(id),
    onAutoClose: () => untrack(id),
  };

  let result: string | number;
  switch (kind) {
    case "error":
      result = toast.error(title, ext);
      break;
    case "success":
      result = toast.success(title, ext);
      break;
    case "warning":
      result = toast.warning(title, ext);
      break;
    default:
      result = toast.info(title, ext);
  }
  track(result);
  return result;
}

export const notify = {
  error(title: string, options?: NotifyOptions) {
    return show("error", title, options);
  },
  success(title: string, options?: NotifyOptions) {
    return show("success", title, options);
  },
  info(title: string, options?: NotifyOptions) {
    return show("info", title, options);
  },
  warning(title: string, options?: NotifyOptions) {
    return show("warning", title, options);
  },
  /** Long-running action: loading toast that turns into a success or error toast. */
  promise<T>(promise: Promise<T>, options: NotifyPromiseOptions<T>): string {
    const id = `pantala-promise-${(promiseSeq += 1)}`;
    track(id);
    toast.loading(options.loading, {
      id,
      description: options.description,
      testId: "app-toast-loading",
    });
    promise.then(
      (value) => {
        const title =
          typeof options.success === "function" ? options.success(value) : options.success;
        show("success", title, { id, description: options.description });
      },
      (err) => {
        const title = typeof options.error === "function" ? options.error(err) : options.error;
        show("error", title, {
          id,
          description: options.description,
          detail: options.detail ? options.detail(err) : errorText(err),
        });
      },
    );
    return id;
  },
  dismiss(id?: string | number) {
    if (id === undefined) activeIds = [];
    else untrack(id);
    toast.dismiss(id);
  },
};
