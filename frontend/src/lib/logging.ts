// ============================================================================
// Frontend error reporting bridge.
//
// Uncaught errors and unhandled promise rejections are forwarded to the Go
// backend, which writes them to logs/frontend.log (or the log file for the
// reported component). This is the only approved frontend -> log path; it
// avoids scattering console.log calls and keeps everything in the centralized
// logs/ directory.
//
// Values are redacted and length-bounded before they leave the renderer.
// ============================================================================

import { LogFrontend } from "../../wailsjs/go/main/App";

const MAX_LENGTH = 2000;
const DEDUPE_WINDOW_MS = 5000;

const lastSeen = new Map<string, number>();

function redact(text: string): string {
  return text
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(
      /("?(?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)"?\s*[:=]\s*)("[^"]*"|[^\s,}]+)/gi,
      "$1[redacted]",
    )
    .replace(/(token=)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]");
}

function trim(text: string | undefined): string {
  if (!text) return "";
  return redact(text).slice(0, MAX_LENGTH);
}

function shouldReport(key: string): boolean {
  const now = Date.now();
  const previous = lastSeen.get(key);
  if (previous !== undefined && now - previous < DEDUPE_WINDOW_MS) {
    return false;
  }
  if (lastSeen.size > 200) lastSeen.clear();
  lastSeen.set(key, now);
  return true;
}

/**
 * Report an application event to the backend log.
 * Never throws: logging must not break the UI.
 */
export function reportFrontend(
  level: "debug" | "info" | "warn" | "error",
  component: string,
  message: string,
  detail?: string,
): void {
  const safeMessage = trim(message);
  const safeDetail = trim(detail);
  if (!shouldReport(`${level}:${component}:${safeMessage}`)) return;

  try {
    void Promise.resolve(LogFrontend(level, component, safeMessage, safeDetail)).catch(() => {
      /* logging must never surface as a UI error */
    });
  } catch {
    /* backend unavailable (e.g. plain browser dev) */
  }
}

/**
 * Install global handlers for uncaught errors and unhandled rejections.
 * Call once from main.tsx.
 */
export function installFrontendLogging(): void {
  window.addEventListener("error", (event) => {
    const error = event.error instanceof Error ? event.error : undefined;
    reportFrontend(
      "error",
      "frontend",
      event.message || "Uncaught error",
      `${error?.stack ?? `${event.filename}:${event.lineno}:${event.colno}`}`,
    );
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : "Unhandled promise rejection";
    const stack = reason instanceof Error ? reason.stack : String(reason);
    reportFrontend("error", "frontend", message, stack);
  });
}
