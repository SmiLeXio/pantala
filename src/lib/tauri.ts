/** Thin wrappers around Tauri commands and the dialog plugin. */

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface AppError {
  code: string;
  message: string;
  detail?: string | null;
}

export const listDir = (path: string) => invoke<DirEntry[]>("list_dir", { path });

export const readFile = (path: string) => invoke<string>("read_file", { path });

export const writeFileAtomic = (path: string, content: string) =>
  invoke<void>("write_file_atomic", { path, content });

export async function pickFolder(): Promise<string | null> {
  const selected = await open({ directory: true, multiple: false, title: "选择文件夹" });
  return typeof selected === "string" ? selected : null;
}

export function formatError(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as AppError;
    return e.detail ? `${e.message}（${e.detail}）` : e.message;
  }
  return String(err);
}
