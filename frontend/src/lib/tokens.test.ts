import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { hex8, PALETTE, type Palette, type ThemeMode } from "./tokens";

/**
 * The palette is written twice on purpose: `tokens.ts` feeds the editor,
 * the terminal and the native window, `index.css` feeds the shell (Tailwind
 * classes resolve against its custom properties). These tests are the seam:
 * they parse index.css and fail if the two ever disagree, and they pin the
 * two rules the palette's brief states - hover/active/selection stay grey,
 * and Ice Blue is the only blue in the chrome.
 */

// vitest runs from the frontend root, so these paths are stable.
const SRC_ROOT = resolve(process.cwd(), "src");
const CSS = readFileSync(resolve(SRC_ROOT, "index.css"), "utf8");

function tokenBlock(selector: string): Record<string, string> {
  const start = CSS.indexOf(selector);
  expect(start, `index.css has a ${selector} block`).toBeGreaterThan(-1);
  const open = CSS.indexOf("{", start);
  const close = CSS.indexOf("}", open);
  const body = CSS.slice(open + 1, close);
  const tokens: Record<string, string> = {};
  for (const line of body.split("\n")) {
    const match = line.match(/^\s*(--[\w-]+):\s*([^;]+);/);
    if (match?.[1] && match[2]) tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

const DARK_CSS = tokenBlock(':root,\n:root[data-theme="dark"],');
const LIGHT_CSS = tokenBlock(':root[data-theme="light"]');

/** CSS custom property -> path into the palette. */
const MIRROR: Record<string, string> = {
  "--bg-app": "bg.app",
  "--bg-canvas": "bg.canvas",
  "--bg-panel": "bg.panel",
  "--bg-panel-alt": "bg.panelAlt",
  "--bg-surface": "bg.surface",
  "--bg-surface-2": "bg.raised",
  "--bg-chip": "bg.raised",
  "--bg-tab": "bg.tab",
  "--bg-tab-active": "bg.tabActive",
  "--bg-hover": "bg.hover",
  "--bg-active": "bg.pressed",
  "--border": "border.subtle",
  "--border-strong": "border.strong",
  "--border-focus": "border.focus",
  "--text-primary": "text.primary",
  "--text-secondary": "text.secondary",
  "--text-tertiary": "text.muted",
  "--text-faint": "text.disabled",
  "--accent": "accent.base",
  "--accent-strong": "accent.strong",
  "--accent-fg": "accent.fg",
  "--accent-soft": "accent.soft",
  "--accent-soft-strong": "accent.softStrong",
  "--accent-border": "accent.border",
  "--accent-ink": "accent.ink",
  "--ice": "ice.base",
  "--ice-strong": "ice.strong",
  "--ice-soft": "ice.soft",
  "--ice-border": "ice.border",
  "--danger": "status.danger",
  "--danger-soft": "status.dangerSoft",
  "--success": "status.success",
  "--success-soft": "status.successSoft",
  "--warning": "status.warning",
  "--warning-soft": "status.warningSoft",
  "--selection": "selection",
  "--shadow-color": "shadow",
  "--scrollbar-thumb": "scrollbar.thumb",
  "--scrollbar-thumb-hover": "scrollbar.thumbHover",
  "--terminal-bg": "terminal.bg",
  "--editor-bg": "bg.canvas",
};

function at(palette: Palette, path: string): string {
  let node: unknown = palette;
  for (const key of path.split(".")) {
    node = (node as Record<string, unknown>)[key];
  }
  return String(node);
}

const norm = (value: string) => value.toLowerCase().replace(/\s+/g, "");

describe("index.css mirrors the palette", () => {
  for (const [mode, block] of [
    ["dark", DARK_CSS],
    ["light", LIGHT_CSS],
  ] as const) {
    it(`${mode}: every mirrored custom property equals its token`, () => {
      for (const [cssVar, path] of Object.entries(MIRROR)) {
        expect(block[cssVar], `${mode} ${cssVar}`).toBeDefined();
        expect(norm(block[cssVar] ?? ""), `${mode} ${cssVar} (${path})`).toBe(
          norm(at(PALETTE[mode], path)),
        );
      }
    });
  }

  it("keeps the two themes on the same variable names", () => {
    expect(Object.keys(LIGHT_CSS).sort()).toEqual(Object.keys(DARK_CSS).sort());
  });
});

type Rgb = [number, number, number];

/** #rgb / #rrggbb / rgba() -> channels, so the guards below can reason about hue. */
function channels(color: string): Rgb {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex?.[1]) {
    const h = hex[1];
    const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgb = color.match(/rgba?\(([^)]+)\)/)?.[1];
  if (!rgb) throw new Error(`not a colour: ${color}`);
  const [r = 0, g = 0, b = 0] = rgb.split(",").map((part) => Number.parseFloat(part));
  return [r, g, b];
}

const spread = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b);

