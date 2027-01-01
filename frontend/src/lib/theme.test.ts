import { describe, expect, it } from "vitest";
import {
  isThemeMode,
  THEME_STORAGE_KEY,
  toRgbTriple,
  WINDOW_BACKGROUND,
  windowBackgroundRgb,
} from "./theme";

describe("window background palette", () => {
  it("parses #rrggbb into the rgb triple Wails expects", () => {
    expect(toRgbTriple("#1b1e23")).toBe("27,30,35");
    expect(toRgbTriple("#ffffff")).toBe("255,255,255");
  });

  it("uses the real dark canvas, not pure black", () => {
    // main.go pins BackgroundColour to options.NewRGB(27, 30, 35). These two
    // values must agree: a black native window flashes against the #1b1e23
    // canvas on every resize/theme change (docs/AUDIT_SUGGESTIONS.md B8).
    expect(WINDOW_BACKGROUND.dark).toBe("#1b1e23");
    expect(windowBackgroundRgb("dark")).toBe("27,30,35");
  });

  it("uses white for the light theme", () => {
    expect(windowBackgroundRgb("light")).toBe("255,255,255");
  });

  it("keeps the storage key the pre-paint script in index.html reads", () => {
    expect(THEME_STORAGE_KEY).toBe("mervcode:theme");
  });

  it("rejects unknown stored theme values", () => {
    expect(isThemeMode("dark")).toBe(true);
    expect(isThemeMode("light")).toBe(true);
    expect(isThemeMode("solarized")).toBe(false);
    expect(isThemeMode(null)).toBe(false);
  });
});
