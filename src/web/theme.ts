// Light and dark themes. The choice is stored; the first visit follows the system setting.
import { useEffect, useState } from "react";

const THEME_KEY = "pipeline-ai-theme";

export function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const t = document.documentElement.dataset.theme;
    if (t === "light" || t === "dark") return t;
    return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))] as const;
}
