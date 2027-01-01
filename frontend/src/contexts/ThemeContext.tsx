import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { WindowSetBackgroundColour } from "../../wailsjs/runtime/runtime";
import {
  isThemeMode,
  THEME_STORAGE_KEY,
  type ThemeMode,
  toRgbTriple,
  WINDOW_BACKGROUND,
} from "../lib/theme";

export type { ThemeMode };

const STORAGE_KEY = THEME_STORAGE_KEY;

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isThemeMode(stored)) return stored;
  } catch {
    // localStorage can throw in locked-down webviews; fall back silently
  }
  return "dark";
}

/** Applies the native window background colour for a theme. The values come
 *  from src/lib/palette.json - the same file index.html's pre-paint script
 *  uses - so the webview and the OS window never disagree. */
function applyNativeBackground(theme: ThemeMode) {
  try {
    const [r, g, b] = toRgbTriple(WINDOW_BACKGROUND[theme]).split(",").map(Number);
    WindowSetBackgroundColour(r ?? 0, g ?? 0, b ?? 0, 255);
  } catch {
    // Native runtime is unavailable outside the Wails shell (e.g. browser preview).
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => readStoredTheme());

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    applyNativeBackground(theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore persistence failures, theme still works for this session
    }
  }, [theme]);

  const setTheme = (next: ThemeMode) => setThemeState(next);
  const toggleTheme = () => setThemeState((prev) => (prev === "dark" ? "light" : "dark"));

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
