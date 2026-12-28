import { useCallback, useEffect, useState } from "react";
import {
  Alert02Icon,
  Cancel01Icon,
  DatabaseImportIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  dbScanLocalConnections,
  type ImportCandidate,
  type ImportScanResult,
} from "../../lib/db";
import { formatError } from "../../lib/tauri";
import { useDbStore } from "../../stores/db";
import { DbKindBadge } from "./DbKindBadge";
import { connectionTarget, sourceLabel } from "./dbUi";

export interface ImportSummary {
  imported: number;
  total: number;
  needsPassword: number;
}

interface Props {
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}

function candidateKey(candidate: ImportCandidate, index: number): string {
  return `${candidate.source}:${candidate.sourcePath ?? ""}:${candidate.name}:${index}`;
}

function candidateTarget(candidate: ImportCandidate): string {
  if (candidate.kind === "sqlite") return candidate.filePath ?? "(未设置文件)";
  const base = connectionTarget({
    kind: candidate.kind,
    host: candidate.host,
    port: candidate.port,
    filePath: candidate.filePath,
    user: candidate.user,
  });
  return candidate.database ? `${base} / ${candidate.database}` : base;
}

const TOOL_HINTS = ["DBeaver", "DataGrip / IntelliJ IDEA", "Navicat", "HeidiSQL", "MySQL Workbench"];

