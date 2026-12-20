import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { ChevronDown, Plus, RotateCw, Smartphone, SquareTerminal, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import "@xterm/xterm/css/xterm.css";

import { useTheme } from "../../contexts/ThemeContext";

import {
  ListTerminalProfiles,
  ResizeTerminal,
  StartTerminalProfile,
  StopTerminal,
  TerminalInput,
} from "../../../wailsjs/go/main/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";

interface TerminalPanelProps {
  visible: boolean;
  /** Current "Default Shell" setting value (e.g. "cmd", "pwsh", ""). */
  defaultShell: string;
  fontSize: number;
  fontFamily: string;
  cursorStyle: "bar" | "block" | "underline";
  cursorWidth: number;
  cursorBlink: boolean;
  lineHeight: number;
  letterSpacing: number;
  smoothScroll: boolean;
  minimumContrast: number;
  scrollback: number;
  configuredHeight: number;
}

interface Profile {
  id: string;
  kind: "shell" | "adb";
  label: string;
  detail: string;
  command: string;
  serial: string;
  deviceName: string;
  available: boolean;
  isDefault: boolean;
}

function isWindows(): boolean {
  return /Windows/i.test(navigator.userAgent);
}

function fallbackProfiles(): Profile[] {
  // Only Windows shells are known without backend detection.
  if (isWindows()) {
    return [
      {
        id: "shell:",
        kind: "shell",
        label: "System Default",
        detail: "Local shell",
        command: "powershell.exe -NoLogo",
        serial: "",
        deviceName: "",
        available: true,
        isDefault: true,
      },
      {
        id: "shell:powershell",
        kind: "shell",
        label: "Windows PowerShell",
        detail: "Local shell",
        command: "powershell.exe -NoLogo",
        serial: "",
        deviceName: "",
        available: true,
        isDefault: false,
      },
      {
        id: "shell:cmd",
        kind: "shell",
        label: "Command Prompt",
        detail: "Local shell",
        command: "cmd.exe",
        serial: "",
        deviceName: "",
        available: true,
        isDefault: false,
      },
    ];
  }
  return [];
}

// Resolve the "Default Shell" setting once at tab creation using the detected
// (available) profiles. Unknown or unavailable selections fall back to the
// system default.
function resolveShell(
  setting: string,
  detected: Profile[],
): { id: string; label: string; kind: "shell" | "adb"; serial: string } {
  const value = setting.trim();
  const list = detected.length > 0 ? detected : fallbackProfiles();

  if (value === "" || value === "default") {
    const def = list.find((p) => p.kind === "shell" && p.isDefault);
    if (def) return { id: def.id, label: def.label, kind: "shell", serial: "" };
  }

  const match = list.find((p) => p.kind === "shell" && p.id === `shell:${value}` && p.available);
  if (match) {
    return { id: match.id, label: match.label, kind: "shell", serial: "" };
  }

  // The requested shell is not available: fall back to the default.
  const def = list.find((p) => p.kind === "shell" && p.isDefault);
  if (def) return { id: def.id, label: def.label, kind: "shell", serial: "" };
  return { id: "shell:", label: "Default Shell", kind: "shell", serial: "" };
}

const XTERM_DARK_THEME = {
  background: "#000000",
  foreground: "#e4e4e7",
  cursor: "#f5f5f5",
  cursorAccent: "#000000",
  selectionBackground: "#264f78",
  black: "#000000",
  brightBlack: "#71717a",
  red: "#f87171",
  brightRed: "#fca5a5",
  green: "#4ade80",
  brightGreen: "#86efac",
  yellow: "#facc15",
  brightYellow: "#fde047",
  blue: "#60a5fa",
  brightBlue: "#93c5fd",
  magenta: "#c084fc",
  brightMagenta: "#d8b4fe",
  cyan: "#22d3ee",
  brightCyan: "#67e8f9",
  white: "#d4d4d8",
  brightWhite: "#fafafa",
};

const XTERM_LIGHT_THEME = {
  background: "#ffffff",
  foreground: "#1f1f1f",
  cursor: "#1f1f1f",
  cursorAccent: "#ffffff",
  selectionBackground: "#add6ff",
  black: "#1f1f1f",
  brightBlack: "#666666",
  red: "#c42b1c",
  brightRed: "#d13438",
  green: "#107c10",
  brightGreen: "#2e7d4f",
  yellow: "#8a6100",
  brightYellow: "#9b7100",
  blue: "#0066bf",
  brightBlue: "#0078d4",
  magenta: "#8e44ad",
  brightMagenta: "#a55eea",
  cyan: "#007c89",
  brightCyan: "#0099a8",
  white: "#e5e5e5",
  brightWhite: "#fafafa",
};

let termCounter = 0;

interface TabInfo {
  id: string;
  label: string;
  kind: "shell" | "adb";
  serial: string;
  profileId: string;
  exited?: boolean;
  exitCode?: number;
}

export default function TerminalPanel({
  visible,
  defaultShell,
  fontSize,
  fontFamily,
  cursorStyle,
  cursorWidth,
  cursorBlink,
  lineHeight,
  letterSpacing,
  smoothScroll,
  minimumContrast,
  scrollback,
  configuredHeight,
}: TerminalPanelProps) {
  const { theme } = useTheme();
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [height, setHeight] = useState(configuredHeight);
  const [profiles, setProfiles] = useState<Profile[]>(fallbackProfiles());
  const [menuOpen, setMenuOpen] = useState(false);

  const themeRef = useRef(theme);
  themeRef.current = theme;
  const containers = useRef(new Map<string, HTMLDivElement>());
  const terms = useRef(new Map<string, Terminal>());
  const fits = useRef(new Map<string, FitAddon>());
  const sessionById = useRef(new Map<string, { profileId: string; serial: string }>());
  const cleanupById = useRef(new Map<string, () => void>());
  const tabsRef = useRef(new Map<string, TabInfo>());
  const profilesRef = useRef<Profile[]>(fallbackProfiles());
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);

  const refreshProfiles = useCallback(async () => {
    try {
      const list = await ListTerminalProfiles();
      if (!Array.isArray(list)) return;
      const mapped = list
        .filter((p) => p.available)
        .map((p) => ({
          id: String(p.id ?? ""),
          kind: p.kind === "adb" ? ("adb" as const) : ("shell" as const),
          label: String(p.label ?? p.id ?? "Terminal"),
          detail: String(p.detail ?? ""),
          command: String(p.command ?? ""),
          serial: String(p.serial ?? ""),
          deviceName: String(p.deviceName ?? ""),
          available: Boolean(p.available),
          isDefault: Boolean(p.isDefault),
        }));
      setProfiles(mapped);
      profilesRef.current = mapped;
    } catch {
      // keep the current list; shells still work offline
    }
  }, []);

  useEffect(() => {
    void refreshProfiles();

    const offDevices = EventsOn("android:devicesChanged", () => {
      void refreshProfiles();
    });
    const onFocus = () => void refreshProfiles();
    window.addEventListener("focus", onFocus);
    return () => {
      offDevices();
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshProfiles]);

  const isDragging = useRef(false);
  const startY = useRef(0);
  const startHeight = useRef(260);

  useEffect(() => {
    tabsRef.current = new Map(tabs.map((tab) => [tab.id, tab]));
  }, [tabs]);

  useEffect(() => {
    if (!isDragging.current) setHeight(configuredHeight);
  }, [configuredHeight]);

  useEffect(() => {
    terms.current.forEach((term) => {
      term.options.fontSize = fontSize;
      term.options.fontFamily = fontFamily;
      term.options.cursorStyle = cursorStyle;
      term.options.cursorWidth = cursorWidth;
      term.options.cursorBlink = cursorBlink;
      term.options.lineHeight = lineHeight;
      term.options.letterSpacing = letterSpacing;
      term.options.smoothScrollDuration = smoothScroll ? 100 : 0;
      term.options.minimumContrastRatio = minimumContrast;
      term.options.scrollback = scrollback;
    });
    fits.current.forEach((fit, id) => {
      fit.fit();
      const term = terms.current.get(id);
      if (term) void ResizeTerminal(id, term.cols, term.rows).catch(console.error);
    });
  }, [
    cursorStyle,
    cursorWidth,
    cursorBlink,
    fontFamily,
    fontSize,
    letterSpacing,
    lineHeight,
    minimumContrast,
    scrollback,
    smoothScroll,
  ]);

  useEffect(() => {
    const nextTheme = theme === "light" ? XTERM_LIGHT_THEME : XTERM_DARK_THEME;
    terms.current.forEach((term) => {
      term.options.theme = nextTheme;
    });
  }, [theme]);

  const initTerminal = useCallback(
    (id: string, el: HTMLDivElement) => {
      const term = new Terminal({
        allowProposedApi: true,
        cursorBlink,
        cursorStyle,
        cursorWidth,
        fontFamily,
        fontSize,
        lineHeight,
        letterSpacing,
        minimumContrastRatio: minimumContrast,
        scrollback,
        smoothScrollDuration: smoothScroll ? 100 : 0,
        theme: themeRef.current === "light" ? XTERM_LIGHT_THEME : XTERM_DARK_THEME,
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(new WebLinksAddon());
      const unicode11 = new Unicode11Addon();
      term.loadAddon(unicode11);
      term.unicode.activeVersion = "11";

      term.open(el);
      terms.current.set(id, term);
      fits.current.set(id, fitAddon);

      const offOutput = EventsOn(`terminal:output:${id}`, (data: unknown) => {
        term.write(String(data));
      });
      const offExit = EventsOn(
        `terminal:exit:${id}`,
        (event: { exitCode?: number; ok?: boolean; error?: string } = {}) => {
          const exitCode = event.exitCode ?? 0;
          const ok = event.ok ?? exitCode === 0;
          const detail = event.error ? ` (${event.error})` : "";
          const color = ok ? "\x1b[90m" : "\x1b[33m";
          term.writeln(`\r\n${color}[process exited with code ${exitCode}${detail}]\x1b[0m`);
          setTabs((prev) =>
            prev.map((tab) => (tab.id === id ? { ...tab, exited: true, exitCode } : tab)),
          );
        },
      );
      const inputDisposable = term.onData((data) => {
        const isExited = tabsRef.current.get(id)?.exited ?? false;
        if (isExited) return;
        void TerminalInput(id, data).catch(console.error);
      });

      cleanupById.current.set(id, () => {
        offOutput();
        offExit();
        inputDisposable.dispose();
      });

      const session = sessionById.current.get(id);
      const sessionKind = session?.serial ? "adb" : "shell";
      const startSession = session
        ? StartTerminalProfile(id, session.profileId, session.serial)
        : StartTerminalProfile(id, "shell:", "");
      void startSession
        .then(() => {
          requestAnimationFrame(() => {
            fitAddon.fit();
            void ResizeTerminal(id, term.cols, term.rows).catch(console.error);
            term.focus();
          });
        })
        .catch((err) => {
          term.writeln(
            `\r\n\x1b[31mFailed to start ${sessionKind === "adb" ? "ADB shell" : "terminal"}: ${String(err)}\x1b[0m`,
          );
        });
    },
    [
      cursorBlink,
      cursorStyle,
      cursorWidth,
      fontFamily,
      fontSize,
      letterSpacing,
      lineHeight,
      minimumContrast,
      scrollback,
      smoothScroll,
    ],
  );

  const containerRefFor = useCallback(
    (id: string) => (el: HTMLDivElement | null) => {
      if (!el || containers.current.has(id)) return;
      containers.current.set(id, el);
      initTerminal(id, el);
    },
    [initTerminal],
  );

  const addTab = useCallback(
    (profile?: Profile) => {
      const chosen =
        profile ??
        (() => {
          const resolved = resolveShell(defaultShell, profilesRef.current);
          return (
            profilesRef.current.find((p) => p.id === resolved.id) ?? {
              id: resolved.id,
              kind: resolved.kind,
              label: resolved.label,
              detail: "",
              command: "",
              serial: resolved.serial,
              deviceName: "",
              available: true,
              isDefault: false,
            }
          );
        })();

      let id = `term-${++termCounter}`;
      // Fast Refresh (or a second panel instance) can reset the module-level
      // counter while existing tabs survive, which produced duplicate React
      // keys. Skip any id that is still in use.
      while (tabsRef.current.has(id)) {
        id = `term-${++termCounter}`;
      }
      const label =
        chosen.kind === "adb"
          ? `ADB: ${chosen.deviceName || chosen.label.replace(/^ADB Shell — /, "")}`
          : chosen.label;
      sessionById.current.set(id, {
        profileId: chosen.id,
        serial: chosen.kind === "adb" ? chosen.serial : "",
      });
      setTabs((prev) => [
        ...prev,
        {
          id,
          label,
          kind: chosen.kind,
          serial: chosen.kind === "adb" ? chosen.serial : "",
          profileId: chosen.id,
        },
      ]);
      setActiveId(id);
    },
    [defaultShell],
  );

  // Android panel requests (shell action) open a real device shell tab.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { profile?: string; serial?: string; label?: string }
        | undefined;
      const profile = detail?.profile;
      const serial = detail?.serial;
      if (profile !== "adb" || !serial) {
        addTab();
        return;
      }
      const known = profilesRef.current.find((p) => p.kind === "adb" && p.serial === serial);
      addTab(
        known ?? {
          id: `adb:${serial}`,
          kind: "adb",
          label: detail?.label || "ADB Shell",
          detail: serial,
          command: "adb shell",
          serial,
          deviceName: detail?.label || serial,
          available: true,
          isDefault: false,
        },
      );
    };
    window.addEventListener("mervcode:terminal:open", handler);
    return () => window.removeEventListener("mervcode:terminal:open", handler);
  }, [addTab]);

  const reconnectTab = useCallback(
    (tab: TabInfo) => {
      const session = sessionById.current.get(tab.id);
      const term = terms.current.get(tab.id);
      if (!session) return;
      term?.writeln("\r\n\x1b[90m[reconnecting…]\x1b[0m");
      void StartTerminalProfile(tab.id, session.profileId, session.serial)
        .then(() => {
          setTabs((prev) => {
            const next = prev.map((t) => {
              if (t.id !== tab.id) return t;
              const { exited: _exited, exitCode: _exitCode, ...rest } = t;
              return rest;
            });
            tabsRef.current = new Map(next.map((t) => [t.id, t]));
            return next;
          });
          const fit = fits.current.get(tab.id);
          fit?.fit();
          const current = terms.current.get(tab.id);
          if (current) void ResizeTerminal(tab.id, current.cols, current.rows).catch(console.error);
          current?.focus();
        })
        .catch((err) => {
          term?.writeln(`\r\n\x1b[31mReconnect failed: ${String(err)}\x1b[0m`);
          void refreshProfiles();
        });
    },
    [refreshProfiles],
  );

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const closeTab = useCallback((id: string) => {
    void StopTerminal(id).catch(console.error);
    cleanupById.current.get(id)?.();
    cleanupById.current.delete(id);
    terms.current.get(id)?.dispose();
    terms.current.delete(id);
    fits.current.delete(id);
    containers.current.delete(id);
    sessionById.current.delete(id);
    tabsRef.current.delete(id);

    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      setActiveId((current) => {
        if (current !== id) return current;
        const last = next[next.length - 1];
        return last ? last.id : null;
      });
      return next;
    });
  }, []);

  // First terminal, created once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial tab only
  useEffect(() => {
    addTab();
    return () => {
      cleanupById.current.forEach((fn) => {
        fn();
      });
      terms.current.forEach((t, id) => {
        void StopTerminal(id).catch(console.error);
        t.dispose();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the active terminal fitted to its container.
  useEffect(() => {
    if (!activeId) return;
    const el = containers.current.get(activeId);
    const fit = fits.current.get(activeId);
    if (!el || !fit) return;

    const resize = () => {
      fit.fit();
      const term = terms.current.get(activeId);
      if (term) void ResizeTerminal(activeId, term.cols, term.rows).catch(console.error);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(el);
    terms.current.get(activeId)?.focus();

    return () => ro.disconnect();
  }, [activeId]);

  // Re-fit once the show/hide animation settles.
  useEffect(() => {
    if (!visible || !activeId) return;
    const t = setTimeout(() => {
      fits.current.get(activeId)?.fit();
      const term = terms.current.get(activeId);
      if (term) void ResizeTerminal(activeId, term.cols, term.rows).catch(console.error);
    }, 160);
    return () => clearTimeout(t);
  }, [visible, activeId]);

  const handleDragStart = (e: React.MouseEvent) => {
    isDragging.current = true;
    startY.current = e.clientY;
    startHeight.current = height;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";

    const onMove = (moveEvent: MouseEvent) => {
      if (!isDragging.current) return;
      const delta = startY.current - moveEvent.clientY;
      setHeight(Math.max(120, Math.min(800, startHeight.current + delta)));
    };
    const onUp = () => {
      isDragging.current = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      className="w-full bg-canvas border-t border-subtle flex flex-col shrink-0 overflow-hidden"
      style={{
        height: visible ? height : 0,
        transition: isDragging.current ? "none" : "height 150ms ease-in-out",
      }}
    >
      {/* Drag handle */}
      <div
        onMouseDown={handleDragStart}
        className="h-1 w-full shrink-0 cursor-ns-resize transition-colors hover:bg-accent/40"
      />

      {/* Tab bar */}
      <div className="h-8 flex items-center bg-panel border-b border-subtle px-1 gap-0.5 shrink-0">
        <div className="flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onClick={() => setActiveId(tab.id)}
              className={`group flex items-center gap-1.5 h-6 pl-2 pr-1 rounded text-xs cursor-pointer shrink-0 select-none ${
                tab.id === activeId ? "bg-hover text-primary" : "text-tertiary hover:bg-hover/60"
              }`}
            >
              {tab.kind === "adb" ? (
                <Smartphone size={12} className="shrink-0" />
              ) : (
                <SquareTerminal size={12} className="shrink-0" />
              )}
              <span className="whitespace-nowrap">
                {tab.label}
                {tab.exited ? ` (${tab.exitCode ?? 0})` : ""}
              </span>
              {tab.exited && tab.kind === "adb" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    reconnectTab(tab);
                  }}
                  className="opacity-0 group-hover:opacity-100 hover:bg-hover rounded p-0.5 shrink-0"
                  title="Reconnect ADB shell"
                >
                  <RotateCw size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                className="opacity-0 group-hover:opacity-100 hover:bg-hover rounded p-0.5 shrink-0"
                title="Close terminal"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
        <div ref={menuRef} className="relative flex items-center shrink-0">
          <button
            type="button"
            onClick={() => addTab()}
            className="w-6 h-6 flex items-center justify-center rounded hover:bg-hover text-tertiary hover:text-primary shrink-0"
            title="New Terminal"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen((open) => !open);
              void refreshProfiles();
            }}
            className={`w-4 h-6 flex items-center justify-center rounded hover:bg-hover shrink-0 ${
              menuOpen ? "text-primary bg-hover" : "text-tertiary hover:text-primary"
            }`}
            title="Terminal profiles"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <ChevronDown size={12} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute bottom-full right-0 mb-1 w-64 max-h-80 overflow-auto rounded border border-subtle-strong bg-surface shadow-app py-1 z-50"
            >
              {(["shell", "adb"] as const).map((kind) => {
                const items = profiles.filter((p) => p.kind === kind && p.available);
                if (items.length === 0) return null;
                return (
                  <div key={kind}>
                    <div className="px-2.5 pt-1.5 pb-1 text-[10px] uppercase tracking-wider text-tertiary">
                      {kind === "adb" ? "Device shells" : "Local shells"}
                    </div>
                    {items.map((profile) => (
                      <button
                        type="button"
                        key={profile.id}
                        role="menuitem"
                        onClick={() => {
                          addTab(profile);
                          setMenuOpen(false);
                        }}
                        className="w-full flex items-start gap-2 px-2.5 py-1.5 text-left hover:bg-hover"
                      >
                        {profile.kind === "adb" ? (
                          <Smartphone size={13} className="mt-0.5 shrink-0" />
                        ) : (
                          <SquareTerminal size={13} className="mt-0.5 shrink-0" />
                        )}
                        <span className="min-w-0">
                          <span className="block text-xs text-primary truncate">
                            {profile.label}
                          </span>
                          {profile.detail && (
                            <span className="block text-[11px] text-tertiary truncate">
                              {profile.detail}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
              {profiles.length === 0 && (
                <div className="px-3 py-2 text-xs text-tertiary">
                  No terminal profiles available.
                </div>
              )}
              <div className="mt-1 border-t border-subtle pt-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void refreshProfiles();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs text-tertiary hover:bg-hover"
                >
                  <RotateCw size={12} /> Refresh devices
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Terminal viewport(s) */}
      <div className="flex-1 min-h-0 relative">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            ref={containerRefFor(tab.id)}
            className="absolute inset-0 p-1"
            style={{ display: tab.id === activeId ? "block" : "none" }}
          />
        ))}
        {tabs.length === 0 && (
          <div className="flex h-full items-center justify-center text-xs text-tertiary">
            No terminal open
          </div>
        )}
      </div>
    </div>
  );
}
