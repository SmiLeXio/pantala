/** Database module Tauri wrappers. Imported only by lazily loaded DB UI chunks. */

import { invoke } from "@tauri-apps/api/core";

export type DbKind = "mysql" | "postgres" | "sqlite";

export interface DbConnection {
  id: string;
  name: string;
  kind: DbKind;
  host: string | null;
  port: number | null;
  database: string | null;
  user: string | null;
  ssl: boolean;
  sslCaPath: string | null;
  filePath: string | null;
  readOnly: boolean;
  color: string | null;
  note: string | null;
  source: string | null;
  hasPassword: boolean;
  passwordRequired: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DbConnectionInput {
  id: string;
  name: string;
  kind: DbKind;
  host?: string | null;
  port?: number | null;
  database?: string | null;
  user?: string | null;
  ssl?: boolean;
  sslCaPath?: string | null;
  filePath?: string | null;
  readOnly?: boolean;
  color?: string | null;
  note?: string | null;
  source?: string | null;
  password?: string | null;
  clearPassword?: boolean;
}

export interface DbTestResult {
  ok: boolean;
  message: string;
  serverVersion: string | null;
  elapsedMs: number;
}

export interface DbSessionInfo {
  sessionId: string;
  connectionId: string;
  kind: DbKind;
  database: string | null;
  serverVersion: string | null;
  readOnly: boolean;
}

export interface DbTableInfo {
  schema: string;
  name: string;
  kind: "table" | "view";
  columnCount: number | null;
  estimatedRows: number | null;
  sizeBytes: number | null;
}

export interface DbColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue: string | null;
}

export interface DbIndexInfo {
  name: string;
  unique: boolean;
  columns: string[];
}

export interface QueryColumn {
  name: string;
  typeName: string;
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
  affectedRows: number | null;
  kind: "rows" | "write";
}

export interface DbPageResult {
  columns: QueryColumn[];
  rows: unknown[][];
  primaryKeys: string[];
  elapsedMs: number;
  hasMore: boolean;
}

export interface QueryHistoryEntry {
  id: string;
  connectionId: string;
  sql: string;
  executedAt: number;
  elapsedMs: number;
  ok: boolean;
  rowCount: number | null;
  error: string | null;
}

export interface ImportCandidate {
  source: string;
  name: string;
  kind: DbKind;
  host: string | null;
  port: number | null;
  database: string | null;
  user: string | null;
  filePath: string | null;
  ssl: boolean;
  sslCaPath: string | null;
  sourcePath: string | null;
}

export interface ImportSkip {
  source: string;
  path: string;
  reason: string;
}

export interface ImportScanResult {
  candidates: ImportCandidate[];
  skipped: ImportSkip[];
}

export const dbConnectionsLoad = () => invoke<DbConnection[]>("db_connections_load");

export const dbConnectionSave = (input: DbConnectionInput) =>
  invoke<DbConnection>("db_connection_save", { input });

export const dbConnectionDelete = (id: string) =>
  invoke<void>("db_connection_delete", { id });

export const dbTestConnection = (input: DbConnectionInput) =>
  invoke<DbTestResult>("db_test_connection", { input });

export const dbOpenSession = (connectionId: string, database?: string | null) =>
  invoke<DbSessionInfo>("db_open_session", { connectionId, database: database ?? null });

export const dbDisconnect = (sessionId: string) =>
  invoke<void>("db_disconnect", { sessionId });

export const dbListDatabases = (sessionId: string) =>
  invoke<string[]>("db_list_databases", { sessionId });

export const dbListTables = (sessionId: string) =>
  invoke<DbTableInfo[]>("db_list_tables", { sessionId });

export const dbListColumns = (sessionId: string, schema: string, table: string) =>
  invoke<DbColumnInfo[]>("db_list_columns", { sessionId, schema, table });

export const dbListIndexes = (sessionId: string, schema: string, table: string) =>
  invoke<DbIndexInfo[]>("db_list_indexes", { sessionId, schema, table });

export const dbTableData = (
  sessionId: string,
  args: {
    schema: string;
    table: string;
    limit: number;
    offset: number;
    orderBy?: string | null;
    orderDir?: "asc" | "desc" | null;
    filterColumn?: string | null;
    filterValue?: string | null;
  },
) => invoke<DbPageResult>("db_table_data", { sessionId, ...args });

export interface DbColumnChange {
  column: string;
  value: unknown;
}

export interface DbRowUpdate {
  /** Primary key values aligned with `DbPageResult.primaryKeys`. */
  key: unknown[];
  changes: DbColumnChange[];
}

export interface DbSaveResult {
  updatedRows: number;
  updatedCells: number;
  deletedRows: number;
  elapsedMs: number;
}

export const dbTableSave = (
  sessionId: string,
  args: {
    schema: string;
    table: string;
    updates: DbRowUpdate[];
    deletes: unknown[][];
    allowWrite: boolean;
  },
) => invoke<DbSaveResult>("db_table_save", { sessionId, ...args });

export const dbExecute = (
  sessionId: string,
  args: {
    queryId: string;
    sql: string;
    maxRows?: number;
    timeoutMs?: number;
    allowWrite?: boolean;
  },
) => invoke<QueryResult>("db_execute", { sessionId, ...args });

export const dbCancelQuery = (queryId: string) => invoke<void>("db_cancel_query", { queryId });

export const dbHistoryLoad = () => invoke<QueryHistoryEntry[]>("db_history_load");

export const dbHistorySave = (entries: QueryHistoryEntry[]) =>
  invoke<void>("db_history_save", { entries });

export const dbScanLocalConnections = () =>
  invoke<ImportScanResult>("db_scan_local_connections");

export function newConnectionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
