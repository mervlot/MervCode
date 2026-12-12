import {
  IconAdjustmentsHorizontal,
  IconBulb,
  IconCursorText,
  IconKeyboard,
  IconMenu2,
  IconMouse,
  IconPalette,
  IconSettings2,
  IconTypography,
  IconX,
} from "@tabler/icons-react";
import type { IconPair } from "./types";

/**
 * General UI icons used by chrome (header menu, settings panel).
 * These are outline-only; active state is conveyed by colour.
 */
export const uiIcons = {
  menu: { outline: IconMenu2 },
  close: { outline: IconX },
  keyboard: { outline: IconKeyboard },
  typography: { outline: IconTypography },
  palette: { outline: IconPalette },
  cursorText: { outline: IconCursorText },
  bulb: { outline: IconBulb },
  sliders: { outline: IconAdjustmentsHorizontal },
  mouse: { outline: IconMouse },
  advanced: { outline: IconSettings2 },
} satisfies Record<string, IconPair>;

export type UiIconId = keyof typeof uiIcons;
