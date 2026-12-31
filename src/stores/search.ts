import { create } from "zustand";

import type { ListOptions } from "../lib/settings";
import { notify } from "../lib/notify";
import { perfDuration } from "../lib/perf";
import {
  cancelSearch,
  formatError,
  searchContent,
  type ContentSearchFile,
  type ContentSearchMatch,
} from "../lib/tauri";

export interface ContentSearchPayload {
  id: number;
  files: ContentSearchFile[];
  matches: number;
  done: boolean;
  cancelled: boolean;
  limited: boolean;
  error: string | null;
}

interface SearchState {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  files: ContentSearchFile[];
  totalMatches: number;
  searching: boolean;
  cancelling: boolean;
  done: boolean;
  cancelled: boolean;
  limited: boolean;
  error: string | null;
  activeId: number | null;
  focusToken: number;
  collapsed: Record<string, boolean>;

  setQuery: (query: string) => void;
  setFlag: (flag: "regex" | "caseSensitive" | "wholeWord", value: boolean) => void;
  requestFocus: () => void;
  toggleFile: (path: string) => void;
  start: (roots: string[], options: ListOptions) => Promise<void>;
  cancel: () => void;
  handleEvent: (payload: ContentSearchPayload) => void;
  reset: () => void;
}

let nextSearchId = 1;
let searchStartedAt = 0;
let searchFirstResultId: number | null = null;

function mergeFiles(existing: ContentSearchFile[], incoming: ContentSearchFile[]): ContentSearchFile[] {
  if (incoming.length === 0) return existing;
  const index = new Map(existing.map((f, i) => [f.path, i]));
  const next = existing.slice();
  for (const file of incoming) {
    const at = index.get(file.path);
    if (at === undefined) {
      index.set(file.path, next.length);
      next.push(file);
    } else {
      next[at] = file;
    }
  }
  return next;
}

export const useSearch = create<SearchState>((set, get) => ({
  query: "",
  regex: false,
  caseSensitive: false,
  wholeWord: false,
  files: [],
  totalMatches: 0,
  searching: false,
  cancelling: false,
  done: false,
  cancelled: false,
  limited: false,
  error: null,
  activeId: null,
  focusToken: 0,
  collapsed: {},

  setQuery(query) {
    set({ query });
  },

  setFlag(flag, value) {
    set({ [flag]: value } as Pick<SearchState, typeof flag>);
  },

  requestFocus() {
    set((s) => ({ focusToken: s.focusToken + 1 }));
  },

  toggleFile(path) {
    set((s) => ({
      collapsed: { ...s.collapsed, [path]: !s.collapsed[path] },
    }));
  },

  async start(roots, options) {
    const state = get();
    const query = state.query.trim();
    if (!query) {
      set({ error: "请输入搜索内容", searching: false, done: true, files: [], totalMatches: 0 });
      return;
    }
    if (roots.length === 0) {
      set({ error: "请先添加工作区文件夹", searching: false, done: true, files: [], totalMatches: 0 });
      return;
    }
    if (state.activeId !== null && state.searching) {
      void cancelSearch(state.activeId).catch(() => {});
    }
    const id = nextSearchId++;
    searchStartedAt = performance.now();
    searchFirstResultId = id;
    set({
      files: [],
      totalMatches: 0,
      searching: true,
      cancelling: false,
      done: false,
      cancelled: false,
      limited: false,
      error: null,
      activeId: id,
      collapsed: {},
    });
    try {
      await searchContent(
        query,
        roots,
        { regex: state.regex, caseSensitive: state.caseSensitive, wholeWord: state.wholeWord },
        options,
        id,
      );
    } catch (err) {
      if (get().activeId === id) {
        const description = formatError(err);
        set({
          searching: false,
          cancelling: false,
          done: true,
          error: null,
          activeId: null,
        });
        notify.error("搜索失败", { description, key: "search-content" });
      }
    }
  },

  cancel() {
    const { activeId, searching } = get();
    if (activeId === null || !searching) return;
    set({ cancelling: true });
    void cancelSearch(activeId).catch(() => {});
  },

  handleEvent(payload) {
    const state = get();
    if (payload.id !== state.activeId) return;
    if (payload.files.length > 0 && searchFirstResultId === payload.id) {
      searchFirstResultId = null;
      perfDuration("search-first-result", performance.now() - searchStartedAt);
    }
    if (payload.done) {
      perfDuration("search-total", performance.now() - searchStartedAt);
    }
    if (payload.error) {
      notify.error("搜索失败", { description: payload.error, key: "search-content" });
    }
    set({
      files: mergeFiles(state.files, payload.files),
      totalMatches: payload.matches,
      searching: !payload.done,
      cancelling: payload.done ? false : state.cancelling,
      done: payload.done,
      cancelled: payload.cancelled,
      limited: payload.limited || state.limited,
      error: state.error,
      activeId: payload.done ? null : state.activeId,
    });
  },

  reset() {
    const state = get();
    if (state.activeId !== null && state.searching) {
      void cancelSearch(state.activeId).catch(() => {});
    }
    set({
      files: [],
      totalMatches: 0,
      searching: false,
      cancelling: false,
      done: false,
      cancelled: false,
      limited: false,
      error: null,
      activeId: null,
      collapsed: {},
    });
  },
}));

export type { ContentSearchFile, ContentSearchMatch };
