import type { DbKind } from "../../lib/db";

const KIND_STYLES: Record<DbKind, { label: string; className: string }> = {
  mysql: { label: "MySQL", className: "border-sky-500/40 text-sky-400" },
  postgres: { label: "PostgreSQL", className: "border-indigo-500/40 text-indigo-400" },
  sqlite: { label: "SQLite", className: "border-emerald-500/40 text-emerald-400" },
};

export function DbKindBadge({ kind, className = "" }: { kind: DbKind; className?: string }) {
  const style = KIND_STYLES[kind];
  return (
    <span
      className={`shrink-0 rounded border px-1 text-[9px] leading-[14px] ${style.className} ${className}`}
    >
      {style.label}
    </span>
  );
}
