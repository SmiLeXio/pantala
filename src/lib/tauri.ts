/** Thin wrappers around Tauri commands, the dialog plugin and clipboard helpers. */

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import type { ListOptions } from "./settings";

export type { ListOptions };

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface FileContent {
  /** Text with `\n` line endings. */
  content: string;
  /** `utf-8`, `utf-8-bom`, `gbk`, `utf-16le` or `utf-16be`. */
  encoding: string;
  /** `\n` or `\r\n`. */
  eol: string;
}

export interface AppError {
  code: string;
  message: string;
  detail?: string | null;
}

export interface QuickOpenItem {
  path: string;
  name: string;
  root: string;
  relPath: string;
  score: number;
}

export const listDir = (path: string, options: ListOptions) =>
  invoke<DirEntry[]>("list_dir", { path, options });

export const readFile = (path: string) => invoke<FileContent>("read_file", { path });

export const writeFileAtomic = (
  path: string,
  content: string,
  encoding = "utf-8",
  eol = "\n",
) => invoke<void>("write_file_atomic", { path, content, encoding, eol });

export const settingsPath = () => invoke<string>("settings_path");

export const createFile = (parent: string, name: string) =>
  invoke<string>("create_file", { parent, name });

export const createDir = (parent: string, name: string) =>
  invoke<string>("create_dir", { parent, name });

export const renamePath = (path: string, newName: string) =>
  invoke<string>("rename_path", { path, newName });

export const deletePath = (path: string) => invoke<void>("delete_path", { path });

export const revealInExplorer = (path: string) => invoke<void>("reveal_in_explorer", { path });

export const setWatchRoots = (roots: string[]) => invoke<void>("set_watch_roots", { roots });

export const watchDir = (path: string) => invoke<void>("watch_dir", { path });

export const unwatchDir = (path: string) => invoke<void>("unwatch_dir", { path });

export const searchFiles = (
  query: string,
  roots: string[],
  options: ListOptions,
  id: number,
) => invoke<void>("search_files", { query, roots, options, id });

export const cancelSearch = (id: number) => invoke<void>("cancel_search", { id });

export async function pickFolders(): Promise<string[]> {
  const selected = await open({
    directory: true,
    multiple: true,
    title: "选择文件夹",
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export function formatError(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as AppError;
    return e.detail ? `${e.message}（${e.detail}）` : e.message;
  }
  return String(err);
}

export async function copyText(text: string): Promise<void> {
  await invoke<void>("copy_to_clipboard", { text });
}
