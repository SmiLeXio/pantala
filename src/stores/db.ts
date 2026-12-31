import { create } from "zustand";

import {
  dbCancelQuery,
  dbConnectionDelete,
  dbConnectionSave,
  dbConnectionsLoad,
  dbDisconnect,
  dbExecute,
  dbHistoryLoad,
  dbHistorySave,
  dbListColumns,
  dbListDatabases,
  dbListIndexes,
  dbListTables,
  dbOpenSession,
  dbTableData,
  dbTableSave,
  dbTestConnection,
  newConnectionId,
  type DbColumnInfo,
  type DbColumnChange,
  type DbConnection,
  type DbConnectionInput,
  type DbIndexInfo,
  type DbPageResult,
  type DbRowUpdate,
  type DbSaveResult,
  type DbSessionInfo,
  type DbTableInfo,
  type DbTestResult,
  type ImportCandidate,
  type QueryHistoryEntry,
  type QueryResult,
} from "../lib/db";
import { cellRawText, classifySql, type SqlStatement } from "../lib/dbSql";
import { notify } from "../lib/notify";
import { formatError } from "../lib/tauri";
import { useWorkspace } from "./workspace";

export interface LoadState<T> {
  status: "idle" | "loading" | "ok" | "error";
  data: T;
  error: string | null;
}

export const idleState = <T,>(data: T): LoadState<T> => ({ status: "idle", data, error: null });

export const sessionKey = (connectionId: string, database?: string | null) =>
  `${connectionId}::${database ?? ""}`;
export const dbTablesKey = (connectionId: string, database: string) =>
  `${connectionId}::${database}`;
export const tableMetaKey = (
  connectionId: string,
  database: string,
  schema: string,
  table: string,
) => `${connectionId}::${database}::${schema}.${table}`;
export const connExpandKey = (connectionId: string) => `conn:${connectionId}`;
export const dbExpandKey = (connectionId: string, database: string) =>
  `db:${connectionId}::${database}`;
export const tableExpandKey = (
  connectionId: string,
  database: string,
  schema: string,
  table: string,
) => `table:${connectionId}::${database}::${schema}.${table}`;

export interface DbResultEntry {
  id: string;
  sql: string;
  line: number;
  ok: boolean;
  result: QueryResult | null;
  error: string | null;
  code: string | null;
  elapsedMs: number;
}

export interface SqlDbTab {
  id: string;
  kind: "sql";
  title: string;
  connectionId: string;
  sql: string;
  results: DbResultEntry[];
  activeResult: number;
  running: boolean;
  queryId: string | null;
  cancelled: boolean;
}

export interface PendingCellEdit {
  row: number;
  col: number;
  value: unknown;
}

export const cellEditKey = (row: number, col: number) => `${row}:${col}`;

/** True when an edited value is equivalent to the value loaded from the database. */
export function sameCellValue(original: unknown, value: unknown): boolean {
  if (value === null || original === null) return value === original;
  return cellRawText(value) === cellRawText(original);
}

export interface DataDbTab {
  id: string;
  kind: "data";
  title: string;
  connectionId: string;
  database: string;
  schema: string;
  table: string;
  page: number;
  pageSize: number;
  orderBy: string | null;
  orderDir: "asc" | "desc";
  filterColumn: string | null;
  filterValue: string;
  data: DbPageResult | null;
  loading: boolean;
  error: string | null;
  /** Pending cell edits keyed by `${row}:${col}`; cleared on save/reload. */
  edits: Record<string, PendingCellEdit>;
  /** Row indexes marked for deletion; applied on save. */
  deletedRows: number[];
  saving: boolean;
}

export interface StructureDbTab {
  id: string;
  kind: "structure";
  title: string;
  connectionId: string;
  database: string;
  schema: string;
  table: string;
}

export type DbTab = SqlDbTab | DataDbTab | StructureDbTab;

interface DbStore {
  connections: DbConnection[];
  connectionsLoaded: boolean;
  connectionsLoading: boolean;
  connectionsError: string | null;
  filter: string;
  sessions: Record<string, string>;
  databases: Record<string, LoadState<string[]>>;
  tables: Record<string, LoadState<DbTableInfo[]>>;
  columns: Record<string, LoadState<DbColumnInfo[]>>;
  indexes: Record<string, LoadState<DbIndexInfo[]>>;
  expanded: Record<string, boolean>;
  tabs: DbTab[];
  activeTabId: string | null;
  history: QueryHistoryEntry[];
  historyLoaded: boolean;

