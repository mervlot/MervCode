import * as monaco from "monaco-editor";
import {
  conf as jsConf,
  language as jsLanguage,
} from "monaco-editor/esm/vs/basic-languages/javascript/javascript";
import {
  conf as tsConf,
  language as tsLanguage,
} from "monaco-editor/esm/vs/basic-languages/typescript/typescript";
import { hex8, PALETTE, type Palette } from "../../lib/tokens";
import { registerFileLinks } from "./linkProvider";

let initialized = false;

/**
 * Monaco colours for one palette. Selection, hover, widgets and lists stay
 * neutral; Ice Blue appears only where something is being *found* (find
 * matches, the peek view) - the same rarity rule the shell follows.
 */
function editorColors(p: Palette): Record<string, string> {
  return {
    "editor.background": p.bg.canvas,
    "editor.foreground": p.text.primary,
    "editor.lineHighlightBackground": p.bg.panel,
    "editor.lineHighlightBorder": "#00000000",
    "editorLineNumber.foreground": p.text.muted,
    "editorLineNumber.activeForeground": p.text.secondary,
    "editorCursor.foreground": p.text.primary,
    "editor.selectionBackground": hex8(p.selection),
    "editor.inactiveSelectionBackground": hex8(p.accent.soft),
    "editor.selectionHighlightBackground": hex8(p.accent.soft),
    "editor.wordHighlightBackground": hex8(p.accent.soft),
    "editor.wordHighlightStrongBackground": hex8(p.accent.softStrong),
    "editor.findMatchBackground": hex8(p.ice.border),
    "editor.findMatchHighlightBackground": hex8(p.ice.soft),
    "editorIndentGuide.background1": p.bg.raised,
    "editorIndentGuide.activeBackground1": p.border.strong,
    "editorWhitespace.foreground": p.bg.raised,
    "editorBracketMatch.background": p.bg.raised,
    "editorBracketMatch.border": p.border.strong,
    "editorGutter.background": p.bg.canvas,
    "editorOverviewRuler.border": "#00000000",
    "editorWidget.background": p.bg.surface,
    "editorWidget.border": p.border.strong,
    "editorSuggestWidget.background": p.bg.surface,
    "editorSuggestWidget.border": p.border.strong,
    "editorSuggestWidget.selectedBackground": p.bg.pressed,
    "editorSuggestWidget.highlightForeground": p.accent.fg,
    "editorHoverWidget.background": p.bg.surface,
    "editorHoverWidget.border": p.border.strong,
    "editorHoverWidget.statusBarBackground": p.bg.surface,
    "input.background": p.bg.surface,
    "input.border": p.border.strong,
    "input.foreground": p.text.primary,
    "input.placeholderForeground": p.text.disabled,
    "dropdown.background": p.bg.surface,
    "dropdown.border": p.border.strong,
    "list.hoverBackground": p.bg.hover,
    "list.activeSelectionBackground": p.bg.pressed,
    "list.inactiveSelectionBackground": p.bg.hover,
    "menu.background": p.bg.surface,
    "menu.foreground": p.text.primary,
    "menu.border": p.border.strong,
    "menu.selectionBackground": p.bg.pressed,
    "menu.selectionForeground": p.text.primary,
    "menu.separatorBackground": p.border.subtle,
    "quickInput.background": p.bg.surface,
    "quickInput.foreground": p.text.primary,
    "quickInputList.focusBackground": p.bg.pressed,
    "quickInputList.focusForeground": p.text.primary,
    "peekView.border": p.ice.base,
    "peekViewEditor.background": p.bg.surface,
    "peekViewResult.background": p.bg.surface,
    "peekViewResult.selectionBackground": p.bg.pressed,
    "peekViewTitle.background": p.bg.surface,
    "editorStickyScroll.background": p.bg.canvas,
    "scrollbarSlider.background": hex8(p.scrollbar.thumb),
    "scrollbarSlider.hoverBackground": hex8(p.scrollbar.thumbHover),
    "scrollbarSlider.activeBackground": hex8(p.scrollbar.thumbHover),
    "minimap.background": p.bg.canvas,
    "editorError.foreground": p.status.danger,
    "editorWarning.foreground": p.status.warning,
    "editorInfo.foreground": p.accent.fg,
    "editorLink.activeForeground": p.accent.fg,
  };
}

export function setupMonaco() {
  if (initialized) return;

  initialized = true;

  registerFileLinks();

  // Custom @font-face webfonts (Monaspace, see index.css) load
  // asynchronously. If Monaco measures character widths before they've
  // finished loading, it caches metrics for whatever the browser fell
  // back to in that instant; when the real font swaps in moments later
  // the visible glyphs change width but Monaco's cached measurements
  // don't, desyncing the caret's pixel position from the actual text
  // (logical cursor position - typing, clicking, arrow keys - is
  // unaffected, since that never depends on font metrics). Re-measuring
  // once every currently-loading font has settled fixes the cache for
  // every already-created editor instance.
  if (typeof document !== "undefined" && document.fonts) {
    document.fonts.ready.then(() => monaco.editor.remeasureFonts()).catch(() => undefined);
  }

  monaco.editor.defineTheme("merv-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7f9a72", fontStyle: "italic" },
      { token: "keyword", foreground: "c99bd6" },
      { token: "string", foreground: "d9a17c" },
      { token: "number", foreground: "b9d4a6" },
      { token: "type", foreground: "6fd0bd" },
    ],
    colors: editorColors(PALETTE.dark),
  });

  monaco.editor.defineTheme("merv-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: editorColors(PALETTE.light),
  });

  monaco.editor.setTheme("merv-dark");

  monaco.languages.register({ id: "typescriptreact", extensions: [".tsx"], aliases: ["TSX"] });
  monaco.languages.setLanguageConfiguration("typescriptreact", tsConf);
  monaco.languages.setMonarchTokensProvider("typescriptreact", tsLanguage);

  monaco.languages.register({ id: "javascriptreact", extensions: [".jsx"], aliases: ["JSX"] });
  monaco.languages.setLanguageConfiguration("javascriptreact", jsConf);
  monaco.languages.setMonarchTokensProvider("javascriptreact", jsLanguage);

  // Monaco bundles its own standalone TypeScript worker (wired up in
  // main.tsx) that runs independently of typescript-language-server via
  // MervCode's LSP bridge. It has no knowledge of the real project's
  // tsconfig.json (jsx, paths, etc.) and defaults to jsx-less compiler
  // options, which is what produces the "Cannot use JSX unless the
  // '--jsx' flag is provided" (17004) error on .tsx/.jsx files, plus
  // duplicate/conflicting diagnostics against the real, project-aware
  // LSP. Since the LSP bridge already supplies accurate
  // hover/completion/definition/diagnostics for these languages, turn
  // off Monaco's own semantic + syntax validation so it only
  // contributes tokenization/basic editing features.
  monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
  });
  monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
  });

  // Keep compiler options sane (jsx included) in case anything still
  // reads them (e.g. future features that re-enable validation).
  monaco.languages.typescript.typescriptDefaults.setCompilerOptions({
    jsx: monaco.languages.typescript.JsxEmit.ReactJSX,
    target: monaco.languages.typescript.ScriptTarget.ESNext,
    module: monaco.languages.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    esModuleInterop: true,
  });
  monaco.languages.typescript.javascriptDefaults.setCompilerOptions({
    jsx: monaco.languages.typescript.JsxEmit.ReactJSX,
    target: monaco.languages.typescript.ScriptTarget.ESNext,
    allowNonTsExtensions: true,
    esModuleInterop: true,
  });
}
