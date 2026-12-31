import {
  Cancel01Icon,
  Download04Icon,
  Refresh01Icon,
  Upload04Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { formatBytes, useRemote, type TransferStatus, type TransferTask } from "../../stores/remote";

const STATUS_LABEL: Record<TransferStatus, string> = {
  queued: "等待中",
  running: "传输中",
  conflict: "等待处理冲突",
  done: "已完成",
  error: "失败",
  cancelled: "已取消",
  skipped: "已跳过",
};

const STATUS_CLASS: Record<TransferStatus, string> = {
  queued: "text-muted",
  running: "text-accent",
  conflict: "text-amber-400",
  done: "text-emerald-400",
  error: "text-red-400",
  cancelled: "text-muted",
  skipped: "text-muted",
};

function isFinished(status: TransferStatus): boolean {
  return status === "done" || status === "error" || status === "cancelled" || status === "skipped";
}

export function TransferQueue({ hostId }: { hostId?: string }) {
  const transfers = useRemote((state) => state.transfers);
  const tasks = hostId ? transfers.filter((task) => task.hostId === hostId) : transfers;
  if (tasks.length === 0) return null;

  const activeCount = tasks.filter((task) => !isFinished(task.status)).length;
  const finishedCount = tasks.length - activeCount;

  return (
    <div
      data-testid="transfer-queue"
      className="flex max-h-44 shrink-0 flex-col border-t border-line bg-panel"
    >
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-line px-2.5">
        <span className="text-[11px] font-medium text-ink">
          传输队列
          <span className="ml-1.5 font-normal text-muted">
            {activeCount > 0 ? `${activeCount} 进行中` : "空闲"}
            {finishedCount > 0 ? ` · ${finishedCount} 已结束` : ""}
          </span>
        </span>
        {finishedCount > 0 && (
          <button
            type="button"
            data-testid="transfer-clear-finished"
            onClick={() => useRemote.getState().clearFinishedTransfers()}
            className="h-5 rounded px-1.5 text-[10.5px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            清除已结束
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-0.5">
        {tasks.map((task) => (
          <TransferRow key={task.id} task={task} />
        ))}
      </div>
    </div>
  );
}

function TransferRow({ task }: { task: TransferTask }) {
  const percent =
    task.total > 0 ? Math.min(100, Math.max(0, Math.round((task.done / task.total) * 100))) : task.status === "done" ? 100 : 0;
  const running = task.status === "running";
  const showProgress =
    task.status === "running" || task.status === "queued" || task.status === "conflict" || task.status === "error";
  return (
    <div
      data-testid={`transfer-item-${task.id}`}
      className="flex items-center gap-2 border-b border-line/50 px-2.5 py-1.5 last:border-b-0"
    >
      <span
        className={`shrink-0 ${task.direction === "upload" ? "text-sky-400" : "text-emerald-400"}`}
        title={task.direction === "upload" ? "上传" : "下载"}
      >
        <UiIcon icon={task.direction === "upload" ? Upload04Icon : Download04Icon} size={13} strokeWidth={1.7} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[11.5px] text-ink" title={task.name}>
            {task.name}
          </span>
          {task.hostName && <span className="shrink-0 text-[10px] text-muted">· {task.hostName}</span>}
          <span className={`ml-auto shrink-0 text-[10.5px] ${STATUS_CLASS[task.status]}`}>
            {STATUS_LABEL[task.status]}
          </span>
        </div>
        {showProgress && (
          <div className="mt-1 flex items-center gap-2">
            <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-panel-2">
              <div
                className={`h-full rounded-full transition-[width] duration-150 ${
                  task.status === "error" || task.status === "conflict" ? "bg-amber-400" : "bg-accent"
                }`}
                style={{ width: `${task.status === "conflict" ? Math.max(percent, 4) : percent}%` }}
              />
            </div>
            <span className="shrink-0 font-mono text-[10px] text-muted">
              {task.total > 0
                ? `${formatBytes(task.done)} / ${formatBytes(task.total)}${running ? ` · ${formatBytes(task.speed)}/s` : ""}`
                : STATUS_LABEL[task.status]}
            </span>
          </div>
        )}
        {task.error && (
          <p className="mt-0.5 truncate text-[10.5px] text-red-400" title={task.error}>
            {task.error}
          </p>
        )}
        {task.status === "conflict" && task.conflict && (
          <p className="mt-0.5 truncate text-[10.5px] text-amber-400" title={task.conflict.path}>
            目标已存在：{task.conflict.path}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {task.status === "error" && (
          <button
            type="button"
            data-testid={`transfer-retry-${task.id}`}
            aria-label="重试"
            title="重试"
            onClick={() => useRemote.getState().retryTransfer(task.id)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Refresh01Icon} size={12} />
          </button>
        )}
        {(task.status === "queued" || task.status === "running" || task.status === "conflict") && (
          <button
            type="button"
            data-testid={`transfer-cancel-${task.id}`}
            aria-label="取消传输"
            title="取消传输"
            onClick={() => useRemote.getState().cancelTransfer(task.id)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-red-400"
          >
            <UiIcon icon={Cancel01Icon} size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
