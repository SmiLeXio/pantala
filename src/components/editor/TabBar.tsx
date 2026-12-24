import { useState } from "react";

import { useWorkspace, type Tab } from "../../stores/workspace";

export function TabBar() {
  const tabs = useWorkspace((s) => s.tabs);
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const setActiveTab = useWorkspace((s) => s.setActiveTab);
  const closeTab = useWorkspace((s) => s.closeTab);
  const [pendingClose, setPendingClose] = useState<Tab | null>(null);

  const requestClose = (tab: Tab) => {
    if (tab.dirty) setPendingClose(tab);
    else closeTab(tab.id);
  };

  const confirmClose = () => {
    if (pendingClose) closeTab(pendingClose.id);
    setPendingClose(null);
  };

  return (
    <div className="flex h-9 shrink-0 items-stretch border-b border-line bg-panel">
      <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              title={`${tab.path}${tab.diskChanged ? "\n磁盘已变更" : ""}${tab.missing ? "\n文件已被删除" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  requestClose(tab);
                }
              }}
              className={`group flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-line px-3 text-[13px] transition-colors ${
                active
                  ? "bg-bg text-ink shadow-[inset_0_2px_0_0_var(--color-accent)]"
                  : "bg-panel text-muted hover:bg-panel-2 hover:text-ink"
              }`}
            >
              <span className="max-w-52 truncate">{tab.name}</span>
              {tab.missing && (
                <span title="文件已被删除" className="text-[11px] font-bold text-red-400">
                  !
                </span>
              )}
              {tab.diskChanged && !tab.missing && (
                <span title="磁盘已变更" className="text-[11px] font-bold text-accent-2">
                  ≠
                </span>
              )}
              <button
                type="button"
                aria-label={tab.dirty ? "未保存" : `关闭 ${tab.name}`}
                title={tab.dirty ? "有未保存的更改" : "关闭"}
                onClick={(e) => {
                  e.stopPropagation();
                  requestClose(tab);
                }}
                className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-[13px] leading-none hover:bg-panel-2 hover:text-ink"
              >
                {tab.dirty ? (
                  <span className="h-2 w-2 rounded-full bg-accent group-hover:hidden" />
                ) : null}
                <span
                  className={
                    tab.dirty
                      ? "hidden group-hover:inline"
                      : "opacity-50 group-hover:opacity-100"
                  }
                >
                  ×
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {pendingClose && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingClose(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <p className="text-sm text-ink">
              「{pendingClose.name}」有未保存的更改，仍要关闭吗？
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[13px]">
              <button
                type="button"
                onClick={() => setPendingClose(null)}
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
      )}
    </div>
  );
}
