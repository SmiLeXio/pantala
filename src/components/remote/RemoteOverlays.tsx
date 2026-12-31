import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Alert02Icon, Cancel01Icon, Key01Icon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import {
  resolveRemotePrompt,
  useRemote,
  type ConflictAnswer,
  type ConflictPrompt,
  type HostKeyAnswer,
  type HostKeyDialogPrompt,
  type SecretAnswer,
  type SecretPrompt,
} from "../../stores/remote";
import { ScriptRunDialog } from "./ScriptRunDialog";

const inputClass =
  "w-full rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink outline-none transition-colors placeholder:text-muted/55 focus:border-accent/70";

/** Global modal host for remote prompts (secrets, host-key verification, transfer conflicts) and the script runner. */
export default function RemoteOverlays() {
  const prompt = useRemote((state) => state.prompt);
  const scriptRun = useRemote((state) => state.scriptRun);

  return (
    <>
      {prompt?.kind === "secret" && <SecretDialog key={`secret-${prompt.hostId}-${prompt.secretType}`} prompt={prompt} />}
      {prompt?.kind === "hostKey" && <HostKeyDialog key={`hostkey-${prompt.hostId}-${prompt.info.kind}`} prompt={prompt} />}
      {prompt?.kind === "conflict" && <ConflictDialog key={`conflict-${prompt.taskId}`} prompt={prompt} />}
      {scriptRun && (
        <ScriptRunDialog key={`run-${scriptRun.scriptId}-${scriptRun.sessionId ?? "any"}-${scriptRun.allowTargetChoice ? 1 : 0}`} />
      )}
    </>
  );
}

