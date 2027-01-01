import {
  IconBrandAndroid,
  IconBrandGolang,
  IconBrandRust,
  IconCode,
  IconCoffee,
  IconFiles,
  IconFilesFilled,
  IconFolder,
  IconGitBranch,
  IconSearch,
  IconSearchFilled,
  IconSettings,
  IconSettingsFilled,
} from "@tabler/icons-react";
import type { IconPair } from "./types";

/**
 * Activity Bar / navigation icons.
 *
 * `filled` is only declared where Tabler publishes genuine filled artwork.
 * Git and Android have no filled variants, so they intentionally stay outline
 * and rely on colour + the active accent bar.
 */
export const navigationIcons = {
  explorer: { outline: IconFiles, filled: IconFilesFilled },
  search: { outline: IconSearch, filled: IconSearchFilled },
  "source-control": { outline: IconGitBranch },
  projects: { outline: IconFolder },
  android: { outline: IconBrandAndroid },
  jvm: { outline: IconCoffee },
  go: { outline: IconBrandGolang },
  rust: { outline: IconBrandRust },
  cpp: { outline: IconCode },
  settings: { outline: IconSettings, filled: IconSettingsFilled },
} satisfies Record<string, IconPair>;

export type NavigationIconId = keyof typeof navigationIcons;
