import { useEffect, useState, type FormEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Cancel01Icon, FolderOpenIcon } from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { notify } from "../../lib/notify";
import { formatError } from "../../lib/tauri";
import type { RemoteAuthType, RemoteHost } from "../../lib/remote";
import { useRemote } from "../../stores/remote";

const COLOR_TAGS = ["", "#f0b429", "#60a5fa", "#4ade80", "#c084fc", "#f87171", "#22d3ee"];

const AUTH_OPTIONS: { value: RemoteAuthType; label: string }[] = [
  { value: "password", label: "密码" },
  { value: "privateKey", label: "私钥文件" },
  { value: "agent", label: "SSH Agent" },
];

const inputClass =
  "w-full rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink outline-none transition-colors placeholder:text-muted/55 focus:border-accent/70";
const labelClass = "mb-1 block text-[11px] font-medium text-muted";

export function HostEditorModal({ host, onClose }: { host: RemoteHost | null; onClose: () => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("");
  const [authType, setAuthType] = useState<RemoteAuthType>("password");
  const [privateKeyPath, setPrivateKeyPath] = useState("");
  const [group, setGroup] = useState("");
  const [color, setColor] = useState("");
  const [note, setNote] = useState("");
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [savePassphrase, setSavePassphrase] = useState(false);
  const [clearSecrets, setClearSecrets] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(host?.name ?? "");
    setAddress(host?.address ?? "");
    setPort(String(host?.port ?? 22));
    setUsername(host?.username ?? "");
    setAuthType(host?.authType ?? "password");
    setPrivateKeyPath(host?.privateKeyPath ?? "");
    setGroup(host?.group ?? "");
    setColor(host?.color ?? "");
    setNote(host?.note ?? "");
    setPassword("");
    setPassphrase("");
    setSavePassphrase(false);
    setClearSecrets(false);
    setError(null);
  }, [host]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pickKey = async () => {
    try {
      const selected = await open({ title: "选择私钥文件", multiple: false, directory: false });
      if (typeof selected === "string") setPrivateKeyPath(selected);
    } catch (err) {
      notify.error("无法选择私钥文件", { description: formatError(err), key: "host-key-pick" });
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const portNum = Number(port);
    if (!name.trim()) return setError("请输入主机名称");
    if (!address.trim()) return setError("请输入主机地址");
    if (/\s/.test(address.trim())) return setError("主机地址不能包含空白字符");
    if (!username.trim()) return setError("请输入用户名");
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return setError("端口必须是 1–65535 之间的整数");
    }
    if (authType === "privateKey" && !privateKeyPath.trim()) {
      return setError("私钥认证需要选择私钥文件");
    }
    setSaving(true);
    try {
      await useRemote.getState().saveHost({
        id: host?.id ?? null,
        name: name.trim(),
        address: address.trim(),
        port: portNum,
        username: username.trim(),
        authType,
        privateKeyPath: authType === "privateKey" ? privateKeyPath.trim() : null,
        group: group.trim() || null,
        color: color || null,
        note: note.trim() || null,
        password: password || null,
        passphrase: passphrase || null,
        savePassphrase,
        clearSecrets,
      });
      notify.success(host ? "主机已更新" : "主机已添加", { description: name.trim(), key: "host-save" });
      onClose();
    } catch (err) {
      const message =
        err && typeof err === "object" && "message" in err
          ? formatError(err)
          : String(err);
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={host ? "编辑主机" : "新建主机"}
        data-testid="remote-host-modal"
        className="flex max-h-[88vh] w-[min(480px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3.5">
          <span className="text-[12.5px] font-medium text-ink">
            {host ? "编辑主机" : "新建主机"}
          </span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-panel-2 hover:text-ink"
          >
            <UiIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="remote-host-name">
                  名称
                </label>
                <input
                  id="remote-host-name"
                  data-testid="remote-host-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：生产服务器"
                  className={inputClass}
                  autoFocus
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="remote-host-group">
                  分组
                </label>
                <input
                  id="remote-host-group"
                  data-testid="remote-host-group"
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                  placeholder="可选，例如：生产"
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid grid-cols-[1fr_92px] gap-3">
              <div>
                <label className={labelClass} htmlFor="remote-host-address">
                  主机地址
                </label>
                <input
                  id="remote-host-address"
                  data-testid="remote-host-address"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="IP 或域名"
                  spellCheck={false}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="remote-host-port">
                  端口
                </label>
                <input
                  id="remote-host-port"
                  data-testid="remote-host-port"
                  value={port}
                  onChange={(event) => setPort(event.target.value.replace(/[^\d]/g, ""))}
                  inputMode="numeric"
                  className={inputClass}
                />
              </div>
            </div>
            <div>
              <label className={labelClass} htmlFor="remote-host-username">
                用户名
              </label>
              <input
                id="remote-host-username"
                data-testid="remote-host-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="例如：root"
                spellCheck={false}
                className={inputClass}
              />
            </div>

            <div>
              <span className={labelClass}>认证方式</span>
              <div className="grid grid-cols-3 gap-1.5" data-testid="remote-host-auth">
                {AUTH_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`remote-host-auth-${option.value}`}
                    aria-pressed={authType === option.value}
                    onClick={() => setAuthType(option.value)}
                    className={`h-8 rounded-md border text-[11.5px] transition-colors ${
                      authType === option.value
                        ? "border-accent/70 bg-accent/15 text-ink"
                        : "border-line bg-panel-2 text-muted hover:text-ink"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {authType === "password" && (
              <div>
                <label className={labelClass} htmlFor="remote-host-password">
                  登录密码
                </label>
                <input
                  id="remote-host-password"
                  data-testid="remote-host-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={host?.hasPassword ? "已保存在 Windows 凭据管理器（留空保持不变）" : "保存到 Windows 凭据管理器，不写入配置文件"}
                  className={inputClass}
                />
                <p className="mt-1 text-[10.5px] leading-relaxed text-muted/80">
                  密码仅保存在 Windows 凭据管理器中；也可以不保存，在连接时输入。
                </p>
              </div>
            )}

            {authType === "privateKey" && (
              <>
                <div>
                  <label className={labelClass} htmlFor="remote-host-key">
                    私钥文件
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="remote-host-key"
                      data-testid="remote-host-private-key"
                      value={privateKeyPath}
                      onChange={(event) => setPrivateKeyPath(event.target.value)}
                      placeholder="~/.ssh/id_ed25519 或完整路径"
                      spellCheck={false}
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => void pickKey()}
                      title="选择私钥文件"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel-2 text-muted hover:text-ink"
                    >
                      <UiIcon icon={FolderOpenIcon} size={14} strokeWidth={1.7} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className={labelClass} htmlFor="remote-host-passphrase">
                    私钥口令（如私钥已加密）
                  </label>
                  <input
                    id="remote-host-passphrase"
                    data-testid="remote-host-passphrase"
                    type="password"
                    autoComplete="new-password"
                    value={passphrase}
                    onChange={(event) => setPassphrase(event.target.value)}
                    placeholder={host?.hasPassphrase ? "已保存口令（留空保持不变）" : "默认仅用于本次连接"}
                    className={inputClass}
                  />
                  <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      data-testid="remote-host-save-passphrase"
                      checked={savePassphrase}
                      onChange={(event) => setSavePassphrase(event.target.checked)}
                      className="accent-[var(--color-accent)]"
                    />
                    将口令保存到 Windows 凭据管理器
                  </label>
                </div>
              </>
            )}

            {authType === "agent" && (
              <p className="rounded-md border border-line bg-panel-2 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                使用系统 OpenSSH Authentication Agent（ssh-agent）中的密钥进行认证。在 Windows 上请确认
                OpenSSH Authentication Agent 服务正在运行。
              </p>
            )}

            {(host?.hasPassword || host?.hasPassphrase) && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
                <input
                  type="checkbox"
                  data-testid="remote-host-clear-secrets"
                  checked={clearSecrets}
                  onChange={(event) => setClearSecrets(event.target.checked)}
                  className="accent-[var(--color-accent)]"
                />
                清除已保存的密码与私钥口令
              </label>
            )}

            <div>
              <span className={labelClass}>颜色标签</span>
              <div className="flex items-center gap-1.5">
                {COLOR_TAGS.map((value) => (
                  <button
                    key={value || "none"}
                    type="button"
                    aria-label={value ? `颜色 ${value}` : "无颜色"}
                    onClick={() => setColor(value)}
                    className={`flex h-6 w-6 items-center justify-center rounded-full border transition-transform ${
                      color === value ? "scale-110 border-accent" : "border-line"
                    }`}
                  >
                    {value ? (
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: value }} />
                    ) : (
                      <span className="text-[10px] text-muted">×</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="remote-host-note">
                备注
              </label>
              <textarea
                id="remote-host-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                placeholder="可选"
                className={`${inputClass} resize-none`}
              />
            </div>

            {error && (
              <p
                data-testid="remote-host-error"
                className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-red-400"
              >
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-3.5 py-2.5">
            <button
              type="button"
              data-testid="remote-host-cancel"
              onClick={onClose}
              className="h-8 rounded-md border border-line px-3 text-[12px] text-muted hover:bg-panel-2 hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="remote-host-save"
              disabled={saving}
              className="h-8 rounded-md bg-accent px-3.5 text-[12px] font-medium text-[#1a1405] hover:bg-accent-2 disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
