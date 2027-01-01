import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GetSettings, GetWorkspaceSettings, SaveSettings } from "../../wailsjs/go/main/App";
import type { EditorSettings } from "../types";

const STORAGE_KEY = "mervcode:editorSettings";

export const SYSTEM_TERMINAL_FONT =
  '"DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", Menlo, Consolas, "JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "FantasqueSansM Nerd Font Mono", "Symbols Nerd Font Mono", "Symbols Nerd Font", "FontAwesome", monospace';

/** Previous built-in terminal font defaults; migrate them to the system font. */
const LEGACY_TERMINAL_FONTS = new Set([
  '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
  '"Monaspace Argon", "JetBrains Mono", "Cascadia Code", Consolas, monospace',
  '"Monaspace Argon", "Cascadia Code", Consolas, monospace',
  '"DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", Menlo, Consolas, monospace',
]);

function isLegacyTerminalFont(value: string): boolean {
  // `ui-monospace` resolves to the proportional UI font on Linux/WebKitGTK,
  // which makes xterm measure huge cells and visibly spaces out every glyph.
  return LEGACY_TERMINAL_FONTS.has(value) || value.includes("ui-monospace");
}

export const defaultEditorSettings: EditorSettings = {
  showStatusBar: true,
  showToolBar: true,
  showTabIcons: true,

  fontSize: 14,
  fontFamily: "'Monaspace Argon', 'Fira Code', 'Cascadia Code', monospace",
  fontWeight: "normal",
  fontLigatures: true,
  lineHeight: 21,

  tabSize: 2,
  insertSpaces: true,
  detectIndentation: true,
  trimAutoWhitespace: true,

  wordWrap: "off",
  wordWrapColumn: 80,
  wrappingIndent: "same",
  wrappingStrategy: "simple",

  lineNumbers: "on",
  lineNumbersMinChars: 5,
  renderLineHighlight: "line",
  renderLineHighlightOnlyWhenFocus: false,

  minimap: {
    enabled: false,
    maxColumn: 120,
    renderCharacters: true,
    showSlider: "mouseover",
    scale: 1,
    side: "right",
  },

  scrollbar: {
    vertical: "auto",
    horizontal: "auto",
    verticalScrollbarSize: 10,
    horizontalScrollbarSize: 10,
    useShadows: true,
    alwaysConsumeMouseWheel: true,
  },

  overviewRulerLanes: 3,
  overviewRulerBorder: true,

  glyphMargin: true,
  folding: true,
  foldingStrategy: "auto",
  showFoldingControls: "mouseover",
  foldingHighlight: true,
  foldingImportsByDefault: false,

  matchBrackets: "always",

  cursorStyle: "line",
  cursorWidth: 2,
  cursorBlinking: "smooth",
  cursorSmoothCaretAnimation: "on",
  cursorSurroundingLines: 0,
  cursorSurroundingLinesStyle: "default",

  selectionClipboard: true,
  copyWithSyntaxHighlighting: true,
  emptySelectionClipboard: true,

  multiCursorModifier: "alt",
  multiCursorPaste: "spread",
  multiCursorLimit: 10000,

  quickSuggestions: { other: true, comments: false, strings: false },
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: "on",
  acceptSuggestionOnCommitCharacter: true,
  suggestSelection: "recentlyUsedByPrefix",
  tabCompletion: "off",
  snippetSuggestions: "inline",
  inlineSuggest: { enabled: true, showToolbar: "onHover" },
  suggestFontSize: 14,
  suggestLineHeight: 24,

  renderWhitespace: "selection",
  renderControlCharacters: false,
  renderIndentGuides: true,
  renderFinalNewline: "on",
  renderValidationDecorations: "on",

  bracketPairColorization: { enabled: true, independentColorPoolPerBracketType: false },

  unicodeHighlight: {
    ambiguousCharacters: true,
    invisibleCharacters: true,
    nonBasicASCII: false,
  },

  stickyScroll: { enabled: true, maxLineCount: 5 },

  inlayHints: { enabled: "on", fontSize: 14, fontFamily: "" },

  autoSave: "off",
  autoSaveDelay: 1000,
  formatOnSave: false,
  formatOnType: false,
  formatOnPaste: false,
  autoClosingBrackets: "languageDefined",
  autoClosingQuotes: "languageDefined",
  autoClosingOvertype: "always",
  autoClosingDelete: "always",
  autoIndent: "advanced",
  dragAndDrop: true,
  selectionHighlight: true,
  occurrencesHighlight: "singleFile",
  codeLens: true,
  codeLensFontFamily: "",
  codeLensFontSize: 14,
  parameterHints: { enabled: true, cycle: true },
  hover: { enabled: true, delay: 300, sticky: true },
  links: true,

  smoothScrolling: true,
  scrollBeyondLastLine: true,
  scrollBeyondLastColumn: 5,
  mouseWheelZoom: true,
  mouseWheelScrollSensitivity: 1,
  fastScrollSensitivity: 5,
  padding: { top: 0, bottom: 0 },

  defaultShell: "",
  terminalFontSize: 13,
  terminalFontFamily: SYSTEM_TERMINAL_FONT,
  terminalCursorStyle: "bar",
  terminalCursorWidth: 2,
  terminalCursorBlink: true,
  terminalLineHeight: 1.3,
  terminalLetterSpacing: 0,
  terminalSmoothScroll: true,
  terminalMinimumContrast: 1,
  terminalScrollback: 5000,
  terminalHeight: 260,

  maxTokenizationLineLength: 20000,
  largeFileOptimizations: true,
  experimentalWhitespaceRendering: "svg",
  useTabStops: true,
  wordBasedSuggestions: "currentDocument",
  semanticTokens: true,
  roundedSelection: true,
  hideCursorInOverviewRuler: false,
  colorDecorators: true,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Deep-merges a persisted settings object over the defaults. Unknown keys are
 * kept (so a newer schema never destroys a downgrade's settings), nested plain
 * objects are merged key-by-key, and anything that is not an object falls back
 * to the defaults instead of throwing.
 *
 * Exported because the merge rules are the contract that makes settings
 * forward-compatible - they are covered by hooks/useEditorSettings.test.ts.
 */
export function mergeSettings<T extends object>(defaults: T, saved: unknown): T {
  if (!isPlainObject(saved)) return { ...defaults };

  const defaultRecord = defaults as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...defaultRecord };
  for (const [key, value] of Object.entries(saved)) {
    const defaultValue = defaultRecord[key];
    merged[key] =
      isPlainObject(defaultValue) && isPlainObject(value)
        ? mergeSettings(defaultValue, value)
        : value;
  }
  return merged as T;
}

function load(): EditorSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...defaultEditorSettings };
    // Deep merge so new nested settings (minimap/scrollbar/terminal/etc.) get
    // defaults without clobbering the user's existing saved preferences.
    const merged = mergeSettings(defaultEditorSettings, JSON.parse(raw));
    if (isLegacyTerminalFont(merged.terminalFontFamily)) {
      merged.terminalFontFamily = SYSTEM_TERMINAL_FONT;
    }
    if (merged.terminalLetterSpacing === 4) {
      merged.terminalLetterSpacing = 0;
    }
    return merged;
  } catch {
    return { ...defaultEditorSettings };
  }
}

