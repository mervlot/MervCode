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