  setFilter: (filter: string) => void;
  loadConnections: () => Promise<void>;
  saveConnection: (input: DbConnectionInput) => Promise<DbConnection>;
  deleteConnection: (id: string) => Promise<void>;
  testConnection: (input: DbConnectionInput) => Promise<DbTestResult>;
  importCandidates: (candidates: ImportCandidate[]) => Promise<number>;
  ensureSession: (connectionId: string, database?: string | null) => Promise<DbSessionInfo>;
  disconnectConnection: (connectionId: string) => Promise<void>;
  loadDatabases: (connectionId: string, force?: boolean) => Promise<void>;
  loadTables: (connectionId: string, database: string, force?: boolean) => Promise<void>;
  loadColumns: (
    connectionId: string,
    database: string,
    schema: string,
    table: string,
    force?: boolean,
  ) => Promise<void>;
  loadIndexes: (
    connectionId: string,
    database: string,
    schema: string,
    table: string,
    force?: boolean,
  ) => Promise<void>;
  toggleConnExpand: (connectionId: string) => void;
  toggleDbExpand: (connectionId: string, database: string) => void;
  toggleTableExpand: (connectionId: string, database: string, schema: string, table: string) => void;
  refreshTree: (connectionId: string) => Promise<void>;

  openSqlTab: (connectionId?: string) => void;
  openDataTab: (
    connectionId: string,
    database: string,
    schema: string,
    table: string,
  ) => Promise<void>;
  openStructureTab: (
    connectionId: string,
    database: string,
    schema: string,
    table: string,
  ) => void;
  setActiveDbTab: (id: string) => void;
  closeDbTab: (id: string) => void;
  /** Cancel running queries, disconnect every pool and clear tabs (database module disabled). */
  shutdown: () => Promise<void>;
  returnToFiles: () => void;
  setSqlTabConnection: (tabId: string, connectionId: string) => void;
  setSqlTabSql: (tabId: string, sql: string) => void;
  runSqlStatements: (
    tabId: string,
    statements: SqlStatement[],
    options: { allowWrite: boolean; maxRows: number; timeoutMs: number },
  ) => Promise<void>;
  cancelSql: (tabId: string) => void;
  setSqlActiveResult: (tabId: string, index: number) => void;

  loadTableData: (tabId: string) => Promise<void>;
  setTablePage: (tabId: string, page: number) => void;
  setTableSort: (tabId: string, column: string) => void;
  setTableFilter: (tabId: string, column: string | null, value: string) => void;
  setTableCell: (
    tabId: string,
    row: number,
    col: number,
    value: unknown,
    original: unknown,
  ) => void;
  clearTableCell: (tabId: string, row: number, col: number) => void;
  deleteTableRow: (tabId: string, row: number) => void;
  restoreTableRow: (tabId: string, row: number) => void;
  clearTableEdits: (tabId: string) => void;
  saveTableChanges: (tabId: string, allowWrite: boolean) => Promise<DbSaveResult>;

  loadHistory: () => Promise<void>;
  addHistory: (entry: QueryHistoryEntry) => void;
}

