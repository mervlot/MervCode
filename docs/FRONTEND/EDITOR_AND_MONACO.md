# Editor and Monaco

## Editor host (`pages/Editor.tsx`)

`Editor.tsx` creates one Monaco editor instance per open file and manages language
features for the **active** tab only.

### Model lifecycle

- A model is created (or reused across remounts) via `monaco.editor.createModel`.
- URI is derived from the file path with `toFileUri`.
- Language ID comes from `detectLang`/the tab's language.
- The editor is created with `automaticLayout: true`, the current theme, and
  `toMonacoOptions(settings)`.
- On unmount: LSP cleanup, content/blur subscriptions disposed, editor disposed, and
  the model disposed if it was created here.

### Active-tab feature gating

```mermaid
flowchart TD
    A[Tab becomes active] --> B{lspCleanupRef exists<br/>and same lang+root?}
    B -- yes --> C[Keep features]
    B -- no --> D[Run previous cleanup]
    D --> E[applyLanguageFeatures]
    E --> F[registry[lang].lsp/formatter/linter]
    A2[Tab becomes inactive] --> G[Run cleanup, keep model]
```

This prevents hidden tabs from holding LSP documents or spawning duplicate servers.

### Save and formatting

Custom Monaco action `merv-save-file`:

1. If `formatOnSave` is enabled, run `editor.action.formatDocument`.
2. Re-read the model value.
3. Call the `onSave` prop.

Auto-save modes:

- `afterDelay`: debounced by `autoSaveDelay`; formats if `formatOnSave`.
- `onFocusChange`: save on editor blur.
- `onWindowChange`: save on window blur.

`Ctrl/Cmd+Alt+F` always triggers `editor.action.formatDocument`.

### Cursor and change events

- `onDidChangeCursorPosition` updates the status bar.
- `onDidChangeContent` notifies `Home.tsx` (live content), and logs a summarized diff.

### Zoom handling

`Home.tsx` listens to `monaco.editor.EditorZoom` changes, converts the effective font
size into the persisted `fontSize` setting, and resets the zoom multiplier so it does
not double-apply. `mouseWheelZoom` is the setting that enables Ctrl+wheel zoom.

## Monaco setup (`editor/monaco/setup.ts`)

- Runs once (`initialized` flag).
- Registers the file-link provider.
- Imports basic-language TS/JS contributions.
- Re-measures fonts after `document.fonts.ready` so Monaspace's asynchronously loaded
  metrics do not desync the caret.

Workers are wired in `main.tsx` with Vite `?worker` imports for editor, CSS, HTML,
JSON, and TypeScript.

## Language registry

`editor/monaco/registry.ts` maps Monaco language IDs to `MonacoLanguage` modules:

| Monaco ID | Module | Backend toolchain | Status |
| --- | --- | --- | --- |
| `go` | `languages/go.ts` | `go` | Working |
| `typescript` | `languages/typescriptFamily.ts` | `typescript` | Working |
| `typescriptreact` | `languages/typescriptFamily.ts` | `typescript` | Working |
| `javascript` | `languages/typescriptFamily.ts` | `typescript` | Working |
| `javascriptreact` | `languages/typescriptFamily.ts` | `typescript` | Working |
| `java` | `languages/java.ts` | **none registered** | Fails at runtime |
| `kotlin` | `languages/kotlin.ts` | **none registered** | Fails at runtime |

`MonacoLanguage` contract (`types.ts`):

```ts
interface MonacoLanguage {
  id: string;
  setup?(): void;
  formatter?(model): Promise<TextEdit[]>;
  diagnostics?(model): void;
  linter?(model): (() => void) | void;
  lsp?(editor, model, rootPath?): (() => void) | void;
}
```

## Detection and language IDs

`editor/detectLang.ts` maps extensions:

- `ts` → `typescript`, `tsx` → `typescriptreact`
- `js`/`mjs`/`cjs` → `javascript`, `jsx` → `javascriptreact`
- `go` → `go`
- `java` → `java`
- `kt`/`kts` → `kotlin`
- plus JSON, Markdown, HTML, CSS, Python, Rust, PHP, and fallbacks.

`editor/languageIds.ts` canonicalizes the TS family to the single backend
`typescript` toolchain and provides display labels. This is the boundary where
Monaco IDs must not leak into backend calls.

## Formatting (`editor/monaco/apply.ts`)

- Registers **one** formatting provider per concrete Monaco language, ever.
- Why: Monaco formatting providers are global per language; per-tab registration
  caused duplicate Prettier calls and stale closures.
- The provider calls `registry[language].formatter(model)`.
- Results are returned as Monaco `TextEdit[]`.

## Custom keybindings (`editor/keybinding.ts`)

`getCustomActions({ onSave })` returns Monaco actions:

| Action id | Keybinding | Behavior |
| --- | --- | --- |
| `merv-save-file` | `Ctrl/Cmd+S` | Reads the editor value and calls `onSave`. |

`Home.tsx` looks up this action and runs it from the global `keydown` handler so
format-on-save still applies when focus is outside the editor. Additional editor
actions (run code, format) are intended to be added here.

## Unused / duplicate dependencies

`@monaco-editor/react` is declared but `Editor.tsx` uses the raw `monaco-editor`
API directly. Removing the wrapper reduces bundle surface unless it is adopted
deliberately.

## Options mapping (`toMonacoOptions.ts`)

- Converts `EditorSettings` to `monaco.editor.IStandaloneCodeEditor` options.
- `toModelOptions()` extracts model-level settings (`tabSize`, `insertSpaces`,
  `trimAutoWhitespace`, etc.) for `ITextModel.updateOptions`.
- Settings are applied at creation and on every change.
- Fields deliberately renamed during mapping include `renderIndentGuides` and
  `semanticTokens`.

## File links (`linkProvider.ts` + `fileLinks.go`)

- Provides clickable file paths in the editor.
- Resolves relative links against the model/workspace.
- Uses backend existence checks.
- Opens targets through the tab system.

## Syntax and theming

- Monaco themes are `merv-dark` / `merv-light`, both built by one
  `editorColors(palette)` function in `editor/monaco/setup.ts` from
  `lib/tokens.ts`, so the editor surface always matches the shell. Selection,
  hover, widgets and lists are neutral; Ice Blue appears only on find matches
  and the peek-view border.
- Fonts come from `index.css` `@font-face` declarations (Monaspace variants).
- Ligatures default on (`fontLigatures: true`).
- Custom cursors/theme tokens are CSS-driven.

## Known limitations

- No semantic tokens provider to Monaco (LSP semantic tokens are not wired).
- No signature help, rename, code actions, document symbols, or inlay hints.
- No diff editor, split view, or multi-cursor-specific UI.
- Java/Kotlin modules register providers that cannot succeed because the backend
  toolchain is missing.
- Model disposal is per-editor; reopening a file recreates a model unless reused in
  the same mount.
