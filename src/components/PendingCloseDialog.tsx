import { useWorkspace } from "../stores/workspace";

export function PendingCloseDialog() {
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === s.pendingCloseTabId) ?? null);
  const queued = useWorkspace((s) => s.pendingCloseQueue.length);
  const confirmClose = useWorkspace((s) => s.confirmCloseTab);
  const cancelClose = useWorkspace((s) => s.cancelCloseTab);
  if (!tab) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50"
      onMouseDown={cancelClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <p className="text-sm text-ink">「{tab.name}」有未保存的更改，仍要关闭吗？</p>
        {queued > 0 && (
          <p className="mt-1.5 text-xs text-muted">之后还有 {queued} 个未保存标签等待确认。</p>
        )}
        <div className="mt-4 flex justify-end gap-2 text-[13px]">
          <button
            type="button"
            onClick={cancelClose}
            className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
          >
            取消
          </button>
          <button
            type="button"
            onClick={confirmClose}
            className="rounded bg-accent px-3 py-1 font-medium text-[#1a1405] hover:bg-accent-2"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