function ModalFrame({
  title,
  icon,
  tone = "default",
  testId,
  onCancel,
  children,
}: {
  title: string;
  icon?: ReactNode;
  tone?: "default" | "danger";
  testId: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="flex max-h-[88vh] w-[min(460px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3.5">
          {icon}
          <span className={`truncate pr-2 text-[12.5px] font-medium ${tone === "danger" ? "text-red-400" : "text-ink"}`}>
            {title}
          </span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onCancel}
            className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SecretDialog({ prompt }: { prompt: SecretPrompt }) {
  const [value, setValue] = useState("");
  const [save, setSave] = useState(prompt.defaultSave);
  const [error, setError] = useState<string | null>(null);
  const isPassphrase = prompt.secretType === "passphrase";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        resolveRemotePrompt(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cancel = () => resolveRemotePrompt(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value) {
      setError(isPassphrase ? "请输入私钥口令" : "请输入登录密码");
      return;
    }
    const answer: SecretAnswer = { value, save };
    resolveRemotePrompt(answer);
  };

  return (
    <ModalFrame
      title={isPassphrase ? "输入私钥口令" : "输入 SSH 密码"}
      icon={<UiIcon icon={Key01Icon} size={15} strokeWidth={1.7} className="shrink-0 text-accent" />}
      testId="remote-secret-dialog"
      onCancel={cancel}
    >
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
          <p className="text-[12px] leading-relaxed text-muted">
            {prompt.message ??
              (isPassphrase
                ? `主机「${prompt.hostName}」的私钥已加密，需要口令才能解锁。`
                : `主机「${prompt.hostName}」没有保存密码，请输入登录密码。`)}
          </p>
          <input
            type="password"
            data-testid="remote-secret-input"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder={isPassphrase ? "私钥口令" : "登录密码"}
            autoComplete="off"
            autoFocus
            className={inputClass}
          />
          {!isPassphrase && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
              <input
                type="checkbox"
                data-testid="remote-secret-save"
                checked={save}
                onChange={(event) => setSave(event.target.checked)}
                className="accent-[var(--color-accent)]"
              />
              保存到 Windows 凭据管理器（仅用于此主机）
            </label>
          )}
          {isPassphrase && (
            <p className="text-[10.5px] leading-relaxed text-muted/80">
              口令仅用于本次连接，不会写入配置文件或日志。如需长期保存，可在主机编辑中勾选保存口令。
            </p>
          )}
          {error && <p className="text-[11.5px] text-red-400">{error}</p>}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
          <button
            type="button"
            data-testid="remote-secret-cancel"
            onClick={cancel}
            className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
          >
            取消
          </button>
          <button
            type="submit"
            data-testid="remote-secret-submit"
            className="h-8 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
          >
            继续连接
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

function HostKeyDialog({ prompt }: { prompt: HostKeyDialogPrompt }) {
  const { info, hostName } = prompt;
  const mismatch = info.kind === "mismatch";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        resolveRemotePrompt({ action: "abort" } satisfies HostKeyAnswer);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const answer = (action: HostKeyAnswer["action"]) =>
    resolveRemotePrompt({ action } satisfies HostKeyAnswer);

  return (
    <ModalFrame
      title={mismatch ? "主机密钥不匹配" : "首次连接主机"}
      icon={
        <UiIcon
          icon={Alert02Icon}
          size={15}
          strokeWidth={1.8}
          className={`shrink-0 ${mismatch ? "text-red-400" : "text-accent"}`}
        />
      }
      tone={mismatch ? "danger" : "default"}
      testId="remote-hostkey-dialog"
      onCancel={() => answer("abort")}
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        <p className="text-[12px] leading-relaxed text-muted">
          {mismatch ? (
            <>
              <span className="text-red-400">警告：</span>主机「{hostName}」（
              <span className="text-ink">
                {info.host}:{info.port}
              </span>
              ）出示的主机密钥与之前记录的不同。这可能是服务器重装，也可能是中间人攻击。
            </>
          ) : (
            <>
              即将首次连接到主机「{hostName}」（
              <span className="text-ink">
                {info.host}:{info.port}
              </span>
              ）。请核对下面的主机密钥指纹是否与服务器管理员提供的一致。
            </>
          )}
        </p>
        {mismatch && info.oldFingerprint && (
          <div className="space-y-1 rounded-md border border-line bg-panel-2 px-2.5 py-2">
            <div className="text-[10.5px] text-muted">之前记录的指纹</div>
            <code className="block break-all font-mono text-[11px] text-muted">{info.oldFingerprint}</code>
          </div>
        )}
        <div className="space-y-1 rounded-md border border-line bg-panel-2 px-2.5 py-2">
          <div className="text-[10.5px] text-muted">{mismatch ? "本次收到的新指纹" : "主机密钥指纹（SHA-256）"}</div>
          <code
            data-testid="remote-hostkey-fingerprint"
            className={`block break-all font-mono text-[11px] ${mismatch ? "text-red-400" : "text-ink"}`}
          >
            {info.fingerprint}
          </code>
        </div>
        <p className="text-[10.5px] leading-relaxed text-muted/80">
          {mismatch
            ? "除非你确认服务器密钥已合法更换，否则请断开连接。选择「仅本次继续」不会更新 known_hosts 记录。"
            : "信任后会将此指纹写入 ~/.ssh/known_hosts，下次连接将自动校验。"}
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
        <button
          type="button"
          data-testid="remote-hostkey-abort"
          onClick={() => answer("abort")}
          className={`h-8 rounded-md px-3 text-[12px] ${
            mismatch
              ? "bg-accent font-medium text-[#1a1405] hover:bg-accent-2"
              : "border border-line text-muted hover:bg-panel-2 hover:text-ink"
          }`}
        >
          {mismatch ? "断开连接（推荐）" : "取消"}
        </button>
        {mismatch ? (
          <button
            type="button"
            data-testid="remote-hostkey-continue"
            onClick={() => answer("continue")}
            className="h-8 rounded-md border border-red-500/40 px-3 text-[12px] text-red-400 hover:bg-red-500/10"
          >
            仅本次继续
          </button>
        ) : (
          <button
            type="button"
            data-testid="remote-hostkey-trust"
            onClick={() => answer("trust")}
            className="h-8 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2"
          >
            信任并继续
          </button>
        )}
      </div>
    </ModalFrame>
  );
}

function ConflictDialog({ prompt }: { prompt: ConflictPrompt }) {
  const [applyAll, setApplyAll] = useState(false);
  const { info } = prompt;
  const isUpload = info.direction === "upload";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        resolveRemotePrompt(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cancel = () => resolveRemotePrompt(null);
  const choose = (action: ConflictAnswer["action"]) =>
    resolveRemotePrompt({ action, applyAll } satisfies ConflictAnswer);

  return (
    <ModalFrame
      title={isUpload ? "远端已存在同名文件" : "本地已存在同名文件"}
      icon={<UiIcon icon={Alert02Icon} size={15} strokeWidth={1.8} className="shrink-0 text-accent" />}
      testId="remote-conflict-dialog"
      onCancel={cancel}
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        <p className="text-[12px] leading-relaxed text-muted">
          {isUpload ? "上传" : "下载"}「<span className="text-ink">{prompt.taskName}</span>」时，目标位置已存在
          {info.isDir ? "同名目录" : "同名文件"}「<span className="text-ink">{info.name}</span>」。请选择处理方式：
        </p>
        <p className="break-all rounded-md border border-line bg-panel-2 px-2.5 py-2 font-mono text-[11px] text-muted">
          {info.path}
        </p>
        <div className="space-y-1.5">
          <button
            type="button"
            data-testid="remote-conflict-overwrite"
            onClick={() => choose("overwrite")}
            className="flex w-full items-center justify-between rounded-md border border-line bg-panel-2 px-2.5 py-2 text-left text-[12px] text-ink hover:border-accent/60"
          >
            <span>覆盖现有{info.isDir ? "目录" : "文件"}</span>
            <span className="text-[10.5px] text-muted">替换目标内容</span>
          </button>
          <button
            type="button"
            data-testid="remote-conflict-skip"
            onClick={() => choose("skip")}
            className="flex w-full items-center justify-between rounded-md border border-line bg-panel-2 px-2.5 py-2 text-left text-[12px] text-ink hover:border-accent/60"
          >
            <span>跳过</span>
            <span className="text-[10.5px] text-muted">不传输此项</span>
          </button>
          <button
            type="button"
            data-testid="remote-conflict-rename"
            onClick={() => choose("rename")}
            className="flex w-full items-center justify-between rounded-md border border-line bg-panel-2 px-2.5 py-2 text-left text-[12px] text-ink hover:border-accent/60"
          >
            <span>保留两者</span>
            <span className="text-[10.5px] text-muted">自动重命名为 name (1)</span>
          </button>
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            data-testid="remote-conflict-apply-all"
            checked={applyAll}
            onChange={(event) => setApplyAll(event.target.checked)}
            className="accent-[var(--color-accent)]"
          />
          对后续{isUpload ? "上传" : "下载"}冲突全部使用此选择
        </label>
      </div>
      <div className="flex shrink-0 items-center justify-end border-t border-line px-3.5 py-2.5">
        <button
          type="button"
          data-testid="remote-conflict-cancel"
          onClick={cancel}
          className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
        >
          取消传输
        </button>
      </div>
    </ModalFrame>
  );
}
