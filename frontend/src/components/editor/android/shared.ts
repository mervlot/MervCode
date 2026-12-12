import type { main } from "../../../../wailsjs/go/models";

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function deviceName(device: main.AdbDevice | undefined): string {
  if (!device) return "";
  if (device.displayName) return device.displayName;
  if (device.model) return device.model;
  return device.serial;
}

export function shortPath(path: string, max = 48): string {
  if (path.length <= max) return path;
  return `…${path.slice(path.length - max + 1)}`;
}

export function formatKB(kb: number): string {
  if (!kb || kb <= 0) return "—";
  const gb = kb / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(kb / 1024)} MB`;
}

export const inputClass =
  "w-full rounded border border-subtle bg-surface px-2 py-1 text-xs text-primary outline-none placeholder:text-tertiary focus:border-(--border-focus) disabled:opacity-50";

export const buttonClass =
  "rounded border border-subtle px-2 py-1 text-xs text-secondary transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40";

export const primaryButtonClass =
  "rounded bg-accent px-2 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40";

export const dangerButtonClass =
  "rounded border border-red-500/50 px-2 py-1 text-xs text-red-400 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40";

export const sectionHeaderClass =
  "flex items-center justify-between px-3 py-2 border-b border-subtle";

export const sectionLabelClass = "text-[11px] uppercase tracking-wider text-tertiary";

export const sectionBodyClass = "px-3 py-2 space-y-2";

export const monoClass =
  "font-mono text-[11px] whitespace-pre-wrap break-words bg-canvas border border-subtle rounded p-2 max-h-64 overflow-auto";

export function stateColor(state: string): string {
  if (state === "device") return "text-green-400";
  if (state === "unauthorized") return "text-yellow-400";
  return "text-red-400";
}
