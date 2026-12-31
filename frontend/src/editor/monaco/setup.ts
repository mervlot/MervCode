import * as monaco from "monaco-editor";
import {
  conf as jsConf,
  language as jsLanguage,
} from "monaco-editor/esm/vs/basic-languages/javascript/javascript";
import {
  conf as tsConf,
  language as tsLanguage,
} from "monaco-editor/esm/vs/basic-languages/typescript/typescript";
import { registerFileLinks } from "./linkProvider";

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
    document.fonts.ready.then(() => monaco.editor.remeasureFonts()).catch(() => undefined);
  }

  // Themes mirror the CSS design tokens in index.css so the editor surface
  // blends with the shell instead of using Monaco's stock #1e1e1e palette.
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
    colors: {
      "editor.background": "#1b1e23",
      "editor.foreground": "#e3e6eb",
      "editor.lineHighlightBackground": "#1f232a",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#6b7382",
      "editorLineNumber.activeForeground": "#c6ccd6",
      "editorCursor.foreground": "#e3e6eb",
      "editor.selectionBackground": "#4c8fe84d",
      "editor.inactiveSelectionBackground": "#4c8fe829",
      "editor.selectionHighlightBackground": "#ffffff14",
      "editor.wordHighlightBackground": "#ffffff14",
      "editor.wordHighlightStrongBackground": "#ffffff21",
      "editor.findMatchBackground": "#4c8fe866",
      "editor.findMatchHighlightBackground": "#4c8fe840",
      "editorIndentGuide.background1": "#2a3038",
      "editorIndentGuide.activeBackground1": "#3f4855",
      "editorWhitespace.foreground": "#2f353e",
      "editorBracketMatch.background": "#262b32",
      "editorBracketMatch.border": "#4a5361",
      "editorGutter.background": "#1b1e23",
      "editorOverviewRuler.border": "#00000000",
      "editorWidget.background": "#1f2329",
      "editorWidget.border": "#353c46",
      "editorSuggestWidget.background": "#1f2329",
      "editorSuggestWidget.border": "#353c46",
      "editorSuggestWidget.selectedBackground": "#2a3038",
      "editorSuggestWidget.highlightForeground": "#82b4f8",
      "editorHoverWidget.background": "#1f2329",
      "editorHoverWidget.border": "#353c46",
      "editorHoverWidget.statusBarBackground": "#1f2329",
      "input.background": "#262b32",
      "input.border": "#353c46",
      "input.foreground": "#e3e6eb",
      "input.placeholderForeground": "#59616f",
      "dropdown.background": "#1f2329",
      "dropdown.border": "#353c46",
      "list.hoverBackground": "#22262d",
      "list.activeSelectionBackground": "#2a3038",
      "list.inactiveSelectionBackground": "#22262d",
      "menu.background": "#1f2329",
      "menu.foreground": "#e3e6eb",
      "menu.border": "#353c46",
      "menu.selectionBackground": "#2a3038",
      "menu.selectionForeground": "#e3e6eb",
      "menu.separatorBackground": "#2a3038",
      "quickInput.background": "#1f2329",
      "quickInput.foreground": "#e3e6eb",
      "quickInputList.focusBackground": "#2a3038",
      "quickInputList.focusForeground": "#e3e6eb",
      "peekView.border": "#4c8fe8",
      "peekViewEditor.background": "#1f2329",
      "peekViewResult.background": "#1f2329",
      "peekViewResult.selectionBackground": "#2a3038",
      "peekViewTitle.background": "#1f2329",
      "editorStickyScroll.background": "#1b1e23",
      "scrollbarSlider.background": "#ffffff1f",
      "scrollbarSlider.hoverBackground": "#ffffff33",
      "scrollbarSlider.activeBackground": "#ffffff47",
      "minimap.background": "#1b1e23",
      "editorError.foreground": "#e06c75",
      "editorWarning.foreground": "#d9a94e",
      "editorInfo.foreground": "#82b4f8",
      "editorLink.activeForeground": "#82b4f8",
    },
  });

  monaco.editor.defineTheme("merv-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#1f2430",
      "editor.lineHighlightBackground": "#f5f7fa",
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": "#8b93a1",
      "editorLineNumber.activeForeground": "#4b5464",
      "editorCursor.foreground": "#1f2430",
      "editor.selectionBackground": "#3b7bd433",
      "editor.inactiveSelectionBackground": "#3b7bd41f",
      "editor.selectionHighlightBackground": "#3b7bd418",
      "editor.findMatchBackground": "#3b7bd44d",
      "editor.findMatchHighlightBackground": "#3b7bd429",
      "editorIndentGuide.background1": "#e6e9ef",
      "editorIndentGuide.activeBackground1": "#b9c0cc",
      "editorWhitespace.foreground": "#d6dbe3",
      "editorBracketMatch.background": "#eef2f7",
      "editorBracketMatch.border": "#98a1b0",
      "editorGutter.background": "#ffffff",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#ccd2dc",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.border": "#ccd2dc",
      "editorSuggestWidget.selectedBackground": "#eef2f7",
      "editorSuggestWidget.highlightForeground": "#2f6ec4",
      "editorHoverWidget.background": "#ffffff",
      "editorHoverWidget.border": "#ccd2dc",
      "input.background": "#ffffff",
      "input.border": "#ccd2dc",
      "input.foreground": "#1f2430",
      "input.placeholderForeground": "#98a1b0",
      "dropdown.background": "#ffffff",
      "dropdown.border": "#ccd2dc",
      "list.hoverBackground": "#f0f2f6",
      "list.activeSelectionBackground": "#e5ebf3",
      "list.inactiveSelectionBackground": "#f0f2f6",
      "scrollbarSlider.background": "#64748b40",
      "scrollbarSlider.hoverBackground": "#64748b66",
      "scrollbarSlider.activeBackground": "#64748b80",
      "minimap.background": "#ffffff",
      "editorError.foreground": "#cf5a62",
      "editorWarning.foreground": "#a8761c",
      "editorInfo.foreground": "#2f6ec4",
      "editorLink.activeForeground": "#2f6ec4",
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
