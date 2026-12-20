import * as monaco from "monaco-editor";
import { registerFileLinks } from "./linkProvider";
import { conf as tsConf, language as tsLanguage } from "monaco-editor/esm/vs/basic-languages/typescript/typescript";
import { conf as jsConf, language as jsLanguage } from "monaco-editor/esm/vs/basic-languages/javascript/javascript";

let initialized = false;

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
    document.fonts.ready
      .then(() => monaco.editor.remeasureFonts())
      .catch(() => undefined);
  }

  // Themes mirror the CSS design tokens in index.css so the editor surface
  // blends with the shell instead of using Monaco's stock #1e1e1e palette.
  monaco.editor.defineTheme("merv-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6a9955", fontStyle: "italic" },
      { token: "keyword", foreground: "c586c0" },
      { token: "string", foreground: "ce9178" },
      { token: "number", foreground: "b5cea8" },
      { token: "type", foreground: "4ec9b0" },
    ],
    colors: {
      "editor.background": "#000000",
      "editor.foreground": "#e4e4e4",
      "editor.lineHighlightBackground": "#141414",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#6e7681",
      "editorLineNumber.activeForeground": "#cccccc",
      "editorCursor.foreground": "#f5f5f5",
      "editor.selectionBackground": "#264f78",
      "editor.inactiveSelectionBackground": "#2c3440",
      "editor.selectionHighlightBackground": "#3b82f626",
      "editor.wordHighlightBackground": "#ffffff1f",
      "editor.wordHighlightStrongBackground": "#00497266",
      "editor.findMatchBackground": "#9e6a03",
      "editor.findMatchHighlightBackground": "#ea5c0055",
      "editorIndentGuide.background1": "#1f1f1f",
      "editorIndentGuide.activeBackground1": "#3a3a3a",
      "editorWhitespace.foreground": "#262626",
      "editorBracketMatch.background": "#0d3a58",
      "editorBracketMatch.border": "#555555",
      "editorGutter.background": "#000000",
      "editorOverviewRuler.border": "#00000000",
      "editorWidget.background": "#000000",
      "editorWidget.border": "#333333",
      "editorSuggestWidget.background": "#000000",
      "editorSuggestWidget.border": "#333333",
      "editorSuggestWidget.selectedBackground": "#202020",
      "editorSuggestWidget.highlightForeground": "#60a5fa",
      "editorHoverWidget.background": "#000000",
      "editorHoverWidget.border": "#333333",
      "editorHoverWidget.statusBarBackground": "#000000",
      "input.background": "#000000",
      "input.border": "#333333",
      "input.foreground": "#e4e4e4",
      "dropdown.background": "#000000",
      "dropdown.border": "#333333",
      "list.hoverBackground": "#141414",
      "list.activeSelectionBackground": "#202020",
      "list.inactiveSelectionBackground": "#141414",
      "menu.background": "#000000",
      "menu.foreground": "#e4e4e4",
      "menu.border": "#333333",
      "menu.selectionBackground": "#202020",
      "menu.selectionForeground": "#e4e4e4",
      "menu.separatorBackground": "#333333",
      "quickInput.background": "#000000",
      "quickInput.foreground": "#e4e4e4",
      "quickInputList.focusBackground": "#202020",
      "quickInputList.focusForeground": "#e4e4e4",
      "peekView.border": "#3b82f6",
      "peekViewEditor.background": "#000000",
      "peekViewResult.background": "#000000",
      "peekViewResult.selectionBackground": "#202020",
      "peekViewTitle.background": "#000000",
      "editorStickyScroll.background": "#000000",
      "scrollbarSlider.background": "#ffffff2e",
      "scrollbarSlider.hoverBackground": "#ffffff47",
      "scrollbarSlider.activeBackground": "#ffffff5c",
      "minimap.background": "#000000",
      "editorError.foreground": "#f14c4c",
      "editorWarning.foreground": "#cca700",
      "editorInfo.foreground": "#3794ff",
      "editorLink.activeForeground": "#4daafc",
    },
  });

  monaco.editor.defineTheme("merv-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#1a1a1a",
      "editor.lineHighlightBackground": "#f5f5f5",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#8c8c8c",
      "editorLineNumber.activeForeground": "#1a1a1a",
      "editorCursor.foreground": "#1a1a1a",
      "editor.selectionBackground": "#add6ff",
      "editor.inactiveSelectionBackground": "#ececec",
      "editor.selectionHighlightBackground": "#0078d41f",
      "editor.findMatchBackground": "#f8d7a3",
      "editor.findMatchHighlightBackground": "#fce7c8",
      "editorIndentGuide.background1": "#e5e5e5",
      "editorIndentGuide.activeBackground1": "#b0b0b0",
      "editorWhitespace.foreground": "#d8d8d8",
      "editorBracketMatch.background": "#ececec",
      "editorBracketMatch.border": "#9e9e9e",
      "editorGutter.background": "#ffffff",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#d4d4d4",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.border": "#d4d4d4",
      "editorSuggestWidget.selectedBackground": "#efefef",
      "editorSuggestWidget.highlightForeground": "#0066bf",
      "editorHoverWidget.background": "#ffffff",
      "editorHoverWidget.border": "#d4d4d4",
      "input.background": "#ffffff",
      "input.border": "#c9c9c9",
      "input.foreground": "#1a1a1a",
      "dropdown.background": "#ffffff",
      "dropdown.border": "#c9c9c9",
      "list.hoverBackground": "#f2f2f2",
      "list.activeSelectionBackground": "#e8e8e8",
      "list.inactiveSelectionBackground": "#f2f2f2",
      "scrollbarSlider.background": "#64646455",
      "scrollbarSlider.hoverBackground": "#64646477",
      "scrollbarSlider.activeBackground": "#64646499",
      "minimap.background": "#ffffff",
      "editorError.foreground": "#d13438",
      "editorWarning.foreground": "#9b7100",
      "editorInfo.foreground": "#0066bf",
      "editorLink.activeForeground": "#0066bf",
    },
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