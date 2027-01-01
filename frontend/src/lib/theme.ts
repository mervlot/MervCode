import palette from "./palette.json";

/**
 * Single source of truth for the colour the *native window* is painted with.
 *
 * Three places need it: the pre-paint inline script in index.html (so there is
 * no flash before React mounts), ThemeContext (which calls
 * WindowSetBackgroundColour on theme changes) and main.go's initial
 * BackgroundColour. The webview can only import this module directly, so
 * vite.config.ts injects the same two literals into index.html at build time.
 * The Go value is pinned by a comment in main.go - Go cannot import a JSON at
 * compile time.
 *
 * See docs/AUDIT_SUGGESTIONS.md B8: these used to be three hand-copied
 * constants (0,0,0 / #000 / 255,255,255) that all disagreed with the canvas.
 */
export type ThemeMode = "dark" | "light";

export const THEME_STORAGE_KEY = "mervcode:theme";

export const WINDOW_BACKGROUND: Record<ThemeMode, string> = {
  dark: palette.dark,
  light: palette.light,
};

/** `#rrggbb` -> the `r, g, b` triple Wails' WindowSetBackgroundColour takes. */
export function toRgbTriple(hex: string): string {
  const value = hex.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return `${r},${g},${b}`;
}

export function windowBackgroundRgb(theme: ThemeMode): string {
  return toRgbTriple(WINDOW_BACKGROUND[theme]);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "dark" || value === "light";
}
