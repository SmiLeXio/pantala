import { useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  CommandLineIcon,
  Database01Icon,
  DatabaseImportIcon,
  DatabaseSettingIcon,
  Delete02Icon,
  Download01Icon,
  Edit02Icon,
  Key01Icon,
  Refresh01Icon,
  Search01Icon,
  Table01Icon,
  TestTube01Icon,
  ViewIcon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { dbTableData, type DbConnection, type DbTableInfo } from "../../lib/db";
import { toCsv, toJson } from "../../lib/dbSql";
import { notify } from "../../lib/notify";
import { formatError, writeFileAtomic } from "../../lib/tauri";
import {
  dbTablesKey,
  dbExpandKey,
  tableExpandKey,
  tableMetaKey,
  useDbStore,
  type DataDbTab,
  type LoadState,
} from "../../stores/db";
import { ConnectionForm } from "./ConnectionForm";
import { DbKindBadge, DbReadOnlyIcon } from "./DbKindBadge";
import { ImportDialog, type ImportSummary } from "./ImportDialog";
import { connectionTarget, formatBytes, kindShort, sourceLabel } from "./dbUi";

function TableRow({
  connId,
  database,
  table,
  query,
  onOpenData,
  onOpenStructure,
  onExport,
}: {
  connId: string;
  database: string;
  table: DbTableInfo;
  query: string;
  onOpenData: (t: DbTableInfo) => void;
  onOpenStructure: (t: DbTableInfo) => void;
  onExport: (t: DbTableInfo, format: "csv" | "json") => void;
}) {
  const expandedMap = useDbStore((s) => s.expanded);
  const columns = useDbStore((s) => s.columns[tableMetaKey(connId, database, table.schema, table.name)]);
  const indexes = useDbStore((s) => s.indexes[tableMetaKey(connId, database, table.schema, table.name)]);
  const toggleTableExpand = useDbStore((s) => s.toggleTableExpand);
  const loadColumns = useDbStore((s) => s.loadColumns);
  const loadIndexes = useDbStore((s) => s.loadIndexes);
  const expandKey = tableExpandKey(connId, database, table.schema, table.name);
  const open = !!expandedMap[expandKey];
  const q = query.trim().toLowerCase();
  const columnList = columns?.data ?? [];
  const indexList = indexes?.data ?? [];
  const columnMatches = columnList.map((c) => c.name.toLowerCase().includes(q));
  const indexMatches = indexList.map((i) => i.name.toLowerCase().includes(q));
  const tableMatches =
    !q ||
    table.name.toLowerCase().includes(q) ||
    (table.kind === "view" && "view".includes(q)) ||
    columnMatches.some(Boolean) ||
    indexMatches.some(Boolean);
  if (!tableMatches) return null;

  const showColumns = columnList.filter((_, i) => !q || columnMatches[i]);
  const showIndexes = indexList.filter((_, i) => !q || indexMatches[i]);

  const sizeText = formatBytes(table.sizeBytes);

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const close = () => setMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  return (
    <div data-testid="db-table-item">
      <div
        className={`group relative flex items-center gap-1 rounded px-1 py-1 hover:bg-panel-2/70 ${
          menu ? "bg-panel-2/70" : ""
        }`}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const menuW = 184;
          const menuH = 154;
          setMenu({
            x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
            y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8)),
          });
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          onOpenData(table);
        }}
      >
        <button
          type="button"
          aria-label={open ? "收起表" : "展开表"}
          aria-expanded={open}
          data-testid="db-table-toggle"
          onClick={() => toggleTableExpand(connId, database, table.schema, table.name)}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:text-ink"
        >
          <UiIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} />
        </button>
        <UiIcon
          icon={table.kind === "view" ? ViewIcon : Table01Icon}
          size={13}
          className="shrink-0 text-muted/80"
        />
        <span
          data-testid="db-table-name"
          title={`${table.schema}.${table.name}${table.kind === "view" ? "（视图）" : ""}`}
          className="min-w-0 flex-1 truncate text-left text-[12px] text-ink"
        >
          {table.name}
        </span>
        <div className="ml-auto flex shrink-0 items-center justify-end">
          {sizeText && (
            <span
              data-testid="db-table-meta"
              title={`存储占用 ${sizeText}`}
              className="db-table-size shrink-0 text-[10px] whitespace-nowrap text-muted/65 group-hover:hidden group-focus-within:hidden"
            >
              {sizeText}
            </span>
          )}
          <div className="flex max-w-0 items-center gap-0.5 overflow-hidden opacity-0 transition-all duration-150 group-hover:max-w-12 group-hover:opacity-100 group-focus-within:max-w-12 group-focus-within:opacity-100">
            <button
              type="button"
              aria-label={`查看表数据 ${table.name}`}
              title="查看表数据（双击行）"
              data-testid="db-open-data"
              onClick={(e) => {
                e.stopPropagation();
                onOpenData(table);
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
            >
              <UiIcon icon={Table01Icon} size={12} />
            </button>
            <button
              type="button"
              aria-label={`查看表结构 ${table.name}`}
              title="查看表结构（列 / 索引）"
              data-testid="db-open-structure"
              onClick={(e) => {
                e.stopPropagation();
                onOpenStructure(table);
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
            >
              <UiIcon icon={DatabaseSettingIcon} size={12} />
            </button>
          </div>
        </div>
      </div>
      {open && (
        <div
          className="mt-0.5 ml-4 border-l border-line pl-2 pb-1"
          data-testid="db-table-details"
        >
          {(columns?.status === "loading" || indexes?.status === "loading") && (
            <div className="py-0.5 pl-1 text-[10px] text-muted">正在加载列与索引…</div>
          )}
          {(columns?.status === "error" || indexes?.status === "error") && (
            <div className="py-0.5 pl-1 text-[10px] text-muted">
              读取列或索引失败，
              <button
                type="button"
                onClick={() => {
                  void loadColumns(connId, database, table.schema, table.name, true);
                  void loadIndexes(connId, database, table.schema, table.name, true);
                }}
                className="underline hover:text-ink"
              >
                重试
              </button>
            </div>
          )}
          {showColumns.map((col) => (
            <div
              key={`c-${col.name}`}
              data-testid="db-tree-column"
              className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-panel-2/50"
            >
              {col.primaryKey ? (
                <UiIcon icon={Key01Icon} size={10} className="shrink-0 text-amber-400" />
              ) : (
                <span className="h-1 w-1 shrink-0 rounded-full bg-muted/40" />
              )}
              <span className="truncate text-ink">{col.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted/70">
                {col.dataType}
              </span>
            </div>
          ))}
          {showIndexes.map((idx) => (
            <div
              key={`i-${idx.name}`}
              data-testid="db-tree-index"
              className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-panel-2/50"
            >
              <UiIcon icon={Key01Icon} size={10} className="shrink-0 text-sky-400/80" />
              <span className="truncate text-muted">{idx.name}</span>
              <span className="min-w-0 flex-1 truncate text-[10px] text-muted/60">
                {idx.unique ? "唯一" : ""} {idx.columns.join(", ")}
              </span>
            </div>
          ))}
          {columns?.status === "ok" && indexes?.status === "ok" && showColumns.length === 0 && showIndexes.length === 0 && (
            <div className="py-0.5 pl-1 text-[10px] text-muted/70">没有匹配的列或索引</div>
          )}
        </div>
      )}
      {menu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`表操作 ${table.name}`}
          data-testid="db-table-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[97] w-[184px] overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-[12px] shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="db-table-ctx-data"
            onClick={() => {
              setMenu(null);
              onOpenData(table);
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
          >
            <UiIcon icon={Table01Icon} size={13} className="shrink-0 text-muted" />
            查看表数据
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="db-table-ctx-structure"
            onClick={() => {
              setMenu(null);
              onOpenStructure(table);
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
          >
            <UiIcon icon={DatabaseSettingIcon} size={13} className="shrink-0 text-muted" />
            查看表结构
          </button>
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            data-testid="db-table-ctx-export-csv"
            onClick={() => {
              setMenu(null);
              onExport(table, "csv");
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
          >
            <UiIcon icon={Download01Icon} size={13} className="shrink-0 text-muted" />
            导出为 CSV
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="db-table-ctx-export-json"
            onClick={() => {
              setMenu(null);
              onExport(table, "json");
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-ink hover:bg-panel"
          >
            <UiIcon icon={Download01Icon} size={13} className="shrink-0 text-muted" />
            导出为 JSON
          </button>
        </div>
      )}
    </div>
  );
}

function DatabaseNode({
  connId,
  database,
  query,
  onOpenData,
  onOpenStructure,
  onExport,
}: {
  connId: string;
  database: string;
  query: string;
  onOpenData: (database: string, table: DbTableInfo) => void;
  onOpenStructure: (database: string, table: DbTableInfo) => void;
  onExport: (database: string, table: DbTableInfo, format: "csv" | "json") => void;
}) {
  const expandedMap = useDbStore((s) => s.expanded);
  const tablesState = useDbStore((s) => s.tables[dbTablesKey(connId, database)]);
  const columnsMap = useDbStore((s) => s.columns);
  const toggleDbExpand = useDbStore((s) => s.toggleDbExpand);
  const loadTables = useDbStore((s) => s.loadTables);
  const expandKey = dbExpandKey(connId, database);
  const open = !!expandedMap[expandKey];
  const q = query.trim().toLowerCase();
  const tableList = tablesState?.data ?? [];
  const dbMatches = !q || database.toLowerCase().includes(q);
  const loadedColumnNames = tableList.flatMap((t) =>
    (columnsMap[tableMetaKey(connId, database, t.schema, t.name)]?.data ?? []).map((c) => c.name),
  );
  const someTableMatches =
    !q ||
    dbMatches ||
    tableList.some((t) => t.name.toLowerCase().includes(q)) ||
    loadedColumnNames.some((n) => n.toLowerCase().includes(q));
  if (!someTableMatches) return null;
  const showTables = tableList.filter(
    (t) =>
      !q ||
      dbMatches ||
      t.name.toLowerCase().includes(q) ||
      (columnsMap[tableMetaKey(connId, database, t.schema, t.name)]?.data ?? []).some((c) =>
        c.name.toLowerCase().includes(q),
      ),
  );

  return (
    <div data-testid="db-database-row" data-database={database}>
      <div className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-panel-2/70">
        <button
          type="button"
          aria-label={open ? "收起数据库" : "展开数据库"}
          aria-expanded={open}
          data-testid="db-toggle-database"
          onClick={() => toggleDbExpand(connId, database)}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:text-ink"
        >
          <UiIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={11} />
        </button>
        <UiIcon icon={Database01Icon} size={13} className="shrink-0 text-muted/70" />
        <button
          type="button"
          data-testid="db-database-name"
          onClick={() => toggleDbExpand(connId, database)}
          className="min-w-0 flex-1 truncate text-left text-[12px] text-ink"
        >
          {database}
        </button>
      </div>
      {open && (
        <div className="mt-0.5 ml-4 border-l border-line pl-2" data-testid="db-tables">
          {(!tablesState || tablesState.status === "loading") && (
            <div className="py-0.5 pl-1 text-[11px] text-muted">正在读取表与视图…</div>
          )}
          {tablesState?.status === "error" && (
            <div className="py-0.5 pl-1 text-[11px] text-muted">
              加载失败，
              <button
                type="button"
                onClick={() => void loadTables(connId, database, true)}
                className="underline hover:text-ink"
              >
                重试
              </button>
            </div>
          )}
          {tablesState?.status === "ok" && showTables.length === 0 && (
            <div className="py-0.5 pl-1 text-[11px] text-muted/70">
              {tableList.length === 0 ? "没有表或视图" : "没有匹配的表"}
            </div>
          )}
          {showTables.map((table) => (
            <TableRow
              key={`${table.schema}.${table.name}`}
              connId={connId}
              database={database}
              table={table}
              query={query}
              onOpenData={(t) => onOpenData(database, t)}
              onOpenStructure={(t) => onOpenStructure(database, t)}
              onExport={(t, format) => onExport(database, t, format)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function DbSidebar() {
  const connections = useDbStore((s) => s.connections);
  const loaded = useDbStore((s) => s.connectionsLoaded);
  const loading = useDbStore((s) => s.connectionsLoading);
  const connectionsError = useDbStore((s) => s.connectionsError);
  const filter = useDbStore((s) => s.filter);
  const setFilter = useDbStore((s) => s.setFilter);
  const loadConnections = useDbStore((s) => s.loadConnections);
  const deleteConnection = useDbStore((s) => s.deleteConnection);
  const testConnection = useDbStore((s) => s.testConnection);
  const expanded = useDbStore((s) => s.expanded);
  const databases = useDbStore((s) => s.databases);
  const tablesMap = useDbStore((s) => s.tables);
  const columnsMap = useDbStore((s) => s.columns);
  const toggleConnExpand = useDbStore((s) => s.toggleConnExpand);
  const loadDatabases = useDbStore((s) => s.loadDatabases);
  const refreshTree = useDbStore((s) => s.refreshTree);
  const disconnectConnection = useDbStore((s) => s.disconnectConnection);
  const sessions = useDbStore((s) => s.sessions);
  const openStructureTab = useDbStore((s) => s.openStructureTab);
  const openDataTab = useDbStore((s) => s.openDataTab);
  const openSqlTab = useDbStore((s) => s.openSqlTab);

  const [editing, setEditing] = useState<DbConnection | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DbConnection | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) void loadConnections();
  }, [loaded, loadConnections]);

  const query = filter.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!query) return connections;
    return connections.filter((c) => {
      const own = [
        c.name,
        c.host ?? "",
        c.database ?? "",
        c.user ?? "",
        c.filePath ?? "",
        kindShort(c.kind),
        sourceLabel(c.source),
      ]
        .join(" ")
        .toLowerCase();
      if (own.includes(query)) return true;
      const dbs = databases[c.id]?.data ?? [];
      if (dbs.some((d) => d.toLowerCase().includes(query))) return true;
      for (const db of dbs) {
        const state: LoadState<DbTableInfo[]> | undefined = tablesMap[dbTablesKey(c.id, db)];
        for (const t of state?.data ?? []) {
          if (t.name.toLowerCase().includes(query)) return true;
          const cols = columnsMap[tableMetaKey(c.id, db, t.schema, t.name)]?.data ?? [];
          if (cols.some((col) => col.name.toLowerCase().includes(query))) return true;
        }
      }
      return false;
    });
  }, [connections, query, databases, tablesMap, columnsMap]);

  const handleTest = async (conn: DbConnection) => {
    setTestingId(conn.id);
    try {
      const result = await testConnection({
        id: conn.id,
        name: conn.name,
        kind: conn.kind,
        host: conn.host,
        port: conn.port,
        database: conn.database,
        user: conn.user,
        ssl: conn.ssl,
        sslCaPath: conn.sslCaPath,
        filePath: conn.filePath,
        readOnly: conn.readOnly,
        color: conn.color,
        note: conn.note,
        source: conn.source,
      });
      if (result.ok) {
        notify.success(`${conn.name} 连接成功`, {
          description: `${result.serverVersion ? `${result.serverVersion} · ` : ""}${result.elapsedMs} ms`,
          key: `db-test-${conn.id}`,
        });
      } else {
        notify.error(`${conn.name} 连接失败`, {
          description: result.message,
          detail: `${conn.kind} · ${conn.host ?? ""}${conn.port ? `:${conn.port}` : ""}${conn.database ? ` / ${conn.database}` : ""} · ${result.elapsedMs} ms`,
          key: `db-test-${conn.id}`,
        });
      }
    } catch (err) {
      notify.error(`${conn.name} 连接失败`, {
        description: formatError(err),
        key: `db-test-${conn.id}`,
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleRefresh = async () => {
    try {
      await loadConnections();
      for (const conn of connections) {
        if (expanded[`conn:${conn.id}`]) await refreshTree(conn.id);
      }
    } catch (err) {
      notify.error("刷新数据库连接失败", {
        description: formatError(err),
        key: "db-refresh",
      });
    }
  };

  const isConnected = (connId: string) =>
    Object.keys(sessions).some((key) => key.startsWith(`${connId}::`));

  const handleOpenStructure = (connId: string, database: string, table: DbTableInfo) => {
    openStructureTab(connId, database, table.schema, table.name);
  };

  const handleOpenData = (connId: string, database: string, table: DbTableInfo) => {
    void openDataTab(connId, database, table.schema, table.name).catch((err) =>
      notify.error("打开表数据失败", {
        description: formatError(err),
        detail: `${table.schema}.${table.name}`,
        key: `db-open-data-${table.schema}.${table.name}`,
      }),
    );
  };

  const handleExportTable = async (
    connId: string,
    database: string,
    table: DbTableInfo,
    format: "csv" | "json",
  ) => {
    try {
      const state = useDbStore.getState();
      const existingTab = state.tabs.find(
        (t): t is DataDbTab =>
          t.kind === "data" &&
          t.connectionId === connId &&
          t.database === database &&
          t.schema === table.schema &&
          t.table === table.name,
      );
      let data = existingTab?.data ?? null;
      if (!data) {
        const info = await state.ensureSession(connId, database);
        data = await dbTableData(info.sessionId, {
          schema: table.schema,
          table: table.name,
          limit: 5000,
          offset: 0,
          orderBy: null,
          orderDir: null,
          filterColumn: null,
          filterValue: null,
        });
      }
      const path = await save({
        title: `导出 ${table.name} 为 ${format.toUpperCase()}`,
        defaultPath: `${table.name}.${format}`,
        filters: [
          format === "csv"
            ? { name: "CSV 文件", extensions: ["csv"] }
            : { name: "JSON 文件", extensions: ["json"] },
        ],
      });
      if (!path) return;
      const content = format === "csv" ? toCsv(data.columns, data.rows) : toJson(data.columns, data.rows);
      await writeFileAtomic(
        path,
        content,
        format === "csv" ? "utf-8-bom" : "utf-8",
        format === "csv" ? "\r\n" : "\n",
      );
      const note = data.hasMore ? "（表格较大，仅导出前 5000 行）" : "";
      notify.success(`已导出 ${data.rows.length} 行`, {
        description: `${path}${note}`,
        key: `db-export-${table.schema}.${table.name}`,
      });
    } catch (err) {
      notify.error("导出失败", {
        description: formatError(err),
        detail: `${table.schema}.${table.name}`,
        key: `db-export-${table.schema}.${table.name}`,
      });
    }
  };

  const handleExport = (connId: string, database: string, table: DbTableInfo, format: "csv" | "json") => {
    void handleExportTable(connId, database, table, format);
  };

  const handleImported = (summary: ImportSummary) => {
    const failed = summary.total - summary.imported;
    const parts = [`已导入 ${summary.imported} 个连接`];
    if (summary.needsPassword > 0 && summary.imported > 0) {
      parts.push(`${summary.needsPassword} 个需填写密码`);
    }
    if (failed > 0) parts.push(`${failed} 个导入失败`);
    if (summary.imported === 0) {
      notify.error("未能导入任何连接", { description: parts.join("，") });
    } else if (failed > 0) {
      notify.warning("部分连接导入失败", { description: parts.join("，") });
    } else {
      notify.success(parts[0], {
        description: summary.needsPassword > 0 ? `${summary.needsPassword} 个需填写密码` : undefined,
      });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="db-sidebar">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1.5">
          <UiIcon icon={Database01Icon} size={15} className="text-muted" />
          <span className="text-[12px] font-medium text-ink">数据库</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="新建 SQL 查询"
            title="新建 SQL 查询"
            data-testid="db-new-sql"
            disabled={connections.length === 0}
            onClick={() => openSqlTab()}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink disabled:opacity-35"
          >
            <UiIcon icon={CommandLineIcon} size={14} />
          </button>
          <button
            type="button"
            aria-label="从本机工具导入连接"
            title="从 DBeaver / DataGrip / Navicat / HeidiSQL / MySQL Workbench 导入本机连接（只导参数，不含密码）"
            data-testid="db-import-local"
            onClick={() => setImporting(true)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={DatabaseImportIcon} size={14} />
          </button>
          <button
            type="button"
            aria-label="新建连接"
            title="新建连接"
            data-testid="db-new-connection"
            onClick={() => setCreating(true)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Add01Icon} size={15} />
          </button>
          <button
            type="button"
            aria-label="刷新数据库连接"
            title="刷新连接与数据库对象"
            data-testid="db-refresh"
            onClick={() => void handleRefresh()}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Refresh01Icon} size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      <div className="px-3 pb-2">
        <div className="flex h-7 items-center gap-1.5 rounded border border-line bg-bg px-2">
          <UiIcon icon={Search01Icon} size={13} className="shrink-0 text-muted" />
          <input
            aria-label="过滤数据库连接、表与列"
            data-testid="db-connection-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="过滤连接 / 数据库 / 表 / 列…"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-muted/70"
          />
        </div>
      </div>

      <div className="db-tree min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {connectionsError && (
          <div className="mx-1 mt-2 rounded-lg border border-dashed border-line px-3 py-5 text-center">
            <p className="text-[12px] text-muted">读取数据库连接失败</p>
            <button
              type="button"
              onClick={() => void loadConnections()}
              className="mt-2 rounded border border-line px-3 py-1 text-[11px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              重试
            </button>
          </div>
        )}
        {!connectionsError && loaded && connections.length === 0 && (
          <div className="mx-1 mt-2 rounded-lg border border-dashed border-line px-3 py-5 text-center">
            <p className="text-[12px] text-muted">还没有数据库连接</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted/75">
              点击上方 + 新建连接，或从本机已有数据库工具导入。打开连接时才会建立连接池，空闲 5 分钟自动释放。
            </p>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mt-3 rounded bg-accent px-3 py-1 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
            >
              新建连接
            </button>
            <button
              type="button"
              data-testid="db-import-empty-button"
              onClick={() => setImporting(true)}
              className="mt-3 ml-2 rounded border border-line px-3 py-1 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              导入本机连接
            </button>
          </div>
        )}
        {!connectionsError && connections.length > 0 && filtered.length === 0 && (
          <div className="px-2 py-4 text-center text-[11px] text-muted">没有匹配的连接、表或列</div>
        )}

        {filtered.map((conn) => {
          const open = !!expanded[`conn:${conn.id}`];
          const dbState = databases[conn.id];
          const connected = isConnected(conn.id);
          const showAllDbs = !query || dbState?.data?.some((d) => d.toLowerCase().includes(query));
          const dbList = (dbState?.data ?? []).filter((db) => {
            if (!query || showAllDbs) return true;
            if (db.toLowerCase().includes(query)) return true;
            const tables = tablesMap[dbTablesKey(conn.id, db)]?.data ?? [];
            return tables.some(
              (t) =>
                t.name.toLowerCase().includes(query) ||
                (columnsMap[tableMetaKey(conn.id, db, t.schema, t.name)]?.data ?? []).some((c) =>
                  c.name.toLowerCase().includes(query),
                ),
            );
          });
          return (
            <div
              key={conn.id}
              className="mb-0.5"
              data-testid="db-connection-row"
              data-connection-id={conn.id}
            >
              <div
                className={`group relative flex items-center gap-1 rounded-md px-1.5 py-1.5 hover:bg-panel-2/70 ${
                  open ? "bg-panel-2/40" : ""
                }`}
              >
                <button
                  type="button"
                  aria-label={open ? "收起连接" : "展开连接"}
                  aria-expanded={open}
                  data-testid="db-conn-toggle"
                  onClick={() => toggleConnExpand(conn.id)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:text-ink"
                >
                  <UiIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={13} />
                </button>
                <button
                  type="button"
                  data-testid="db-connection-name"
                  title={`${connectionTarget(conn)}${conn.source ? ` · 导入自 ${sourceLabel(conn.source)}` : ""}`}
                  onClick={() => toggleConnExpand(conn.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: conn.color || "var(--color-accent)" }}
                  />
                  <span className="truncate text-[12px] text-ink">{conn.name}</span>
                  {conn.readOnly && (
                    <DbReadOnlyIcon
                      testId="db-conn-readonly-icon"
                      reason="只读连接"
                      className="h-[16px] w-[16px]"
                    />
                  )}
                  {conn.passwordRequired && (
                    <span
                      data-testid="db-needs-password"
                      title="从本机工具导入，密码需重新填写"
                      className="shrink-0 rounded border border-amber-500/50 px-1 text-[9px] leading-[14px] text-amber-400"
                    >
                      需填写密码
                    </span>
                  )}
                </button>
                {connected && (
                  <span
                    title="连接池已打开"
                    data-testid="db-connected-dot"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                  />
                )}
                <div className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 rounded bg-panel-2/95 px-0.5 opacity-0 shadow-sm transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                  <button
                    type="button"
                    aria-label={`测试连接 ${conn.name}`}
                    title="测试连接"
                    data-testid="db-test-connection"
                    disabled={testingId === conn.id}
                    onClick={() => void handleTest(conn)}
                    className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
                  >
                    <UiIcon
                      icon={TestTube01Icon}
                      size={13}
                      className={testingId === conn.id ? "animate-pulse" : ""}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`编辑连接 ${conn.name}`}
                    title="编辑连接"
                    data-testid="db-edit-connection"
                    onClick={() => setEditing(conn)}
                    className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
                  >
                    <UiIcon icon={Edit02Icon} size={13} />
                  </button>
                  {connected && (
                    <button
                      type="button"
                      aria-label={`断开连接 ${conn.name}`}
                      title="断开并释放连接池"
                      data-testid="db-disconnect-connection"
                      onClick={() => {
                        void disconnectConnection(conn.id).then(() =>
                          notify.success(`已断开 ${conn.name}`, {
                            description: "连接池已释放",
                            key: `db-disconnect-${conn.id}`,
                          }),
                        );
                      }}
                      className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
                    >
                      <UiIcon icon={Refresh01Icon} size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`删除连接 ${conn.name}`}
                    title="删除连接"
                    data-testid="db-delete-connection"
                    onClick={() => setPendingDelete(conn)}
                    className="flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-red-500/20 hover:text-red-400"
                  >
                    <UiIcon icon={Delete02Icon} size={13} />
                  </button>
                </div>
              </div>

              {open && (
                <div className="mt-0.5 ml-5 border-l border-line pl-2" data-testid="db-databases">
                  <div className="flex items-center gap-1.5 py-1 pl-1 text-[10px] text-muted/80">
                    <DbKindBadge kind={conn.kind} className="h-[15px] w-[15px]" />
                    <span className="truncate">{connectionTarget(conn)}</span>
                    {conn.source && (
                      <span
                        data-testid="db-connection-source"
                        className="shrink-0 text-muted/60"
                        title="导入来源"
                      >
                        · {sourceLabel(conn.source)}
                      </span>
                    )}
                  </div>
                  {(!dbState || dbState.status === "loading") && (
                    <div className="px-2 py-1 text-[11px] text-muted">正在读取数据库…</div>
                  )}
                  {dbState?.status === "error" && (
                    <div className="px-2 py-1 text-[11px] text-muted">
                      加载失败，
                      <button
                        type="button"
                        onClick={() => void loadDatabases(conn.id, true)}
                        className="underline hover:text-ink"
                      >
                        重试
                      </button>
                    </div>
                  )}
                  {dbState?.status === "ok" && dbList.length === 0 && (
                    <div className="px-2 py-1 text-[11px] text-muted/70">没有匹配的数据库</div>
                  )}
                  {dbState?.status === "ok" &&
                    dbList.map((db) => (
                      <DatabaseNode
                        key={db}
                        connId={conn.id}
                        database={db}
                        query={query}
                        onOpenData={(database, table) => handleOpenData(conn.id, database, table)}
                        onOpenStructure={(database, table) =>
                          handleOpenStructure(conn.id, database, table)
                        }
                        onExport={(database, table, format) =>
                          handleExport(conn.id, database, table, format)
                        }
                      />
                    ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-muted/70">
        连接池仅在打开连接时创建，空闲 5 分钟自动释放。
      </div>

      {creating && <ConnectionForm connection={null} onClose={() => setCreating(false)} />}
      {editing && <ConnectionForm connection={editing} onClose={() => setEditing(null)} />}
      {importing && (
        <ImportDialog onClose={() => setImporting(false)} onImported={handleImported} />
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45"
          onMouseDown={() => setPendingDelete(null)}
          data-testid="db-delete-modal"
        >
          <div
            className="w-[380px] rounded-lg border border-line bg-panel-2 p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-[13px] font-medium text-ink">删除连接「{pendingDelete.name}」？</p>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              将移除连接配置及其保存在 Windows 凭据管理器中的密码，不会影响数据库本身和已导入工具的配置。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded border border-line px-3 py-1 text-[12px] text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="db-confirm-delete"
                onClick={() => {
                  const target = pendingDelete;
                  setPendingDelete(null);
                  void deleteConnection(target.id)
                    .then(() => notify.success(`已删除连接 ${target.name}`))
                    .catch((err) =>
                      notify.error("删除连接失败", {
                        description: formatError(err),
                        key: `db-delete-${target.id}`,
                      }),
                    );
                }}
                className="rounded bg-red-500 px-3 py-1 text-[12px] font-medium text-white hover:bg-red-400"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
