import { useEffect } from "react";
import {
  Key01Icon,
  Refresh01Icon,
  Table01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { tableMetaKey, useDbStore } from "../../stores/db";
import { useWorkspace } from "../../stores/workspace";
import { DbReadOnlyIcon } from "./DbKindBadge";

interface Props {
  connectionId: string;
  database: string;
  schema: string;
  table: string;
}

const thClass =
  "sticky top-0 z-10 border-b border-line bg-panel px-3 py-1.5 text-left text-[11px] font-medium text-muted";
const tdClass = "border-b border-line/60 px-3 py-1.5 text-[12px] text-ink";

export function TableStructureView({ connectionId, database, schema, table }: Props) {
  const key = tableMetaKey(connectionId, database, schema, table);
  const columns = useDbStore((s) => s.columns[key]);
  const indexes = useDbStore((s) => s.indexes[key]);
  const loadColumns = useDbStore((s) => s.loadColumns);
  const loadIndexes = useDbStore((s) => s.loadIndexes);
  const setDbStatus = useWorkspace((s) => s.setDbStatus);

  useEffect(() => {
    void loadColumns(connectionId, database, schema, table);
    void loadIndexes(connectionId, database, schema, table);
  }, [connectionId, database, schema, table, loadColumns, loadIndexes]);

  const refresh = () => {
    void loadColumns(connectionId, database, schema, table, true);
    void loadIndexes(connectionId, database, schema, table, true);
  };

  const columnList = columns?.data ?? [];
  const indexList = indexes?.data ?? [];

  useEffect(() => {
    setDbStatus({
      left: `${columnList.length} 列 · ${indexList.length} 索引`,
      right: `${schema}.${table} · 数据库 ${database}`,
    });
  }, [columnList.length, indexList.length, schema, table, database, setDbStatus]);

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-bg"
      data-testid="db-structure-view"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <UiIcon icon={Table01Icon} size={16} className="shrink-0 text-muted" />
          <span className="truncate text-[13px] font-medium text-ink" data-testid="db-structure-title">
            {schema}.{table}
          </span>
          <DbReadOnlyIcon
            testId="db-structure-readonly-icon"
            reason="表结构只读"
            className="h-[15px] w-[15px]"
          />
          <span className="truncate text-[11px] text-muted">数据库 {database}</span>
        </div>
        <button
          type="button"
          aria-label="刷新表结构"
          title="刷新列与索引"
          onClick={refresh}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
        >
          <UiIcon icon={Refresh01Icon} size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <section className="px-4 pt-3">
          <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            列 ({columnList.length})
          </h3>
          {(columns?.status === "error" || (columns?.error && columns.status !== "ok")) && (
            <div className="mb-2 text-[11px] text-muted">
              列信息读取失败，
              <button
                type="button"
                onClick={() => void loadColumns(connectionId, database, schema, table, true)}
                className="underline hover:text-ink"
              >
                重试
              </button>
            </div>
          )}
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="w-full border-collapse text-left" data-testid="db-structure-columns">
              <thead>
                <tr>
                  <th className={thClass}>列名</th>
                  <th className={thClass}>类型</th>
                  <th className={thClass}>可空</th>
                  <th className={thClass}>主键</th>
                  <th className={thClass}>默认值</th>
                </tr>
              </thead>
              <tbody>
                {columns?.status === "loading" && columnList.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-muted`} colSpan={5}>
                      正在读取列信息…
                    </td>
                  </tr>
                )}
                {columnList.map((col) => (
                  <tr key={col.name} data-testid="db-structure-column" className="hover:bg-panel-2/40">
                    <td className={`${tdClass} font-medium`}>{col.name}</td>
                    <td className={`${tdClass} font-mono text-[11px] text-muted`}>{col.dataType}</td>
                    <td className={`${tdClass} text-muted`}>{col.nullable ? "是" : "否"}</td>
                    <td className={tdClass}>
                      {col.primaryKey ? (
                        <span
                          title="主键"
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 px-1.5 py-0.5 text-[10px] text-amber-400"
                        >
                          <UiIcon icon={Key01Icon} size={11} />
                          PK
                        </span>
                      ) : (
                        <span className="text-muted/50">—</span>
                      )}
                    </td>
                    <td className={`${tdClass} font-mono text-[11px] break-all text-muted`}>
                      {col.defaultValue ?? "—"}
                    </td>
                  </tr>
                ))}
                {columns?.status === "ok" && columnList.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-muted`} colSpan={5}>
                      没有列信息
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="px-4 py-4">
          <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
            索引 ({indexList.length})
          </h3>
          {(indexes?.status === "error" || (indexes?.error && indexes.status !== "ok")) && (
            <div className="mb-2 text-[11px] text-muted">
              索引信息读取失败，
              <button
                type="button"
                onClick={() => void loadIndexes(connectionId, database, schema, table, true)}
                className="underline hover:text-ink"
              >
                重试
              </button>
            </div>
          )}
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="w-full border-collapse text-left" data-testid="db-structure-indexes">
              <thead>
                <tr>
                  <th className={thClass}>索引名</th>
                  <th className={thClass}>唯一</th>
                  <th className={thClass}>列</th>
                </tr>
              </thead>
              <tbody>
                {indexes?.status === "loading" && indexList.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-muted`} colSpan={3}>
                      正在读取索引…
                    </td>
                  </tr>
                )}
                {indexList.map((idx) => (
                  <tr key={idx.name} data-testid="db-structure-index" className="hover:bg-panel-2/40">
                    <td className={`${tdClass} font-medium`}>{idx.name}</td>
                    <td className={`${tdClass} text-muted`}>{idx.unique ? "是" : "否"}</td>
                    <td className={`${tdClass} font-mono text-[11px] text-muted`}>
                      {idx.columns.length ? idx.columns.join(", ") : "—"}
                    </td>
                  </tr>
                ))}
                {indexes?.status === "ok" && indexList.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-muted`} colSpan={3}>
                      该表没有索引
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
