import type { CSSProperties } from "react";
import type { BrandIcon, IconPair, IconVariant } from "./types";

export interface AppIconProps {
  /** Outline/filled pair from the navigation icon map. */
  icon: IconPair;
  /** Rendered size in pixels. Activity Bar: 22-24, toolbar: 18-20, small: 14-16. */
  size?: number;
  /** Use the genuine filled artwork when the library provides one. */
  variant?: IconVariant;
  /** Accessible name. Omit for decorative icons that have adjacent text. */
  label?: string;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}

/**
 * Shared Tabler icon renderer. Never synthesises a filled icon: if no filled
 * variant exists the outline artwork is kept and active state is conveyed by
 * colour/accent chrome instead.
 */
export function AppIcon({
  icon,
  size = 20,
  variant = "outline",
  label,
  className,
  style,
  strokeWidth = 1.75,
}: AppIconProps) {
  const Component = variant === "filled" && icon.filled ? icon.filled : icon.outline;

  const a11y = label
    ? { role: "img" as const, "aria-label": label }
    : { "aria-hidden": true as const };

  return (
    <Component
      size={size}
      strokeWidth={Component === icon.filled ? undefined : strokeWidth}
      {...(className ? { className } : {})}
      {...(style ? { style } : {})}
      {...a11y}
      focusable={false}
    />
  );
}

export interface TechIconProps {
  brand: BrandIcon;
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Brand/technology logo renderer (Simple Icons / Devicon artwork via
 * react-icons). Artwork shape is preserved; only the documented brand colour
 * is applied.
 */
export function TechIcon({ brand, size = 16, label, className }: TechIconProps) {
  const Component = brand.icon;

  const a11y = label
    ? { role: "img" as const, "aria-label": label, title: label }
    : { "aria-hidden": true as const };

  return (
    <Component
      size={size}
      {...(brand.color ? { color: brand.color } : {})}
      {...(className ? { className } : {})}
      {...a11y}
      focusable={false}
    />
  );
}
