/**
 * MervCode's colour system — **Midnight Chocolate**.
 *
 * Written the way Chakra UI writes a theme: semantic tokens with a `value`,
 * grouped by role, so a surface asks for `bg.raised` instead of a hex and the
 * whole shell can be re-skinned from this one file. `defineTokens` is the same
 * identity helper Chakra ships — it exists for editor inference, not runtime.
 *
 * Two rules from the palette's own brief, encoded here so they cannot drift:
 *
 * 1. **Hover, active and selection stay grey.** The `accent` family is a warm
 *    neutral ladder (light in dark mode, dark in light mode) — it is what
 *    selected rows, hover fills, sliders, switches and primary buttons use.
 * 2. **Ice Blue is rare.** `ice` is the only chromatic UI token besides the
 *    status colours, and it is spent on four things: the unsaved dot, the
 *    activity bar's open-view rule, keyboard focus rings, and the brand mark.
 *
 * `index.css` carries the same values as CSS custom properties (the shell is
 * styled with Tailwind classes that resolve against them). `tokens.test.ts`
 * parses `index.css` and fails if the two ever disagree, and `palette.json` /
 * `main.go` pin the native window background to `bg.app`.
 */

export type ThemeMode = "dark" | "light";

/** Chakra-style token helper: type-level only, returns the object untouched. */
export function defineTokens<T>(tokens: T): T {
  return tokens;
}

export interface Palette {
  bg: {
    /** Deepest surface: the native window behind everything. */
    app: string;
    /** The editor column / main background. */
    canvas: string;
    /** Chrome: title bar, activity bar, sidebar, status bar. */
    panel: string;
    /** Alternate chrome surface (secondary panels, terminal chrome). */
    panelAlt: string;
    /** Cards, inputs, menus, popovers. */
    surface: string;
    /** One step above surface: chips, raised rows, segmented controls. */
    raised: string;
    hover: string;
    pressed: string;
    tab: string;
    tabActive: string;
  };
  border: {
    subtle: string;
    strong: string;
    /** Keyboard focus ring — one of the few Ice Blue moments. */
    focus: string;
  };
  text: {
    primary: string;
    secondary: string;
    /** Muted: tertiary labels, timestamps, placeholders. */
    muted: string;
    /** Disabled: the dimmest text the shell draws. */
    disabled: string;
  };
  /**
   * The neutral state family. Light in dark mode, dark in light mode, so
   * `accent.ink` is always the readable text colour on top of `accent.base`.
   */
  accent: {
    base: string;
    strong: string;
    /** Bright neutral used for links and emphasised labels. */
    fg: string;
    soft: string;
    softStrong: string;
    border: string;
    ink: string;
  };
  /** Ice Blue — the primary accent, spent rarely (see the file header). */
  ice: {
    base: string;
    strong: string;
    soft: string;
    border: string;
  };
  status: {
    danger: string;
    dangerSoft: string;
    success: string;
    successSoft: string;
    warning: string;
    warningSoft: string;
  };
  /** Text selection inside inputs and the editor. */
  selection: string;
  shadow: string;
  scrollbar: { thumb: string; thumbHover: string };
  terminal: {
    bg: string;
    fg: string;
    cursor: string;
    selection: string;
    ansi: {
      black: string;
      brightBlack: string;
      red: string;
      brightRed: string;
      green: string;
      brightGreen: string;
      yellow: string;
      brightYellow: string;
      blue: string;
      brightBlue: string;
      magenta: string;
      brightMagenta: string;
      cyan: string;
      brightCyan: string;
      white: string;
      brightWhite: string;
    };
  };
}

