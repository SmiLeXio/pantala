/** Theme resolution shared by the app chrome and the editor. */

import { useEffect, useState } from "react";

import type { ThemeMode } from "./settings";

const QUERY = "(prefers-color-scheme: dark)";

export function useResolvedDark(theme: ThemeMode): boolean {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => setSystemDark(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);
  return theme === "system" ? systemDark : theme === "dark";
}

export function applyDocumentTheme(dark: boolean): void {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}
