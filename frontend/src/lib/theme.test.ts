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
    expect(toRgbTriple("#0a0907")).toBe("10,9,7");
    expect(toRgbTriple("#ffffff")).toBe("255,255,255");
  });

  it("uses the real dark canvas, not pure black", () => {
    // main.go pins BackgroundColour to options.NewRGB(10, 9, 7). These two
    // values must agree: a black native window flashes against the real canvas
    // on every resize/theme change (docs/AUDIT_SUGGESTIONS.md B8). Midnight
    // Chocolate's "Deep Black" is #0a0907 - warm, not #000.
    expect(WINDOW_BACKGROUND.dark).toBe("#0a0907");
    expect(windowBackgroundRgb("dark")).toBe("10,9,7");
  });

  it("uses the warm paper app background for the light theme", () => {
    expect(WINDOW_BACKGROUND.light).toBe("#ede8e0");
    expect(windowBackgroundRgb("light")).toBe("237,232,224");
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
