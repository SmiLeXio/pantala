import { ServerStackIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "./icons";
import { MODULE_DESCRIPTIONS } from "../lib/settings";

/**
 * Placeholder remote sidebar. The SSH / SFTP / scripts module is planned for
 * M21; this chunk is lazy-loaded only after the remote module is enabled.
 */
export default function RemotePanel() {
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="remote-panel">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <UiIcon icon={ServerStackIcon} size={15} strokeWidth={1.7} className="shrink-0 text-muted" />
        <span className="text-[12px] font-medium text-ink">SSH 远程</span>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
          <UiIcon icon={ServerStackIcon} size={20} strokeWidth={1.5} />
        </span>
        <p className="text-[12.5px] font-medium text-ink">远程模块已开启</p>
        <p className="max-w-[230px] text-[11.5px] leading-relaxed text-muted">
          {MODULE_DESCRIPTIONS.remote}将在后续版本提供；当前版本仅保留入口。
        </p>
      </div>
    </div>
  );
}
