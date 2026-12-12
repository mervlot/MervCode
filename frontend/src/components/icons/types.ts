import type { Icon as TablerIcon } from "@tabler/icons-react";
import type { IconType } from "react-icons";

/** Outline (inactive) and genuine filled (active) Tabler artwork for one concept. */
export interface IconPair {
  outline: TablerIcon;
  /** Only set when Tabler actually publishes a filled variant. */
  filled?: TablerIcon;
}

export type IconVariant = "outline" | "filled";

/** Brand logo plus its official brand color, when the artwork is monochrome. */
export interface BrandIcon {
  icon: IconType;
  color?: string;
}
