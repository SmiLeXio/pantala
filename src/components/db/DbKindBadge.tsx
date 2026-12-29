import { Database01Icon, LockKeyholeIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import type { DbKind } from "../../lib/db";

const KIND_STYLES: Record<DbKind, { label: string; className: string }> = {
  mysql: { label: "MySQL", className: "text-sky-400 border-sky-500/35" },
  postgres: { label: "PostgreSQL", className: "text-indigo-400 border-indigo-500/35" },
  sqlite: { label: "SQLite", className: "text-emerald-400 border-emerald-500/35" },
};

export function kindLabel(kind: DbKind): string {
  return KIND_STYLES[kind].label;
}

/** Database engine shown as a compact colored database icon (type available via tooltip). */
export function DbKindBadge({
  kind,
  className = "h-[18px] w-[18px]",
}: {
  kind: DbKind;
  className?: string;
}) {
  const style = KIND_STYLES[kind];
  return (
    <span
      data-testid="db-kind-badge"
      data-kind={kind}
      title={style.label}
      aria-label={style.label}
      className={`inline-flex shrink-0 items-center justify-center rounded border ${style.className} ${className}`}
    >
      <UiIcon icon={Database01Icon} size={12} strokeWidth={1.7} />
    </span>
  );
}

/** Compact read-only indicator used in database headers and toolbars. */
export function DbReadOnlyIcon({
  readOnly = true,
  reason,
  className = "h-[18px] w-[18px]",
  testId = "db-readonly-icon",
}: {
  readOnly?: boolean;
  reason: string;
  className?: string;
  testId?: string;
}) {
  if (!readOnly) return null;
  return (
    <span
      data-testid={testId}
      title={reason}
      aria-label={reason}
      className={`inline-flex shrink-0 items-center justify-center rounded border border-amber-500/35 text-amber-400 ${className}`}
    >
      <UiIcon icon={LockKeyholeIcon} size={11} strokeWidth={1.8} />
    </span>
  );
}
