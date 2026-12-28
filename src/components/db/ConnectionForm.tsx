import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Add01Icon,
  Cancel01Icon,
  TestTube01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  newConnectionId,
  type DbConnection,
  type DbConnectionInput,
  type DbKind,
  type DbTestResult,
} from "../../lib/db";
import { formatError } from "../../lib/tauri";
import { getDefaultPort, DB_COLORS, sourceLabel } from "./dbUi";
import { useDbStore } from "../../stores/db";

interface Props {
  connection: DbConnection | null;
  onClose: () => void;
  onSaved?: (conn: DbConnection) => void;
}

const inputClass =
  "h-8 w-full rounded border border-line bg-bg px-2.5 text-[12px] text-ink outline-none focus:border-accent/70 disabled:opacity-50";

export function ConnectionForm({ connection, onClose, onSaved }: Props) {
  const saveConnection = useDbStore((s) => s.saveConnection);
  const testConnection = useDbStore((s) => s.testConnection);

  const [id] = useState(() => connection?.id ?? newConnectionId());
  const [name, setName] = useState(connection?.name ?? "");
  const [kind, setKind] = useState<DbKind>(connection?.kind ?? "mysql");
  const [host, setHost] = useState(connection?.host ?? "localhost");
  const [port, setPort] = useState(String(connection?.port ?? 3306));
  const [database, setDatabase] = useState(connection?.database ?? "");
  const [user, setUser] = useState(connection?.user ?? "");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [filePath, setFilePath] = useState(connection?.filePath ?? "");
  const [ssl, setSsl] = useState(connection?.ssl ?? false);
  const [sslCaPath, setSslCaPath] = useState(connection?.sslCaPath ?? "");
  const [readOnly, setReadOnly] = useState(connection?.readOnly ?? false);
  const [color, setColor] = useState(connection?.color ?? "");
  const [note, setNote] = useState(connection?.note ?? "");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<DbTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const changeKind = (next: DbKind) => {
    const prevDefault = getDefaultPort(kind);
    setKind(next);
    if (next === "sqlite") return;
    const nextDefault = getDefaultPort(next);
    if (nextDefault && (!port || Number(port) === prevDefault)) {
      setPort(String(nextDefault));
    }
  };

  const buildInput = (): DbConnectionInput => ({
    id,
    name: name.trim(),
    kind,
    host: kind === "sqlite" ? null : host.trim() || "localhost",
    port: kind === "sqlite" ? null : Number(port) || getDefaultPort(kind),
    database: kind === "sqlite" ? null : database.trim() || null,
    user: kind === "sqlite" ? null : user.trim() || null,
    ssl: kind === "sqlite" ? false : ssl,
    sslCaPath: kind === "sqlite" || !ssl ? null : sslCaPath.trim() || null,
    filePath: kind === "sqlite" ? filePath.trim() : null,
    readOnly,
    color: color || null,
    note: note.trim() || null,
    source: connection?.source ?? null,
    password: password ? password : null,
    clearPassword,
  });

  const handleBrowseSqlite = async () => {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: "选择 SQLite 数据库文件",
        filters: [{ name: "SQLite 数据库", extensions: ["db", "sqlite", "sqlite3", "s3db", "db3"] }],
      });
      if (typeof selected === "string") {
        setFilePath(selected);
        if (!name.trim()) {
          const base = selected.split(/[\\/]/).filter(Boolean).pop() ?? "SQLite";
          setName(base.replace(/\.(db|sqlite3?|s3db|db3)$/i, ""));
        }
      }
    } catch (err) {
      setError(formatError(err));
    }
  };

  const handleBrowseCa = async () => {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: "选择 CA 证书",
        filters: [{ name: "证书", extensions: ["pem", "crt", "cer"] }],
      });
      if (typeof selected === "string") setSslCaPath(selected);
    } catch (err) {
      setError(formatError(err));
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await testConnection(buildInput());
      setTestResult(result);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setError(null);
    if (!name.trim()) {
      setError("请填写连接名称");
      return;
    }
    if (kind === "sqlite" && !filePath.trim()) {
      setError("请选择或填写 SQLite 数据库文件路径");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveConnection(buildInput());
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  const passwordPlaceholder = connection?.hasPassword && !clearPassword
    ? "已保存在系统凭据管理器（留空保持不变）"
    : connection?.passwordRequired
      ? "需填写密码（将保存到 Windows 凭据管理器）"
      : "密码（保存到 Windows 凭据管理器）";

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center bg-black/45 pt-[7vh]"
      onMouseDown={onClose}
      data-testid="db-connection-modal"
    >
      <div
        role="dialog"
        aria-label={connection ? "编辑连接" : "新建连接"}
        className="flex max-h-[86vh] w-[560px] max-w-[94vw] flex-col overflow-hidden rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
            <UiIcon icon={Add01Icon} size={15} />
            {connection ? "编辑连接" : "新建连接"}
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[12px]">
          <div className="grid grid-cols-[88px_1fr] items-center gap-x-3 gap-y-2.5">
            <span className="text-muted">连接类型</span>
            <select
              aria-label="连接类型"
              value={kind}
              onChange={(e) => changeKind(e.target.value as DbKind)}
              className={inputClass}
              data-testid="db-kind-select"
            >
              <option value="mysql">MySQL / MariaDB</option>
              <option value="postgres">PostgreSQL</option>
              <option value="sqlite">SQLite</option>
            </select>

            <span className="text-muted">名称</span>
            <input
              aria-label="连接名称"
              data-testid="db-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：本地开发库"
              className={inputClass}
              autoFocus
            />

            {kind === "sqlite" ? (
              <>
                <span className="text-muted">数据库文件</span>
                <div className="flex gap-2">
                  <input
                    aria-label="SQLite 文件路径"
                    data-testid="db-file-input"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder="C:\path\to\database.db"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => void handleBrowseSqlite()}
                    className="h-8 shrink-0 rounded border border-line px-2.5 text-[12px] text-muted hover:bg-panel hover:text-ink"
                  >
                    浏览…
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="text-muted">主机</span>
                <input
                  aria-label="主机"
                  data-testid="db-host-input"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="localhost"
                  className={inputClass}
                />
                <span className="text-muted">端口</span>
                <input
                  aria-label="端口"
                  data-testid="db-port-input"
                  value={port}
                  onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, ""))}
                  placeholder={kind === "mysql" ? "3306" : "5432"}
                  className={`${inputClass} w-32`}
                />
                <span className="text-muted">数据库</span>
                <input
                  aria-label="数据库名"
                  data-testid="db-database-input"
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                  placeholder="留空可在连接后浏览全部数据库"
                  className={inputClass}
                />
                <span className="text-muted">用户名</span>
                <input
                  aria-label="用户名"
                  data-testid="db-user-input"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder={kind === "mysql" ? "root" : "postgres"}
                  className={inputClass}
                />
                <span className="text-muted">密码</span>
                <div className="space-y-1.5">
                  <input
                    type="password"
                    aria-label="密码"
                    data-testid="db-password-input"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setClearPassword(false);
                    }}
                    placeholder={passwordPlaceholder}
                    className={inputClass}
                    autoComplete="new-password"
                  />
                  {connection?.hasPassword && (
                    <label className="flex items-center gap-2 text-[11px] text-muted">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => {
                          setClearPassword(e.target.checked);
                          if (e.target.checked) setPassword("");
                        }}
                        className="accent-[var(--color-accent)]"
                      />
                      {clearPassword ? "保存时将清除已存密码" : "清除已保存的密码"}
                    </label>
                  )}
                  {connection?.passwordRequired && !clearPassword && (
                    <div className="text-[11px] text-amber-400/90">
                      该连接从 {sourceLabel(connection.source)} 导入，仅导入配置参数，密码需在这里重新填写并保存到系统凭据管理器。
                    </div>
                  )}
                </div>
                <span className="text-muted">SSL</span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={ssl}
                      onChange={(e) => setSsl(e.target.checked)}
                      className="accent-[var(--color-accent)]"
                      data-testid="db-ssl-checkbox"
                    />
                    启用 SSL
                  </label>
                  {ssl && (
                    <div className="flex gap-2">
                      <input
                        aria-label="CA 证书路径"
                        value={sslCaPath}
                        onChange={(e) => setSslCaPath(e.target.value)}
                        placeholder="CA 证书路径（可选）"
                        className={inputClass}
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowseCa()}
                        className="h-8 shrink-0 rounded border border-line px-2.5 text-[12px] text-muted hover:bg-panel hover:text-ink"
                      >
                        浏览…
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            <span className="text-muted">颜色标签</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="无颜色"
                onClick={() => setColor("")}
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] ${
                  color === "" ? "border-accent text-accent" : "border-line text-muted"
                }`}
              >
                {color === "" ? "✓" : ""}
              </button>
              {DB_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  aria-label={c.label}
                  title={c.label}
                  onClick={() => setColor(c.value)}
                  className={`h-5 w-5 rounded-full border-2 ${
                    color === c.value ? "border-ink" : "border-transparent"
                  }`}
                  style={{ backgroundColor: c.value }}
                />
              ))}
            </div>

            <span className="text-muted">只读模式</span>
            <label className="flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={readOnly}
                onChange={(e) => setReadOnly(e.target.checked)}
                className="accent-[var(--color-accent)]"
                data-testid="db-readonly-checkbox"
              />
              此连接始终只读，拒绝一切写语句（即使全局开启了写操作）
            </label>

            <span className="text-muted">备注</span>
            <textarea
              aria-label="备注"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="可选备注"
              className="w-full resize-none rounded border border-line bg-bg px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-accent/70"
            />
          </div>

          {testResult && (
            <div
              className={`rounded border px-3 py-2 text-[12px] ${
                testResult.ok
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-red-500/40 bg-red-500/10 text-red-400"
              }`}
              data-testid="db-test-result"
            >
              {testResult.ok ? "✓ 连接成功" : "✗ 连接失败"}
              {testResult.serverVersion ? ` · 服务器版本 ${testResult.serverVersion}` : ""}
              {` · ${testResult.elapsedMs} ms`}
              {!testResult.ok && (
                <div className="mt-1 break-all text-[11px] opacity-90">{testResult.message}</div>
              )}
            </div>
          )}
          {error && (
            <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
          <button
            type="button"
            disabled={testing || saving}
            onClick={() => void handleTest()}
            data-testid="db-test-button"
            className="flex items-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-[12px] text-muted hover:bg-panel hover:text-ink disabled:opacity-50"
          >
            <UiIcon icon={TestTube01Icon} size={14} />
            {testing ? "测试中…" : "测试连接"}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-line px-3 py-1.5 text-[12px] text-muted hover:bg-panel hover:text-ink"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              data-testid="db-save-button"
              className="rounded bg-accent px-3 py-1.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