/** How long a burst of setting changes is coalesced before it hits disk. */
export const SETTINGS_SAVE_DEBOUNCE_MS = 250;

/** Writes the current settings synchronously. Used by the debounce and the
 *  close-guard flush; exported so the persistence contract is testable. */
export function saveSettings(settings: EditorSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    // Private browsing / quota: settings simply won't persist, never crash.
    console.warn("Failed to persist editor settings", error);
  }
}

export function useEditorSettings(workspaceRoot?: string | null) {
  // The user layer is the source of truth for edits; the workspace layer
  // (<root>/.mervcode/settings.json) is merged over it for the effective value.
  // Edits always land in the user layer, never in the project.
  const [settings, setSettings] = useState<EditorSettings>(load);
  const [workspaceSettings, setWorkspaceSettings] = useState<EditorSettings | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Persistence is debounced: a slider drag fires dozens of change events, and
  // JSON.stringify(~200 fields) + a synchronous localStorage write per event is
  // pure main-thread jank for a value that lands on disk once anyway. See
  // docs/AUDIT_SUGGESTIONS.md B3.
  const latestRef = useRef(settings);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persist = useCallback((next: EditorSettings) => {
    saveSettings(next);
    // The Go-owned file is the real home of the settings (exportable,
    // versionable, survives a webview reset); localStorage stays as an offline
    // mirror for browser previews where there is no backend.
    try {
      void Promise.resolve(SaveSettings(JSON.stringify(next))).catch(() => undefined);
    } catch {
      // No Wails runtime (plain browser preview): localStorage is the store.
    }
  }, []);

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    persist(latestRef.current);
  }, [persist]);

  // Hydrate from the backend. Until it answers, nothing is written - a
  // mount-time save would otherwise overwrite the file with defaults.
  const hydrate = useCallback(async () => {
    try {
      const remote = await GetSettings();
      const trimmed = (remote ?? "").trim();
      if (trimmed) {
        setSettings(mergeSettings(defaultEditorSettings, JSON.parse(trimmed) as unknown));
      } else {
        // First run with the file backend: seed it from localStorage so an
        // existing user's settings survive the move.
        const local = window.localStorage.getItem(STORAGE_KEY);
        if (local) await SaveSettings(local);
      }
    } catch {
      // Browser preview / no backend: localStorage keeps working.
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    latestRef.current = settings;
    if (!hydrated) return;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      persist(settings);
    }, SETTINGS_SAVE_DEBOUNCE_MS);
  }, [settings, hydrated, persist]);

  // Workspace layer: loaded per root, merged over the user layer, and dropped
  // when no workspace is open.
  useEffect(() => {
    let cancelled = false;
    if (!workspaceRoot) {
      setWorkspaceSettings(null);
      return;
    }
    void (async () => {
      try {
        const remote = await GetWorkspaceSettings(workspaceRoot);
        if (cancelled) return;
        const trimmed = (remote ?? "").trim();
        setWorkspaceSettings(
          trimmed ? mergeSettings(defaultEditorSettings, JSON.parse(trimmed) as unknown) : null,
        );
      } catch {
        if (!cancelled) setWorkspaceSettings(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  // A window that is hidden or torn down (Wails quit path included) must not
  // lose the last debounced write.
  useEffect(() => {
    const onPageHide = () => flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        persist(latestRef.current);
      }
    };
  }, [flush, persist]);

  const updateSettings = useCallback((patch: Partial<EditorSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings({ ...defaultEditorSettings });
  }, []);

  const effective = useMemo(
    () => (workspaceSettings ? mergeSettings(settings, workspaceSettings) : settings),
    [settings, workspaceSettings],
  );

  return {
    settings: effective,
    updateSettings,
    resetSettings,
    flush,
    /** Re-reads the persisted settings (used after an import). */
    reload: hydrate,
    // True when the project overrides at least one setting, so the panel can
    // say so instead of showing a value the user cannot change here.
    hasWorkspaceOverrides: workspaceSettings !== null,
    workspaceRoot,
  };
}
