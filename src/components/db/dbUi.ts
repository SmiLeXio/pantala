import type { DbKind } from "../../lib/db";

export const DB_COLORS: { value: string; label: string }[] = [
  { value: "#ef4444", label: "红色" },
  { value: "#f97316", label: "橙色" },
  { value: "#eab308", label: "黄色" },
  { value: "#22c55e", label: "绿色" },
  { value: "#3b82f6", label: "蓝色" },
  { value: "#a855f7", label: "紫色" },
];

export const DB_KINDS: { value: DbKind; label: string; defaultPort: number | null }[] = [
  { value: "mysql", label: "MySQL / MariaDB", defaultPort: 3306 },
  { value: "postgres", label: "PostgreSQL", defaultPort: 5432 },
  { value: "sqlite", label: "SQLite", defaultPort: null },
];

export function getDefaultPort(kind: DbKind): number | null {
  return DB_KINDS.find((k) => k.value === kind)?.defaultPort ?? null;
}

export function kindLabel(kind: DbKind): string {
  return DB_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

export function kindShort(kind: DbKind): string {
  switch (kind) {
    case "mysql":
      return "MySQL";
    case "postgres":
      return "PostgreSQL";
    case "sqlite":
      return "SQLite";
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return gb < 10 ? `${gb.toFixed(1)} GB` : `${Math.round(gb)} GB`;
}

export function sourceLabel(source: string | null): string {
  if (!source) return "";
  switch (source.toLowerCase()) {
    case "dbeaver":
      return "DBeaver";
    case "jetbrains":
    case "datagrip":
    case "idea":
      return "DataGrip / IDEA";
    case "navicat":
      return "Navicat";
    case "heidisql":
      return "HeidiSQL";
    case "workbench":
      return "MySQL Workbench";
    default:
      return source;
  }
}

export function connectionTarget(conn: {
  kind: DbKind;
  host: string | null;
  port: number | null;
  filePath: string | null;
  user?: string | null;
}): string {
  if (conn.kind === "sqlite") return conn.filePath ?? "(未设置文件)";
  const host = conn.host ?? "localhost";
  const port = conn.port ? `:${conn.port}` : "";
  return `${conn.user ? `${conn.user}@` : ""}${host}${port}`;
}