export function ImportDialog({ onClose, onImported }: Props) {
  const importCandidates = useDbStore((s) => s.importCandidates);
  const [result, setResult] = useState<ImportScanResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const scan = useCallback(async () => {
    setLoading(true);
    setError(null);
    setImportError(null);
    try {
      const scanResult = await dbScanLocalConnections();
      setResult(scanResult);
      setSelected(
        new Set(scanResult.candidates.map((candidate, index) => candidateKey(candidate, index))),
      );
    } catch (err) {
      setError(formatError(err));
      setResult(null);
      setSelected(new Set());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !importing) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [importing, onClose]);

  const candidates = result?.candidates ?? [];
  const skipped = result?.skipped ?? [];
  const keys = candidates.map((candidate, index) => candidateKey(candidate, index));
  const selectedCandidates = candidates.filter((candidate, index) =>
    selected.has(candidateKey(candidate, index)),
  );
  const allSelected = candidates.length > 0 && selectedCandidates.length === candidates.length;

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(keys));
  };

  const confirmImport = async () => {
    if (selectedCandidates.length === 0 || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const chosen = selectedCandidates;
      const imported = await importCandidates(chosen);
      const needsPassword = chosen.filter((c) => c.kind !== "sqlite").length;
      onImported({ imported, total: chosen.length, needsPassword });
      onClose();
    } catch (err) {
      setImportError(formatError(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45"
      onMouseDown={() => {
        if (!importing) onClose();
      }}
      data-testid="db-import-modal"
    >
      <div
        className="flex max-h-[82vh] w-[640px] max-w-[92vw] flex-col rounded-lg border border-line bg-panel-2 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <UiIcon icon={DatabaseImportIcon} size={18} className="mt-0.5 shrink-0 text-accent" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink">导入本机数据库连接</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                读取 DBeaver、DataGrip / IDEA、Navicat、HeidiSQL、MySQL Workbench 的连接参数（主机、端口、库、用户、SSL 等），
                不会读取或解密这些工具保存的密码。导入后需在 Pantala 中填写密码，密码保存在 Windows 凭据管理器。
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="重新扫描本机连接"
              title="重新扫描"
              data-testid="db-import-rescan"
              disabled={loading || importing}
              onClick={() => void scan()}
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
            >
              <UiIcon icon={Refresh01Icon} size={13} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              aria-label="关闭导入连接"
              data-testid="db-import-close"
              disabled={importing}
              onClick={onClose}
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
            >
              <UiIcon icon={Cancel01Icon} size={14} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && (
            <div className="py-10 text-center text-[12px] text-muted" data-testid="db-import-loading">
              正在扫描本机数据库工具…
            </div>
          )}

          {!loading && error && (
            <div
              className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12px] break-all text-red-400"
              data-testid="db-import-error"
            >
              {error}
              <button
                type="button"
                onClick={() => void scan()}
                className="ml-2 underline hover:text-red-300"
              >
                重试
              </button>
            </div>
          )}

          {!loading && !error && result && (
            <>
              {candidates.length === 0 ? (
                <div
                  className="rounded-lg border border-dashed border-line px-4 py-8 text-center"
                  data-testid="db-import-empty"
                >
                  <p className="text-[12px] text-muted">没有找到可导入的连接配置</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted/75">
                    已扫描以下本机工具：{TOOL_HINTS.join("、")}。请确认这些工具已创建连接，然后点击右上角重新扫描。
                  </p>
                </div>
              ) : (
                <>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink">
                      <input
                        type="checkbox"
                        data-testid="db-import-select-all"
                        checked={allSelected}
                        onChange={toggleAll}
                        className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                      />
                      全选
                      <span className="text-[11px] text-muted">
                        发现 {candidates.length} 个连接
                      </span>
                    </label>
                    <span className="text-[11px] text-muted/75">
                      已选择 {selectedCandidates.length} 个
                    </span>
                  </div>
                  <div className="space-y-1.5" data-testid="db-import-list">
                    {candidates.map((candidate, index) => {
                      const key = candidateKey(candidate, index);
                      const checked = selected.has(key);
                      return (
                        <label
                          key={key}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 transition-colors ${
                            checked
                              ? "border-accent/50 bg-accent/5"
                              : "border-line bg-bg/40 hover:border-line hover:bg-panel/60"
                          }`}
                        >
                          <input
                            type="checkbox"
                            data-testid="db-import-candidate"
                            data-source={candidate.source}
                            data-kind={candidate.kind}
                            data-name={candidate.name}
                            data-selected={checked ? "true" : "false"}
                            checked={checked}
                            onChange={() => toggle(key)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[12px] font-medium text-ink">
                                {candidate.name}
                              </span>
                              <DbKindBadge kind={candidate.kind} />
                              <span className="shrink-0 rounded border border-line px-1 text-[9px] leading-[14px] text-muted">
                                {sourceLabel(candidate.source)}
                              </span>
                              {candidate.ssl && candidate.kind !== "sqlite" && (
                                <span className="shrink-0 rounded border border-emerald-500/40 px-1 text-[9px] leading-[14px] text-emerald-400">
                                  SSL
                                </span>
                              )}
                              {candidate.kind !== "sqlite" && (
                                <span className="shrink-0 rounded border border-amber-500/50 px-1 text-[9px] leading-[14px] text-amber-400">
                                  需填写密码
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] break-all text-muted">
                              <span className="font-mono">{candidateTarget(candidate)}</span>
                              {candidate.ssl && candidate.kind !== "sqlite" && (
                                <span className="text-muted/70"> · SSL</span>
                              )}
                              {candidate.sslCaPath && (
                                <span className="text-muted/70"> · CA {candidate.sslCaPath}</span>
                              )}
                            </div>
                            {candidate.sourcePath && (
                              <div
                                className="mt-0.5 truncate font-mono text-[10px] text-muted/60"
                                title={candidate.sourcePath}
                              >
                                {candidate.sourcePath}
                              </div>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}

              {skipped.length > 0 && (
                <div className="mt-4" data-testid="db-import-skipped">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted">
                    <UiIcon icon={Alert02Icon} size={12} className="text-amber-400" />
                    已跳过 {skipped.length} 项
                  </div>
                  <div className="space-y-1">
                    {skipped.map((skip, index) => (
                      <div
                        key={`${skip.source}:${skip.path}:${index}`}
                        data-testid="db-import-skip"
                        data-source={skip.source}
                        className="rounded border border-line/70 bg-bg/40 px-2.5 py-1.5 text-[10px] leading-relaxed"
                      >
                        <div className="break-all text-muted">
                          <span className="mr-1.5 shrink-0 rounded border border-line px-1 text-[9px] text-muted">
                            {skip.source === "*" ? "扫描" : sourceLabel(skip.source)}
                          </span>
                          <span className="break-all text-red-400/90">{skip.reason}</span>
                        </div>
                        <div className="mt-0.5 font-mono break-all text-muted/60">{skip.path}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {importError && (
                <div
                  className="mt-3 rounded border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] break-all text-red-400"
                  data-testid="db-import-error"
                >
                  导入失败：{importError}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 py-3">
          <p className="min-w-0 text-[10px] leading-relaxed text-muted/75">
            只导入配置参数，不包含密码；已导入的连接会标记「需填写密码」。
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="db-import-cancel"
              disabled={importing}
              onClick={onClose}
              className="rounded border border-line px-3 py-1 text-[12px] text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="db-import-confirm"
              disabled={loading || importing || selectedCandidates.length === 0}
              onClick={() => void confirmImport()}
              className="rounded bg-accent px-3 py-1 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-40"
            >
              {importing
                ? "正在导入…"
                : selectedCandidates.length > 0
                  ? `导入所选（${selectedCandidates.length}）`
                  : "导入所选"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
