import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CancelCircleIcon,
  Delete02Icon,
  PlusSignIcon,
  Search01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";

import { UiIcon } from "../icons";
import { gitCommitFiles, type GitChange, type GitTag } from "../../lib/tauri";
import { useGit } from "../../stores/git";
import { FileChangeList } from "./FileChangeList";
import { relativeTime } from "./relativeTime";

export function TagView({ repo }: { repo: string }) {
  const storedTags = useGit((s) => s.tags);
  const tagsRepo = useGit((s) => s.tagsRepo);
  const busy = useGit((s) => s.busy);
  const loadTags = useGit((s) => s.loadTags);
  const tagCreate = useGit((s) => s.tagCreate);
  const tagDelete = useGit((s) => s.tagDelete);

  const tags = tagsRepo === repo ? storedTags : [];

  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [message, setMessage] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [loadingTag, setLoadingTag] = useState<string | null>(null);
  const [filesByTag, setFilesByTag] = useState<Record<string, GitChange[]>>({});
  const [filesError, setFilesError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<GitTag | null>(null);

  useEffect(() => {
    setQuery("");
    setShowForm(false);
    setName("");
    setTarget("");
    setMessage("");
    setLocalError(null);
    setExpanded(null);
    setFilesByTag({});
    setFilesError(null);
    setPendingDelete(null);
    void loadTags(repo);
  }, [repo, loadTags]);

  const filteredTags = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter(
      (tag) =>
        tag.name.toLowerCase().includes(q) ||
        tag.message.toLowerCase().includes(q) ||
        tag.creator.toLowerCase().includes(q) ||
        tag.shortHash.toLowerCase().includes(q),
    );
  }, [tags, query]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setLocalError("请输入标签名称");
      return;
    }
    setLocalError(null);
    const ok = await tagCreate(
      repo,
      name.trim(),
      message.trim() || null,
      target.trim() || null,
    );
    if (ok) {
      setName("");
      setTarget("");
      setMessage("");
      setShowForm(false);
    }
  };

  const toggle = async (tag: GitTag) => {
    if (expanded === tag.name) {
      setExpanded(null);
      return;
    }
    setExpanded(tag.name);
    if (filesByTag[tag.name]) return;
    setLoadingTag(tag.name);
    setFilesError(null);
    try {
      const files = await gitCommitFiles(repo, tag.hash);
      setFilesByTag((prev) => ({ ...prev, [tag.name]: files }));
    } catch {
      setFilesError(tag.name);
    } finally {
      setLoadingTag(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const ok = await tagDelete(repo, pendingDelete.name);
    if (ok) setPendingDelete(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="git-tags">
      <div className="shrink-0 border-b border-line px-2 py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <UiIcon
              icon={Search01Icon}
              size={12}
              strokeWidth={1.8}
              className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              data-testid="git-tag-filter"
              aria-label="筛选标签"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="筛选标签（名称 / 说明）"
              className="h-7 w-full rounded-md border border-line/80 bg-bg pr-6 pl-7 text-[11.5px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
            />
            {query && (
              <button
                type="button"
                aria-label="清除标签筛选"
                title="清除筛选"
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-1 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-panel-2 hover:text-ink"
              >
                <UiIcon icon={CancelCircleIcon} size={12} strokeWidth={1.8} />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label="新建标签"
            aria-expanded={showForm}
            title="新建标签"
            onClick={() => {
              setShowForm((open) => !open);
              setLocalError(null);
            }}
            className={`flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium ${
              showForm
                ? "bg-panel-2 text-ink"
                : "border border-line text-muted hover:bg-panel-2 hover:text-ink"
            }`}
          >
            <UiIcon icon={PlusSignIcon} size={12} strokeWidth={2} />
            <span>新建</span>
          </button>
        </div>
      </div>

      {showForm && (
        <form
          onSubmit={(event) => void submit(event)}
          className="shrink-0 border-b border-line bg-bg/30 px-2 py-2"
          data-testid="git-tag-form"
        >
          <input
            type="text"
            autoFocus
            aria-label="标签名称"
            data-testid="git-tag-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder="标签名，如 v1.0.0"
            className="h-7 w-full rounded-md border border-line/80 bg-bg px-2 font-mono text-[11.5px] text-ink outline-none placeholder:font-sans placeholder:text-muted/60 focus:border-accent/60"
          />
          <input
            type="text"
            aria-label="标签目标"
            data-testid="git-tag-target"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder="目标：HEAD、分支名或提交哈希（默认 HEAD）"
            className="mt-1.5 h-7 w-full rounded-md border border-line/80 bg-bg px-2 text-[11.5px] text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
          />
          <textarea
            aria-label="标签说明"
            data-testid="git-tag-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={2}
            placeholder="标签说明（可选；填写后创建附注标签，留空为轻量标签）"
            className="mt-1.5 w-full resize-none rounded-md border border-line/80 bg-bg px-2 py-1.5 text-[11.5px] leading-relaxed text-ink outline-none placeholder:text-muted/60 focus:border-accent/60"
          />
          {localError && <p className="mt-1 px-1 text-[10.5px] text-red-400">{localError}</p>}
          <div className="mt-1.5 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setLocalError(null);
              }}
              className="h-6 rounded border border-line px-2 text-[11px] text-muted hover:bg-panel hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="git-tag-submit"
              aria-label="创建标签"
              disabled={!!busy || !name.trim()}
              className="flex h-6 items-center gap-1 rounded bg-accent px-2.5 text-[11px] font-semibold text-[#1a1405] hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UiIcon icon={PlusSignIcon} size={11} strokeWidth={2.1} />
              创建标签
            </button>
          </div>
        </form>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {filteredTags.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs leading-relaxed text-muted">
            {query.trim() ? "没有匹配的标签。" : "暂无标签。点击上方「新建」创建第一个标签。"}
          </p>
        ) : (
          filteredTags.map((tag) => {
            const isExpanded = expanded === tag.name;
            return (
              <div
                key={tag.name}
                className={`border-b border-line/50 ${isExpanded ? "bg-bg/20" : ""}`}
                data-testid="git-tag-item"
                data-tag={tag.name}
              >
                <div className="flex items-start gap-1 px-2 py-2 hover:bg-panel-2/50">
                  <button
                    type="button"
                    aria-label={`展开标签 ${tag.name}`}
                    aria-expanded={isExpanded}
                    title={tag.message || tag.name}
                    onClick={() => void toggle(tag)}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <UiIcon
                        icon={Tag01Icon}
                        size={13}
                        strokeWidth={1.7}
                        className="shrink-0 text-muted"
                      />
                      <span className="min-w-0 truncate font-mono text-[12px] font-medium text-ink">
                        {tag.name}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 text-[9.5px] leading-4 ${
                          tag.annotated
                            ? "bg-accent/15 text-accent-2"
                            : "bg-panel-2 text-muted"
                        }`}
                        title={tag.annotated ? "附注标签（带说明）" : "轻量标签（无说明）"}
                      >
                        {tag.annotated ? "附注" : "轻量"}
                      </span>
                    </span>
                    <span className="block truncate text-[11px] leading-4 text-muted">
                      {tag.message || "（无说明）"}
                    </span>
                    <span className="flex min-w-0 items-center gap-1 text-[10px] text-muted">
                      <span className="shrink-0 font-mono text-[10.5px]">{tag.shortHash}</span>
                      {tag.creator && (
                        <>
                          <span className="shrink-0">·</span>
                          <span className="min-w-0 truncate">{tag.creator}</span>
                        </>
                      )}
                      {tag.date && (
                        <>
                          <span className="shrink-0">·</span>
                          <span className="shrink-0">{relativeTime(tag.date)}</span>
                        </>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`删除标签 ${tag.name}`}
                    title="删除本地标签"
                    disabled={!!busy}
                    onClick={() => setPendingDelete(tag)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
                  >
                    <UiIcon icon={Delete02Icon} size={13} strokeWidth={1.8} />
                  </button>
                </div>
                {isExpanded && (
                  <FileChangeList
                    repo={repo}
                    files={filesByTag[tag.name] ?? []}
                    loading={loadingTag === tag.name && !filesByTag[tag.name]}
                    error={filesError === tag.name ? "无法读取标签目标提交的改动。" : null}
                    mode="commit"
                    rev={tag.hash}
                    title={tag.name}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50"
          onMouseDown={() => setPendingDelete(null)}
        >
          <div
            className="w-80 rounded-lg border border-line bg-panel-2 p-4 shadow-xl"
            data-testid="tag-delete-dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <p className="text-sm font-medium text-ink">删除标签</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              确定删除标签「{pendingDelete.name}」吗？只删除本地标签，不会影响远端仓库或提交历史。
            </p>
            <div className="mt-4 flex justify-end gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded border border-line px-3 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="tag-delete-confirm"
                aria-label={`确认删除标签 ${pendingDelete.name}`}
                disabled={!!busy}
                onClick={() => void confirmDelete()}
                className="rounded bg-red-500 px-3 py-1 font-medium text-white hover:bg-red-400 disabled:opacity-50"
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
