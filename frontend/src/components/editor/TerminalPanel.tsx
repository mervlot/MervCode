import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Plus,
  RotateCw,
  Smartphone,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";

import "@xterm/xterm/css/xterm.css";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  ListTerminalProfiles,
  ResizeTerminal,
  StartTerminalProfile,
  StopTerminal,
  TerminalInput,
} from "../../../wailsjs/go/main/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { useTheme } from "../../contexts/ThemeContext";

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
  fillContainer?: boolean;
  maximized?: boolean;
  onToggleMaximized?: () => void;
  onClosePanel?: () => void;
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

  const def = list.find((p) => p.kind === "shell" && p.isDefault);
  if (def) return { id: def.id, label: def.label, kind: "shell", serial: "" };
  return { id: "shell:", label: "Default Shell", kind: "shell", serial: "" };
}

const XTERM_DARK_THEME = {
  background: "#16191d",
  foreground: "#e3e6eb",
  cursor: "#e3e6eb",
  cursorAccent: "#16191d",
  selectionBackground: "#4c8fe84d",
  black: "#1b1e23",
  brightBlack: "#6b7382",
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
  background: "#f7f8fa",
  foreground: "#1f2430",
  cursor: "#1f2430",
  cursorAccent: "#f7f8fa",
  selectionBackground: "#3b7bd433",
  black: "#1f2430",
  brightBlack: "#6b7486",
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

function TerminalPanel({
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
  fillContainer = false,
  maximized = false,
  onToggleMaximized,
  onClosePanel,
}: TerminalPanelProps) {
  const { theme } = useTheme();
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [height, setHeight] = useState(configuredHeight);
  const [profiles, setProfiles] = useState<Profile[]>(fallbackProfiles());
  const [menuOpen, setMenuOpen] = useState(false);
  const [maxMenuHeight, setMaxMenuHeight] = useState<number>(320);

  const themeRef = useRef(theme);
  themeRef.current = theme;
  const containers = useRef(new Map<string, HTMLDivElement>());
  const terms = useRef(new Map<string, Terminal>());
  const fits = useRef(new Map<string, FitAddon>());
  const sessionById = useRef(new Map<string, { profileId: string; serial: string }>());
  const cleanupById = useRef(new Map<string, () => void>());
  const tabsRef = useRef(new Map<string, TabInfo>());
  const profilesRef = useRef<Profile[]>(fallbackProfiles());
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only; one terminal per panel lifetime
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

  const clearActive = () => {
    if (!activeId) return;
    terms.current.get(activeId)?.clear();
  };

  const onMenuOpenChange = (open: boolean) => {
    if (open) {
      void refreshProfiles();
      const rect = menuTriggerRef.current?.getBoundingClientRect();
      if (rect) {
        setMaxMenuHeight(Math.max(96, Math.min(320, window.innerHeight - rect.bottom - 12)));
      } else {
        setMaxMenuHeight(320);
      }
    }
    setMenuOpen(open);
  };

  const shellProfiles = profiles.filter((p) => p.kind === "shell" && p.available);
  const adbProfiles = profiles.filter((p) => p.kind === "adb" && p.available);

  const rootStyle = fillContainer
    ? undefined
    : {
        height: visible ? height : 0,
        transition: isDragging.current ? "none" : "height 150ms ease-in-out",
      };

  return (
    <div
      className={cn(
        "merv-terminal flex min-h-0 min-w-0 flex-col overflow-hidden bg-canvas",
        fillContainer ? "h-full flex-1" : "w-full shrink-0 border-t border-subtle",
      )}
      style={rootStyle}
    >
      {!fillContainer && (
        <div
          onMouseDown={handleDragStart}
          className="h-1 w-full shrink-0 cursor-ns-resize transition-colors hover:bg-accent/40"
        />
      )}

      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-subtle bg-panel px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            return (
              <div
                key={tab.id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveId(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveId(tab.id);
                  }
                }}
                className={cn(
                  "group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 text-[11.5px] select-none",
                  active
                    ? "bg-active text-primary"
                    : "text-tertiary hover:bg-hover hover:text-secondary",
                )}
                title={tab.label}
              >
                {tab.kind === "adb" ? (
                  <Smartphone size={12} className="shrink-0 text-tertiary" />
                ) : (
                  <SquareTerminal size={12} className="shrink-0 text-tertiary" />
                )}
                <span className="max-w-40 truncate whitespace-nowrap">
                  {tab.label}
                  {tab.exited ? ` (${tab.exitCode ?? 0})` : ""}
                </span>
                {tab.exited && tab.kind === "adb" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      reconnectTab(tab);
                    }}
                    className="size-5 opacity-0 group-hover:opacity-100"
                    title="Reconnect ADB shell"
                  >
                    <RotateCw size={11} />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="size-5 opacity-0 group-hover:opacity-100"
                  title="Close terminal"
                >
                  <X size={11} />
                </Button>
              </div>
            );
          })}

          <DropdownMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
            <div className="flex shrink-0 items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => addTab()}
                className="size-6 text-tertiary hover:text-primary"
                title="New terminal"
                aria-label="New terminal"
              >
                <Plus size={13} />
              </Button>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={menuTriggerRef}
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className={cn(
                    "h-6 w-4 text-tertiary hover:text-primary",
                    menuOpen && "bg-hover text-primary",
                  )}
                  title="Terminal profiles"
                  aria-label="Terminal profiles"
                  aria-haspopup="menu"
                >
                  <ChevronDown size={12} />
                </Button>
              </DropdownMenuTrigger>
            </div>
            <DropdownMenuContent
              align="end"
              side="bottom"
              sideOffset={4}
              avoidCollisions={false}
              collisionPadding={8}
              className="w-72 overflow-y-auto"
              style={{ maxHeight: maxMenuHeight }}
            >
              {shellProfiles.length > 0 && (
                <>
                  <DropdownMenuLabel>Local shells</DropdownMenuLabel>
                  {shellProfiles.map((profile) => (
                    <DropdownMenuItem
                      key={profile.id}
                      onSelect={() => {
                        addTab(profile);
                        setMenuOpen(false);
                      }}
                      className="items-start gap-2 py-1.5"
                    >
                      <SquareTerminal size={13} className="mt-0.5 shrink-0 text-tertiary" />
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] text-primary">
                          {profile.label}
                        </span>
                        {profile.detail && (
                          <span className="block truncate text-[11px] text-tertiary">
                            {profile.detail}
                          </span>
                        )}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {adbProfiles.length > 0 && (
                <>
                  {shellProfiles.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>Device shells</DropdownMenuLabel>
                  {adbProfiles.map((profile) => (
                    <DropdownMenuItem
                      key={profile.id}
                      onSelect={() => {
                        addTab(profile);
                        setMenuOpen(false);
                      }}
                      className="items-start gap-2 py-1.5"
                    >
                      <Smartphone size={13} className="mt-0.5 shrink-0 text-tertiary" />
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] text-primary">
                          {profile.label}
                        </span>
                        {profile.detail && (
                          <span className="block truncate text-[11px] text-tertiary">
                            {profile.detail}
                          </span>
                        )}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {shellProfiles.length === 0 && adbProfiles.length === 0 && (
                <div className="px-2.5 py-2 text-[12px] text-tertiary">
                  No terminal profiles available.
                </div>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={clearActive}
            className="size-6 text-tertiary hover:text-primary"
            title="Clear terminal"
            aria-label="Clear terminal"
          >
            <Trash2 size={13} />
          </Button>
          {onToggleMaximized && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onToggleMaximized}
              className="size-6 text-tertiary hover:text-primary"
              title={maximized ? "Restore panel" : "Maximize panel"}
              aria-label={maximized ? "Restore panel" : "Maximize panel"}
            >
              {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </Button>
          )}
          {onClosePanel && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onClosePanel}
              className="size-6 text-tertiary hover:text-primary"
              title="Close panel"
              aria-label="Close panel"
            >
              <X size={13} />
            </Button>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-canvas">
        {tabs.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <div className="space-y-2">
              <div className="text-[12px] text-secondary">No terminal session</div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addTab()}
                className="gap-1.5"
              >
                <Plus size={13} />
                New Terminal
              </Button>
            </div>
          </div>
        ) : (
          tabs.map((tab) => (
            <div
              key={tab.id}
              ref={containerRefFor(tab.id)}
              className={cn(
                "absolute inset-0 px-1.5 py-1",
                tab.id === activeId ? "block" : "hidden",
              )}
              style={{ contain: "strict" }}
            />
          ))
        )}
      </div>
    </div>
  );
}

export default memo(TerminalPanel);
