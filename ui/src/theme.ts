import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

export type AppliedTheme = "light" | "dark";

export const THEME_KEY = "theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

export function readTheme(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return isTheme(value) ? value : "light";
  } catch {
    return "light";
  }
}

export function resolveTheme(theme: Theme): AppliedTheme {
  if (theme === "system") return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
  return theme;
}

let current: Theme = typeof window === "undefined" ? "light" : readTheme();
const listeners = new Set<() => void>();
let media: MediaQueryList | undefined;

function paint(): void {
  const applied = resolveTheme(current);
  document.documentElement.dataset.theme = applied;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", applied);
}

function followSystem(): void {
  paint();
}

export function startTheme(): void {
  current = readTheme();
  watch();
  paint();
}

function watch(): void {
  media?.removeEventListener("change", followSystem);
  media = undefined;
  if (current !== "system") return;
  media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", followSystem);
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(theme: Theme): void {
  current = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage is blocked (a private window): the choice lasts until the tab closes.
  }
  watch();
  paint();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, () => "light");
}
