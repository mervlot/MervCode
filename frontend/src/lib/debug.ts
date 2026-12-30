// Opt-in debug logging.
//
// The dev console floods quickly when every backend call, every LSP frame and
// every language attach logs unconditionally. Verbose traces are therefore
// off by default: open the app with `?debug` in the URL (or set localStorage
// "mervcode.debug" to "1") to turn them on. Genuine failures keep using
// console.warn / console.error, which are always shown.

function readDebugFlag(): boolean {
  try {
    if (new URLSearchParams(window.location.search).has("debug")) return true;
    return window.localStorage.getItem("mervcode.debug") === "1";
  } catch {
    return false;
  }
}

export const DEBUG_LOGS = readDebugFlag();

export function debugLog(...args: unknown[]): void {
  if (DEBUG_LOGS) {
    console.log(...args);
  }
}
