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
  "h-7 w-full min-w-0 rounded border border-subtle-strong bg-surface-2 px-2 text-[12px] text-primary outline-none transition-colors duration-100 placeholder:text-faint hover:border-(--border-strong) focus:border-(--border-focus) disabled:cursor-not-allowed disabled:opacity-50";

export const buttonClass =
  "inline-flex h-6 min-w-0 shrink-0 items-center justify-center gap-1 rounded border border-subtle-strong bg-surface-2 px-2 text-[11.5px] text-secondary transition-colors duration-100 hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40";

export const primaryButtonClass =
  "inline-flex h-6 min-w-0 shrink-0 items-center justify-center gap-1 rounded bg-accent px-2.5 text-[11.5px] font-medium text-white transition-colors duration-100 hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-40";

export const dangerButtonClass =
  "inline-flex h-6 min-w-0 shrink-0 items-center justify-center gap-1 rounded border border-danger/35 px-2 text-[11.5px] text-danger transition-colors duration-100 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-40";

export const panelHeaderClass =
  "flex h-9 shrink-0 select-none items-center gap-2 border-b border-subtle bg-panel pl-1.5 pr-2";

export const sectionHeaderClass = "flex items-center justify-between gap-2 px-3 pb-2 pt-3.5";

export const sectionLabelClass =
  "text-[10.5px] font-semibold uppercase tracking-[0.07em] text-tertiary";

export const sectionBodyClass = "px-3 pb-4 pt-1.5 space-y-3.5";

export const monoClass =
  "max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-subtle bg-canvas p-2 font-mono text-[10.5px] leading-4 text-secondary";

export const monoTextClass = "break-all font-mono text-[10.5px] leading-4 text-tertiary";

export function stateColor(state: string): string {
  if (state === "device") return "text-success";
  if (state === "unauthorized") return "text-warning";
  return "text-danger";
}