/** WCAG relative luminance, for the "ink is readable on its fill" check. */
function luminance(color: string): number {
  const [r, g, b] = channels(color).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("the palette's two rules", () => {
  for (const mode of ["dark", "light"] as ThemeMode[]) {
    const p = PALETTE[mode];

    it(`${mode}: hover, active and selection are warm greys, never blue`, () => {
      const state = [
        p.bg.hover,
        p.bg.pressed,
        p.accent.base,
        p.accent.strong,
        p.accent.fg,
        p.accent.soft,
        p.accent.softStrong,
        p.accent.border,
        p.selection,
      ];
      for (const color of state) {
        const [r, , b] = channels(color);
        expect(b, `${color} must not lean blue`).toBeLessThanOrEqual(r + 4);
        expect(spread(channels(color)), `${color} must stay a grey`).toBeLessThanOrEqual(24);
      }
    });

    it(`${mode}: Ice Blue is the only blue in the chrome`, () => {
      const groups: Array<[string, Record<string, string>]> = [
        ["bg", p.bg],
        ["border", p.border],
        ["text", p.text],
        ["accent", p.accent],
      ];
      for (const [group, values] of groups) {
        for (const [name, color] of Object.entries(values)) {
          // The focus ring is Ice Blue on purpose (asserted just below).
          if (group === "border" && name === "focus") continue;
          const [r, , b] = channels(color);
          expect(
            b,
            `${group}.${name} (${color}) is blue - only Ice Blue may be`,
          ).toBeLessThanOrEqual(r + 8);
        }
      }
      // ...and Ice Blue itself is unmistakably blue, in both themes.
      const [r, , b] = channels(p.ice.base);
      expect(b).toBeGreaterThan(r + 8);
    });

    it(`${mode}: the focus ring is Ice Blue`, () => {
      expect(p.border.focus).toBe(p.ice.base);
    });

    it(`${mode}: ink on an accent fill stays readable`, () => {
      expect(contrast(p.accent.ink, p.accent.base)).toBeGreaterThan(4.5);
    });
  }
});

describe("Ice Blue stays rare", () => {
  const ALLOWED = new Set([
    "components/editor/ActivityBar.tsx", // the open-view rule
    "components/editor/EditorTabs.tsx", // the unsaved dot
    "components/editor/WorkbenchTitleBar.tsx", // the brand mark
    "components/ui/checkbox.tsx", // keyboard focus
    "components/ui/input.tsx",
    "components/ui/select.tsx",
    "components/ui/slider.tsx",
    "components/ui/switch.tsx",
    "components/ui/textarea.tsx",
    // Tests that pin where Ice Blue is allowed to appear.
    "test/activity-bar.test.tsx",
    "test/editor-save-stability.test.tsx",
  ]);

  it("is only spent on the unsaved dot, the open-view rule, the brand mark and focus", () => {
    const found = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
          walk(path);
          continue;
        }
        if (!path.endsWith(".tsx")) continue;
        const source = readFileSync(path, "utf8");
        if (/\b(?:bg|text|border|ring|outline|decoration|from|via|to)-ice[a-z-]*/.test(source)) {
          found.add(relative(SRC_ROOT, path));
        }
      }
    };
    walk(SRC_ROOT);

    expect([...found].sort()).toEqual([...ALLOWED].sort());
  });
});

describe("hex8", () => {
  it("flattens rgba() for Monaco and passes hex through", () => {
    expect(hex8("rgba(232, 228, 220, 0.16)")).toBe("#e8e4dc29");
    expect(hex8("#C0D6DF")).toBe("#c0d6dfff");
    expect(hex8("#c0d6df40")).toBe("#c0d6df40");
  });
});
