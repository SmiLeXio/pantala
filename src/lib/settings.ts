/** Editor-side settings persisted in localStorage. */

import type { ListOptions } from "./tauri";

const STORAGE_KEY = "pantala-settings-v1";

const DEFAULTS: ListOptions = { showHidden: false, showIgnored: false };

export function loadSettings(): ListOptions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw) as Partial<ListOptions>;
    return {
      showHidden: data.showHidden === true,
      showIgnored: data.showIgnored === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: ListOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Best-effort.
  }
}