let tabSeq = 0;
function nextTabId(prefix: string): string {
  tabSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${tabSeq}`;
}

let historyTimer: ReturnType<typeof setTimeout> | null = null;

function persistHistorySoon(entries: QueryHistoryEntry[]) {
  if (typeof window === "undefined") return;
  if (historyTimer) clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    historyTimer = null;
    const current = useDbStore?.getState().history ?? entries;
    void dbHistorySave(current).catch(() => {});
  }, 400);
}

function openWorkspace() {
  const ws = useWorkspace.getState();
  if (!ws.dbWorkspaceOpen) ws.setDbWorkspaceOpen(true);
}

function activateWorkspace() {
  openWorkspace();
}

export const useDbStore = create<DbStore>((set, get) => ({
  connections: [],
  connectionsLoaded: false,
  connectionsLoading: false,
  connectionsError: null,
  filter: "",
  sessions: {},
  databases: {},
  tables: {},
  columns: {},
  indexes: {},
  expanded: {},
  tabs: [],
  activeTabId: null,
  history: [],
  historyLoaded: false,

  setFilter(filter) {
    set({ filter });
  },

  async loadConnections() {
    if (get().connectionsLoading) return;
    set({ connectionsLoading: true, connectionsError: null });
    try {
      const connections = await dbConnectionsLoad();
      set({ connections, connectionsLoaded: true, connectionsLoading: false });
    } catch (err) {
      const description = formatError(err);
      set({
        connectionsLoading: false,
        connectionsLoaded: true,
        connectionsError: description,
      });
      notify.error("读取数据库连接失败", { description, key: "db-connections-load" });
    }
  },

  async saveConnection(input) {
    const saved = await dbConnectionSave(input);
    set((s) => {
      const exists = s.connections.some((c) => c.id === saved.id);
      return {
        connections: exists
          ? s.connections.map((c) => (c.id === saved.id ? saved : c))
          : [...s.connections, saved],
        connectionsError: null,
      };
    });
    return saved;
  },

  async deleteConnection(id) {
    await dbConnectionDelete(id);
    await get().disconnectConnection(id).catch(() => {});
    set((s) => {
      const tabs = s.tabs.filter((t) => t.connectionId !== id);
      const activeTabId = tabs.some((t) => t.id === s.activeTabId)
        ? s.activeTabId
        : (tabs[tabs.length - 1]?.id ?? null);
      const databases = { ...s.databases };
      delete databases[id];
      return {
        connections: s.connections.filter((c) => c.id !== id),
        tabs,
        activeTabId,
        databases,
      };
    });
    if (!useDbStore.getState().tabs.length) {
      useWorkspace.getState().setDbWorkspaceOpen(false);
    }
  },

  async testConnection(input) {
    return dbTestConnection(input);
  },

  async importCandidates(candidates) {
    let imported = 0;
    for (const candidate of candidates) {
      const id = newConnectionId();
      try {
        await get().saveConnection({
          id,
          name: candidate.name,
          kind: candidate.kind,
          host: candidate.host,
          port: candidate.port,
          database: candidate.database,
          user: candidate.user,
          ssl: candidate.ssl,
          sslCaPath: candidate.sslCaPath,
          filePath: candidate.filePath,
          readOnly: false,
          color: null,
          note: candidate.sourcePath ? `导入自 ${candidate.sourcePath}` : null,
          source: candidate.source,
        });
        imported += 1;
      } catch {
        // Keep going: one malformed candidate should not abort the batch.
      }
    }
    return imported;
  },

  async ensureSession(connectionId, database) {
    // Ask the backend to resolve the pool for this (connection, database) pair. It reuses
    // an existing live session or transparently reconnects if the idle pool was reaped.
    const info = await dbOpenSession(connectionId, database ?? null);
    set((s) => ({
      sessions: { ...s.sessions, [sessionKey(connectionId, database ?? info.database)]: info.sessionId },
    }));
    return info;
  },

  async disconnectConnection(connectionId) {
    const prefix = `${connectionId}::`;
    const entries = Object.entries(get().sessions).filter(([key]) => key.startsWith(prefix));
    await Promise.all(entries.map(([, id]) => dbDisconnect(id).catch(() => {})));
    set((s) => {
      const sessions: Record<string, string> = {};
      for (const [key, id] of Object.entries(s.sessions)) {
        if (!key.startsWith(prefix)) sessions[key] = id;
      }
      const databases = { ...s.databases };
      const tables = { ...s.tables };
      const columns = { ...s.columns };
      const indexes = { ...s.indexes };
      delete databases[connectionId];
      for (const key of Object.keys(tables)) if (key.startsWith(prefix)) delete tables[key];
      for (const key of Object.keys(columns)) if (key.startsWith(prefix)) delete columns[key];
      for (const key of Object.keys(indexes)) if (key.startsWith(prefix)) delete indexes[key];
      return { sessions, databases, tables, columns, indexes };
    });
  },

  async loadDatabases(connectionId, force = false) {
    const existing = get().databases[connectionId];
    if (!force && (existing?.status === "loading" || existing?.status === "ok")) return;
    set((s) => ({
      databases: {
        ...s.databases,
        [connectionId]: { status: "loading", data: existing?.data ?? [], error: null },
      },
    }));
    try {
      const info = await get().ensureSession(connectionId, null);
      // If a session came back with a concrete database (SQLite "main"), share its id
      // under the database-specific key so expanding the database reuses the pool.
      const databases = await dbListDatabases(info.sessionId);
      set((s) => {
        const sessions = { ...s.sessions };
        if (info.database) sessions[sessionKey(connectionId, info.database)] = info.sessionId;
        return {
          sessions,
          databases: {
            ...s.databases,
            [connectionId]: { status: "ok", data: databases, error: null },
          },
        };
      });
    } catch (err) {
      const description = formatError(err);
      set((s) => ({
        databases: {
          ...s.databases,
          [connectionId]: {
            status: "error",
            data: existing?.data ?? [],
            error: description,
          },
        },
      }));
      notify.error("读取数据库失败", {
        description,
        key: `db-databases-${connectionId}`,
      });
    }
  },

  async loadTables(connectionId, database, force = false) {
    const key = dbTablesKey(connectionId, database);
    const existing = get().tables[key];
    if (!force && (existing?.status === "loading" || existing?.status === "ok")) return;
    set((s) => ({
      tables: {
        ...s.tables,
        [key]: { status: "loading", data: existing?.data ?? [], error: null },
      },
    }));
    try {
      const info = await get().ensureSession(connectionId, database);
      const tables = await dbListTables(info.sessionId);
      set((s) => ({
        tables: {
          ...s.tables,
          [key]: { status: "ok", data: tables, error: null },
        },
      }));
    } catch (err) {
      const description = formatError(err);
      set((s) => ({
        tables: {
          ...s.tables,
          [key]: {
            status: "error",
            data: existing?.data ?? [],
            error: description,
          },
        },
      }));
      notify.error("读取数据表失败", {
        description,
        key: `db-tables-${key}`,
      });
    }
  },

  async loadColumns(connectionId, database, schema, table, force = false) {
    const key = tableMetaKey(connectionId, database, schema, table);
    const existing = get().columns[key];
    if (!force && (existing?.status === "loading" || existing?.status === "ok")) return;
    set((s) => ({
      columns: {
        ...s.columns,
        [key]: { status: "loading", data: existing?.data ?? [], error: null },
      },
    }));
    try {
      const info = await get().ensureSession(connectionId, database);
      const columns = await dbListColumns(info.sessionId, schema, table);
      set((s) => ({
        columns: {
          ...s.columns,
          [key]: { status: "ok", data: columns, error: null },
        },
      }));
    } catch (err) {
      const description = formatError(err);
      set((s) => ({
        columns: {
          ...s.columns,
          [key]: { status: "error", data: existing?.data ?? [], error: description },
        },
      }));
      notify.error("读取列信息失败", { description, key: `db-columns-${key}` });
    }
  },

  async loadIndexes(connectionId, database, schema, table, force = false) {
    const key = tableMetaKey(connectionId, database, schema, table);
    const existing = get().indexes[key];
    if (!force && (existing?.status === "loading" || existing?.status === "ok")) return;
    set((s) => ({
      indexes: {
        ...s.indexes,
        [key]: { status: "loading", data: existing?.data ?? [], error: null },
      },
    }));
    try {
      const info = await get().ensureSession(connectionId, database);
      const indexes = await dbListIndexes(info.sessionId, schema, table);
      set((s) => ({
        indexes: {
          ...s.indexes,
          [key]: { status: "ok", data: indexes, error: null },
        },
      }));
    } catch (err) {
      const description = formatError(err);
      set((s) => ({
        indexes: {
          ...s.indexes,
          [key]: {
            status: "error",
            data: existing?.data ?? [],
            error: description,
          },
        },
      }));
      notify.error("读取索引信息失败", { description, key: `db-indexes-${key}` });
    }
  },

  toggleConnExpand(connectionId) {
    const key = connExpandKey(connectionId);
    const next = !get().expanded[key];
    set((s) => ({ expanded: { ...s.expanded, [key]: next } }));
    if (next) void get().loadDatabases(connectionId);
  },

  toggleDbExpand(connectionId, database) {
    const key = dbExpandKey(connectionId, database);
    const next = !get().expanded[key];
    set((s) => ({ expanded: { ...s.expanded, [key]: next } }));
    if (next) void get().loadTables(connectionId, database);
  },

  toggleTableExpand(connectionId, database, schema, table) {
    const key = tableExpandKey(connectionId, database, schema, table);
    const next = !get().expanded[key];
    set((s) => ({ expanded: { ...s.expanded, [key]: next } }));
    if (next) {
      void get().loadColumns(connectionId, database, schema, table);
      void get().loadIndexes(connectionId, database, schema, table);
    }
  },

  async refreshTree(connectionId) {
    const expanded = get().expanded;
    set((s) => {
      const databases = { ...s.databases };
      const tables = { ...s.tables };
      const columns = { ...s.columns };
      const indexes = { ...s.indexes };
      delete databases[connectionId];
      const prefix = `${connectionId}::`;
      for (const key of Object.keys(tables)) if (key.startsWith(prefix)) delete tables[key];
      for (const key of Object.keys(columns)) if (key.startsWith(prefix)) delete columns[key];
      for (const key of Object.keys(indexes)) if (key.startsWith(prefix)) delete indexes[key];
      return { databases, tables, columns, indexes };
    });
    await get().loadDatabases(connectionId, true);
    if (!expanded[connExpandKey(connectionId)]) return;
    const dbs = Object.keys(expanded).filter((k) => k.startsWith("db:") && k.startsWith(`db:${connectionId}::`));
    await Promise.all(
      dbs.map((k) => {
        const database = k.slice(`db:${connectionId}::`.length);
        return get().loadTables(connectionId, database, true);
      }),
    );
    const tablesToReload = Object.keys(expanded).filter(
      (k) => k.startsWith("table:") && k.startsWith(`table:${connectionId}::`) && expanded[k],
    );
    for (const k of tablesToReload) {
      const rest = k.slice(`table:${connectionId}::`.length);
      const sep = rest.indexOf("::");
      if (sep < 0) continue;
      const database = rest.slice(0, sep);
      const tail = rest.slice(sep + 2);
      const dot = tail.indexOf(".");
      if (dot < 0) continue;
      const schema = tail.slice(0, dot);
      const table = tail.slice(dot + 1);
      void get().loadColumns(connectionId, database, schema, table, true);
      void get().loadIndexes(connectionId, database, schema, table, true);
    }
  },

  openSqlTab(connectionId) {
    const state = get();
    const connId = connectionId ?? state.connections[0]?.id ?? "";
    const count = state.tabs.filter((t) => t.kind === "sql").length + 1;
    const tab: SqlDbTab = {
      id: nextTabId("sql"),
      kind: "sql",
      title: `SQL ${count}`,
      connectionId: connId,
      sql: "",
      results: [],
      activeResult: -1,
      running: false,
      queryId: null,
      cancelled: false,
    };
    set({ tabs: [...state.tabs, tab], activeTabId: tab.id });
    activateWorkspace();
  },

  async openDataTab(connectionId, database, schema, table) {
    const existing = get().tabs.find(
      (t) =>
        t.kind === "data" &&
        t.connectionId === connectionId &&
        t.database === database &&
        t.schema === schema &&
        t.table === table,
    );
    if (existing) {
      set({ activeTabId: existing.id });
      activateWorkspace();
      return;
    }
    const tab: DataDbTab = {
      id: nextTabId("data"),
      kind: "data",
      title: table,
      connectionId,
      database,
      schema,
      table,
      page: 0,
      pageSize: 200,
      orderBy: null,
      orderDir: "asc",
      filterColumn: null,
      filterValue: "",
      data: null,
      loading: false,
      error: null,
      edits: {},
      deletedRows: [],
      saving: false,
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
    activateWorkspace();
    await get().loadTableData(tab.id);
  },

  openStructureTab(connectionId, database, schema, table) {
    const existing = get().tabs.find(
      (t) =>
        t.kind === "structure" &&
        t.connectionId === connectionId &&
        t.database === database &&
        t.schema === schema &&
        t.table === table,
    );
    if (existing) {
      set({ activeTabId: existing.id });
      activateWorkspace();
      return;
    }
    const tab: StructureDbTab = {
      id: nextTabId("struct"),
      kind: "structure",
      title: `${table} 结构`,
      connectionId,
      database,
      schema,
      table,
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
    activateWorkspace();
  },

  setActiveDbTab(id) {
    set({ activeTabId: id });
    activateWorkspace();
  },

  closeDbTab(id) {
    const state = get();
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    if (tab.kind === "sql" && state.tabs.some((t) => t.id === id)) {
      // Cancel in-flight query when its tab closes.
      const sqlTab = tab as SqlDbTab;
      if (sqlTab.running && sqlTab.queryId) {
        void dbCancelQuery(sqlTab.queryId).catch(() => {});
      }
    }
    const tabs = state.tabs.filter((t) => t.id !== id);
    const sameConnLeft = tabs.some((t) => t.connectionId === tab.connectionId);
    const activeTabId =
      state.activeTabId === id ? (tabs[tabs.length - 1]?.id ?? null) : state.activeTabId;
    set({ tabs, activeTabId });
    if (!sameConnLeft) void get().disconnectConnection(tab.connectionId).catch(() => {});
    if (tabs.length === 0) {
      useWorkspace.getState().setDbWorkspaceOpen(false);
    }
  },

  async shutdown() {
    const state = get();
    for (const tab of state.tabs) {
      if (tab.kind === "sql" && tab.running && tab.queryId) {
        void dbCancelQuery(tab.queryId).catch(() => {});
      }
    }
    await Promise.all(
      [...new Set(Object.values(state.sessions))].map((id) => dbDisconnect(id).catch(() => {})),
    );
    set({
      sessions: {},
      databases: {},
      tables: {},
      columns: {},
      indexes: {},
      expanded: {},
      tabs: [],
      activeTabId: null,
    });
    const ws = useWorkspace.getState();
    ws.setDbStatus(null);
    ws.setDbWorkspaceOpen(false);
  },

  returnToFiles() {
    useWorkspace.getState().setDbWorkspaceOpen(false);
  },

  setSqlTabConnection(tabId, connectionId) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "sql"
          ? { ...t, connectionId, results: [], activeResult: -1 }
          : t,
      ),
    }));
  },

  setSqlTabSql(tabId, sql) {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId && t.kind === "sql" ? { ...t, sql } : t)),
    }));
  },

  setSqlActiveResult(tabId, index) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "sql" ? { ...t, activeResult: index } : t,
      ),
    }));
  },

  async runSqlStatements(tabId, statements, options) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "sql" || tab.running) return;
    if (!tab.connectionId) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "sql"
            ? {
                ...t,
                results: [
                  {
                    id: nextTabId("res"),
                    sql: statements[0]?.sql ?? "",
                    line: statements[0]?.line ?? 1,
                    ok: false,
                    result: null,
                    error: "请先选择数据库连接",
                    code: "DB.NO_CONNECTION",
                    elapsedMs: 0,
                  },
                ],
                activeResult: 0,
              }
            : t,
        ),
      }));
      return;
    }
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "sql"
          ? { ...t, results: [], activeResult: -1, running: true, queryId: null, cancelled: false }
          : t,
      ),
    }));

    const pushResult = (entry: DbResultEntry) => {
      if (!get().tabs.some((t) => t.id === tabId)) return;
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== tabId || t.kind !== "sql") return t;
          const results = [...t.results, entry];
          return { ...t, results, activeResult: results.length - 1 };
        }),
      }));
    };

    try {
      const info = await get().ensureSession(
        tab.connectionId,
        // SQL tabs can target the connection's default database; backend reuse/session picks it.
        null,
      );
      for (const stmt of statements) {
        const current = get().tabs.find((t) => t.id === tabId) as SqlDbTab | undefined;
        if (!current || current.cancelled) break;
        const write = classifySql(stmt.sql).write;
        if (write && !options.allowWrite) {
          const entry: DbResultEntry = {
            id: nextTabId("res"),
            sql: stmt.sql,
            line: stmt.line,
            ok: false,
            result: null,
            error: "只读模式已开启：拒绝执行写操作。可在设置中开启「允许数据库写操作」并取消连接的只读模式后重试。",
            code: "DB.READ_ONLY",
            elapsedMs: 0,
          };
          pushResult(entry);
          notify.error("查询失败", {
            description: entry.error ?? undefined,
            key: "db-sql",
          });
          get().addHistory({
            id: nextTabId("hist"),
            connectionId: tab.connectionId,
            sql: stmt.sql,
            executedAt: Date.now(),
            elapsedMs: 0,
            ok: false,
            rowCount: null,
            error: entry.error,
          });
          continue;
        }
        const queryId = nextTabId("q");
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id === tabId && t.kind === "sql" ? { ...t, queryId } : t,
          ),
        }));
        try {
          const result = await dbExecute(info.sessionId, {
            queryId,
            sql: stmt.sql,
            maxRows: options.maxRows,
            timeoutMs: options.timeoutMs,
            allowWrite: options.allowWrite,
          });
          const entry: DbResultEntry = {
            id: nextTabId("res"),
            sql: stmt.sql,
            line: stmt.line,
            ok: true,
            result,
            error: null,
            code: null,
            elapsedMs: result.elapsedMs,
          };
          pushResult(entry);
          get().addHistory({
            id: nextTabId("hist"),
            connectionId: tab.connectionId,
            sql: stmt.sql,
            executedAt: Date.now(),
            elapsedMs: result.elapsedMs,
            ok: true,
            rowCount: result.kind === "rows" ? result.rowCount : null,
            error: null,
          });
        } catch (err) {
          const appErr = err as { code?: string; message?: string; detail?: string | null };
          const code = appErr?.code ?? "DB.ERROR";
          const message = formatError(err);
          const cancelled = code === "DB.CANCELLED";
          const entry: DbResultEntry = {
            id: nextTabId("res"),
            sql: stmt.sql,
            line: stmt.line,
            ok: false,
            result: null,
            error: message,
            code,
            elapsedMs: 0,
          };
          pushResult(entry);
          if (!cancelled) {
            notify.error("查询失败", {
              description: message,
              detail: typeof appErr?.detail === "string" && appErr.detail ? appErr.detail : undefined,
              key: "db-sql",
            });
          }
          get().addHistory({
            id: nextTabId("hist"),
            connectionId: tab.connectionId,
            sql: stmt.sql,
            executedAt: Date.now(),
            elapsedMs: 0,
            ok: false,
            rowCount: null,
            error: message,
          });
          if (cancelled) {
            set((s) => ({
              tabs: s.tabs.map((t) =>
                t.id === tabId && t.kind === "sql" ? { ...t, cancelled: true } : t,
              ),
            }));
            break;
          }
        }
      }
    } catch (err) {
      const description = formatError(err);
      pushResult({
        id: nextTabId("res"),
        sql: statements[0]?.sql ?? "",
        line: statements[0]?.line ?? 1,
        ok: false,
        result: null,
        error: description,
        code: (err as { code?: string })?.code ?? "DB.ERROR",
        elapsedMs: 0,
      });
      notify.error("查询失败", {
        description,
        detail: typeof (err as { detail?: unknown })?.detail === "string"
          ? (err as { detail: string }).detail
          : undefined,
        key: "db-sql",
      });
    } finally {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "sql"
            ? { ...t, running: false, queryId: null }
            : t,
        ),
      }));
    }
  },

  cancelSql(tabId) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "sql" || !tab.running) return;
    const queryId = tab.queryId;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "sql" ? { ...t, cancelled: true } : t,
      ),
    }));
    if (queryId) void dbCancelQuery(queryId).catch(() => {});
  },

  async loadTableData(tabId) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data") return;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" ? { ...t, loading: true, error: null } : t,
      ),
    }));
    try {
      const info = await get().ensureSession(tab.connectionId, tab.database);
      const data = await dbTableData(info.sessionId, {
        schema: tab.schema,
        table: tab.table,
        limit: tab.pageSize,
        offset: tab.page * tab.pageSize,
        orderBy: tab.orderBy,
        orderDir: tab.orderBy ? tab.orderDir : null,
        filterColumn: tab.filterColumn,
        filterValue: tab.filterValue || null,
      });
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "data"
            ? { ...t, data, loading: false, error: null, edits: {}, deletedRows: [] }
            : t,
        ),
      }));
    } catch (err) {
      const description = formatError(err);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "data"
            ? { ...t, loading: false, error: description }
            : t,
        ),
      }));
      notify.error("读取表数据失败", {
        description,
        detail: `${tab.schema}.${tab.table}`,
        key: `db-data-${tab.schema}.${tab.table}`,
      });
    }
  },

  setTablePage(tabId, page) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data" || page < 0) return;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" ? { ...t, page: Math.max(0, page) } : t,
      ),
    }));
    void get().loadTableData(tabId);
  },

  setTableSort(tabId, column) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data") return;
    let orderBy: string | null = column;
    let orderDir: "asc" | "desc" = "asc";
    if (tab.orderBy === column) {
      if (tab.orderDir === "asc") orderDir = "desc";
      else {
        orderBy = null;
        orderDir = "asc";
      }
    }
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" ? { ...t, orderBy, orderDir, page: 0 } : t,
      ),
    }));
    void get().loadTableData(tabId);
  },

  setTableFilter(tabId, column, value) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data") return;
    const filterValue = value.trim();
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data"
          ? {
              ...t,
              filterColumn: filterValue ? column : null,
              filterValue,
              page: 0,
            }
          : t,
      ),
    }));
    void get().loadTableData(tabId);
  },

  setTableCell(tabId, row, col, value, original) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data" || tab.saving) return;
    if (tab.deletedRows.includes(row)) return;
    const key = cellEditKey(row, col);
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId || t.kind !== "data") return t;
        const edits = { ...t.edits };
        if (sameCellValue(original, value)) delete edits[key];
        else edits[key] = { row, col, value };
        return { ...t, edits };
      }),
    }));
  },

  clearTableCell(tabId, row, col) {
    const key = cellEditKey(row, col);
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId || t.kind !== "data" || !(key in t.edits)) return t;
        const edits = { ...t.edits };
        delete edits[key];
        return { ...t, edits };
      }),
    }));
  },

  deleteTableRow(tabId, row) {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId || t.kind !== "data" || t.saving) return t;
        if (t.deletedRows.includes(row)) return t;
        const edits: Record<string, PendingCellEdit> = {};
        for (const [key, edit] of Object.entries(t.edits)) {
          if (edit.row !== row) edits[key] = edit;
        }
        return { ...t, edits, deletedRows: [...t.deletedRows, row].sort((a, b) => a - b) };
      }),
    }));
  },

  restoreTableRow(tabId, row) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" && t.deletedRows.includes(row)
          ? { ...t, deletedRows: t.deletedRows.filter((r) => r !== row) }
          : t,
      ),
    }));
  },

  clearTableEdits(tabId) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" && !t.saving
          ? { ...t, edits: {}, deletedRows: [] }
          : t,
      ),
    }));
  },

  async saveTableChanges(tabId, allowWrite) {
    const tab = get().tabs.find((t) => t.id === tabId) as DataDbTab | undefined;
    if (!tab || tab.kind !== "data") throw new Error("数据标签不存在");
    if (tab.saving) throw new Error("正在保存中");
    const data = tab.data;
    if (!data) throw new Error("表数据尚未加载");
    if (data.primaryKeys.length === 0) throw new Error("该表没有主键，无法安全编辑或删除行");

    const pkIndexes = data.primaryKeys.map((pk) => {
      const idx = data.columns.findIndex((c) => c.name === pk);
      if (idx < 0) throw new Error(`无法定位主键列：${pk}`);
      return idx;
    });
    const rowKey = (row: number): unknown[] => {
      const values = data.rows[row];
      if (!values) throw new Error("行数据已变化，请刷新后重试");
      return pkIndexes.map((idx) => values[idx]);
    };

    const deleted = new Set(tab.deletedRows);
    const grouped = new Map<number, DbColumnChange[]>();
    for (const edit of Object.values(tab.edits)) {
      if (deleted.has(edit.row)) continue;
      const column = data.columns[edit.col];
      if (!column || !data.rows[edit.row]) continue;
      const changes = grouped.get(edit.row) ?? [];
      changes.push({ column: column.name, value: edit.value });
      grouped.set(edit.row, changes);
    }
    const updates: DbRowUpdate[] = [...grouped.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([row, changes]) => ({ key: rowKey(row), changes }));
    const deletes = [...tab.deletedRows].sort((a, b) => a - b).map((row) => rowKey(row));
    if (updates.length === 0 && deletes.length === 0) {
      return { updatedRows: 0, updatedCells: 0, deletedRows: 0, elapsedMs: 0 };
    }

    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId && t.kind === "data" ? { ...t, saving: true, error: null } : t,
      ),
    }));
    try {
      const info = await get().ensureSession(tab.connectionId, tab.database);
      const result = await dbTableSave(info.sessionId, {
        schema: tab.schema,
        table: tab.table,
        updates,
        deletes,
        allowWrite,
      });
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "data"
            ? { ...t, edits: {}, deletedRows: [], saving: false, error: null }
            : t,
        ),
      }));
      await get().loadTableData(tabId);
      return result;
    } catch (err) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId && t.kind === "data" ? { ...t, saving: false } : t,
        ),
      }));
      throw err;
    }
  },

  async loadHistory() {
    if (get().historyLoaded) return;
    try {
      const history = await dbHistoryLoad();
      set({ history, historyLoaded: true });
    } catch {
      set({ historyLoaded: true });
    }
  },

  addHistory(entry) {
    set((s) => {
      const all = [...s.history, entry];
      // Keep at most 200 entries per connection (oldest trimmed first).
      const perConn: Record<string, number> = {};
      const kept: QueryHistoryEntry[] = [];
      for (let i = all.length - 1; i >= 0; i -= 1) {
        const e = all[i];
        const count = perConn[e.connectionId] ?? 0;
        if (count < 200) {
          perConn[e.connectionId] = count + 1;
          kept.push(e);
        }
      }
      kept.reverse();
      persistHistorySoon(kept);
      return { history: kept };
    });
  },
}));