export const PALETTE: Record<ThemeMode, Palette> = {
  // Midnight Chocolate: near-black warm browns, off-white type, Ice Blue on
  // ice only.
  dark: defineTokens({
    bg: {
      app: "#0A0907",
      canvas: "#100E0C",
      panel: "#151310",
      panelAlt: "#1B1915",
      surface: "#1B1915",
      raised: "#24221D",
      hover: "#2E2C27",
      pressed: "#38352F",
      tab: "#151310",
      tabActive: "#100E0C",
    },
    border: { subtle: "#34312B", strong: "#45413A", focus: "#C0D6DF" },
    text: { primary: "#E8E4DC", secondary: "#A49F95", muted: "#716D65", disabled: "#514E48" },
    accent: {
      base: "#C6C0B4",
      strong: "#A9A296",
      fg: "#F2EDE3",
      soft: "rgba(232, 228, 220, 0.07)",
      softStrong: "rgba(232, 228, 220, 0.13)",
      border: "rgba(232, 228, 220, 0.26)",
      ink: "#0A0907",
    },
    ice: {
      base: "#C0D6DF",
      strong: "#A9C4CF",
      soft: "rgba(192, 214, 223, 0.12)",
      border: "rgba(192, 214, 223, 0.4)",
    },
    status: {
      danger: "#E06C75",
      dangerSoft: "rgba(224, 108, 117, 0.14)",
      success: "#7FC08D",
      successSoft: "rgba(127, 192, 141, 0.14)",
      warning: "#D9A94E",
      warningSoft: "rgba(217, 169, 78, 0.14)",
    },
    selection: "rgba(232, 228, 220, 0.16)",
    shadow: "rgba(0, 0, 0, 0.55)",
    scrollbar: { thumb: "rgba(232, 228, 220, 0.14)", thumbHover: "rgba(232, 228, 220, 0.26)" },
    terminal: {
      bg: "#100E0C",
      fg: "#E8E4DC",
      cursor: "#E8E4DC",
      selection: "rgba(232, 228, 220, 0.18)",
      ansi: {
        black: "#1B1915",
        brightBlack: "#716D65",
        red: "#F87171",
        brightRed: "#FCA5A5",
        green: "#4ADE80",
        brightGreen: "#86EFAC",
        yellow: "#FACC15",
        brightYellow: "#FDE047",
        blue: "#93C5FD",
        brightBlue: "#BFDBFE",
        magenta: "#C084FC",
        brightMagenta: "#D8B4FE",
        cyan: "#67E8F9",
        brightCyan: "#A5F3FC",
        white: "#D8D2C7",
        brightWhite: "#F5F1E9",
      },
    },
  }),

  // The same ladder on warm paper: chocolate-tinted light surfaces, dark warm
  // neutrals for state, and a deeper Ice Blue that survives a light background.
  light: defineTokens({
    bg: {
      app: "#EDE8E0",
      canvas: "#FAF7F2",
      panel: "#F4EFE7",
      panelAlt: "#EFE9DF",
      surface: "#FCFAF6",
      raised: "#EFEAE1",
      hover: "#E6E0D5",
      pressed: "#DAD3C6",
      tab: "#F1ECE3",
      tabActive: "#FAF7F2",
    },
    border: { subtle: "#DDD6CA", strong: "#C9C1B3", focus: "#3D7E99" },
    text: { primary: "#221F1B", secondary: "#5F5A52", muted: "#857F75", disabled: "#A8A196" },
    accent: {
      base: "#4A453D",
      strong: "#38342D",
      fg: "#3F3A33",
      soft: "rgba(34, 31, 27, 0.06)",
      softStrong: "rgba(34, 31, 27, 0.12)",
      border: "rgba(34, 31, 27, 0.24)",
      ink: "#FAF7F2",
    },
    ice: {
      base: "#3D7E99",
      strong: "#2F6478",
      soft: "rgba(61, 126, 153, 0.12)",
      border: "rgba(61, 126, 153, 0.4)",
    },
    status: {
      danger: "#CF5A62",
      dangerSoft: "rgba(207, 90, 98, 0.1)",
      success: "#3F8F5F",
      successSoft: "rgba(63, 143, 95, 0.1)",
      warning: "#A8761C",
      warningSoft: "rgba(168, 118, 28, 0.1)",
    },
    selection: "rgba(34, 31, 27, 0.14)",
    shadow: "rgba(60, 45, 25, 0.18)",
    scrollbar: { thumb: "rgba(90, 78, 60, 0.28)", thumbHover: "rgba(90, 78, 60, 0.42)" },
    terminal: {
      bg: "#FAF7F2",
      fg: "#221F1B",
      cursor: "#221F1B",
      selection: "rgba(34, 31, 27, 0.16)",
      ansi: {
        black: "#221F1B",
        brightBlack: "#857F75",
        red: "#C42B1C",
        brightRed: "#D13438",
        green: "#107C10",
        brightGreen: "#2E7D4F",
        yellow: "#8A6100",
        brightYellow: "#9B7100",
        blue: "#2F6B9E",
        brightBlue: "#3D7E99",
        magenta: "#8E44AD",
        brightMagenta: "#A55EEA",
        cyan: "#2E7D8A",
        brightCyan: "#3D8E9C",
        white: "#E5E0D6",
        brightWhite: "#FBF8F3",
      },
    },
  }),
};

export function paletteFor(mode: ThemeMode): Palette {
  return PALETTE[mode];
}
/**
 * Monaco only understands `#rrggbb` / `#rrggbbaa`, while the palette stores
 * translucent tokens as `rgba(...)`. Flatten one to the other so the editor
 * theme can be built straight from the palette.
 */
export function hex8(color: string): string {
  if (color.startsWith("#")) {
    const hex = color.toLowerCase();
    return hex.length === 7 ? `${hex}ff` : hex;
  }
  const body = color.match(/rgba?\(([^)]+)\)/)?.[1];
  if (!body) return color;
  const parts = body.split(",").map((part) => Number.parseFloat(part.trim()));
  const r = parts[0] ?? 0;
  const g = parts[1] ?? 0;
  const b = parts[2] ?? 0;
  const a = parts[3] ?? 1;
  const channel = (value: number) =>
    Math.round(Number.isFinite(value) ? value : 0)
      .toString(16)
      .padStart(2, "0");
  const alpha = Math.round((Number.isFinite(a) ? a : 1) * 255);
  return `#${channel(r)}${channel(g)}${channel(b)}${channel(alpha)}`;
}
