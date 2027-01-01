# Settings and State

## Settings model

`EditorSettings` is defined in `frontend/src/types.ts` and covers:

- Typography (font family/size/weight/ligatures/line height)
- Indentation
- Layout and wrapping
- Line numbers and highlights
- Minimap
- Scrollbars and overview ruler
- Glyph margin and folding
- Bracket matching and colorization
- Cursor and selection
- Multi-cursor
- IntelliSense and inline suggestions
- Whitespace/control characters/indent guides
- Unicode highlighting
- Sticky scroll
- Inlay hints
- Behavior (auto-save, format on save/type/paste, auto-closing, auto-indent,
  drag-and-drop, code lens, parameter hints, hover, links)
- Navigation/scrolling
- Workbench (color theme via `ThemeContext`, status bar, editor toolbar, tab icons)
- Terminal (default shell, font family/size, line height, letter spacing, minimum
  contrast, cursor style/width/blink, smooth scroll, scrollback, panel height)
- Advanced editor options

Defaults live in `hooks/useEditorSettings.ts` (`defaultEditorSettings`). Stored
settings are deep-merged with defaults so new fields appear for existing users.

## Persistence keys

| Key | Data | Writer |
| --- | --- | --- |
| `mervcode:editorSettings` | Full `EditorSettings` JSON | `useEditorSettings` |
| `mervcode:theme` | `"dark"` or `"light"` | `ThemeContext` |
| `mervcode.last-root-path` | Last opened workspace | `lib/persistence.ts` |
| `mervcode.workspace-state` | Legacy workspace blob (read-only) | older builds |

Per-project tabs/open dirs live in the backend registry
(`.mervcode/workspaces.json`). See
[`../BACKEND/WORKSPACE_AND_PERSISTENCE.md`](../BACKEND/WORKSPACE_AND_PERSISTENCE.md).

## `useEditorSettings`

- Loads from `localStorage`, merges with defaults.
- `updateSettings(patch)` supports nested patches (e.g. `minimap.enabled`).
- `resetSettings()` restores defaults.
- Persists on change (debounced or immediate depending on caller; the hook writes on
  each update).

Important: terminal settings are embedded in `EditorSettings`, but they are consumed
by `TerminalPanel.tsx`, not Monaco. Keep them isolated so editor changes do not
accidentally alter terminal behavior.

## Settings UI

`editor/settingsSchema.ts` is a declarative schema:

- Sections: `editor`, `workbench`, `appearance`, `cursor`, `intellisense`, `behavior`,
  `scrolling`, `advanced`, `terminal`.
- Field types include boolean, select, number/slider, theme, and nested paths.
- `SettingsPanel.tsx` is rendered as a full-window page by `Home.tsx` (not an editor
  tab), supports search across fields, and shows grouped results.
- Each field has getter/setter helpers to read/write nested `EditorSettings` paths.
- Controls are shadcn/ui components restyled to MervCode tokens (`Select`, `Slider`,
  `Switch`, `Input`, `Checkbox`, `Button`) wrapped by `components/controls/` where shared.

### Search behavior

- Case-insensitive query.
- Results are rendered inline as editable setting controls grouped by section and
  group title.
- Editing a result applies immediately; clearing the query restores normal
  section navigation.
- `Back` and `Esc` close the full-window page and return to the workspace; the
  page focuses the search field on open.
- **Reset Defaults** asks for confirmation, restores `defaultEditorSettings`, and
  resets the theme to dark, with visual confirmation in the sidebar.

## Monaco mapping

`editor/monaco/toMonacoOptions.ts` translates settings to Monaco:

- Editor options are applied at creation and on every settings change.
- `toModelOptions()` handles model-level options (`tabSize`, `insertSpaces`,
  `trimAutoWhitespace`, `detectIndentation`).
- Renamed fields are translated (e.g. `renderIndentGuides`, `semanticTokens`).

`Editor.tsx` also handles:

- Auto-save modes.
- Format on save.
- Font zoom folding into `fontSize`.
- Theme selection (`vs` / `vs-dark`).

## Theme

`ThemeContext.tsx`:

- Defaults to dark.
- Reads/writes `localStorage["mervcode:theme"]`.
- Sets `document.documentElement[data-theme]` and syncs the native Wails window background colour with the active theme.
- Exposes `theme`, `setTheme`, `toggleTheme`.
- `index.css` defines CSS variables per theme; Tailwind utilities reference them. `html`, `body`, `#root`, and `frontend/index.html` pre-paint styles also use the theme background so no white webview surface shows through.
  - Dark ("Midnight Chocolate"): warm near-black surfaces (`#0a0907` app, `#100e0c` canvas, `#151310` panel, `#1b1915` surface, `#24221d` elevated), off-white type, no gradients or glows. Hover/active/selection are warm greys (`#2e2c27`, `#38352f`).
  - Light: the same ladder on warm paper (`#ede8e0` app, `#faf7f2` canvas), dark warm neutrals for state.
  - Accent: Ice Blue `#c0d6df`, kept rare - unsaved dot, activity-bar open-view rule, brand mark, keyboard focus. The values live in `lib/tokens.ts` and are mirrored in `index.css` (`tokens.test.ts` pins the two).
- Menus, dialogs, tabs and panels appear immediately; motion is reserved for loading indicators and respects `prefers-reduced-motion`.
- Terminal colours come from the same palette (`xtermTheme(mode)` in `TerminalPanel.tsx`), so they follow the active theme.

## Workspace state

- Last root restored on startup.
- Project tabs/open dirs restored from the backend registry. Open dirs keep their
  saved order, restored folders reload their children, and persistence is gated on
  hydration so startup cannot overwrite saved expanded folders with an empty list.
- Content is stored with each tab; live content is snapshotted before shutdown.
- Unknown/missing project state is normalized to an empty state.
- Tab close state in `useTabManager` is synchronous except for dirty tabs: close
  requests set a deferred `pendingDiscard` (`kind`, `paths`, optional `path`) that
  `DiscardChangesDialog` confirms or cancels; confirming applies the close with normal
  active-tab fallback and editor-ref cleanup. Only the browser `beforeunload` guard
  remains native.
- Reveal in Explorer is a state-driven `{ path, nonce }` request from `Home` → `Sidebar`
  → `ExplorerPanel` (awaiting async root load, retryable via nonce), not a window event.

## Backend tracing

`lib/backendLog.ts` wraps every `window.go.main.App` method at startup:

- Logs method, summarized args, result/rejection, and latency.
- Truncates long strings to 300 chars.
- Enabled by `installBackendTracing()` in `main.tsx`.
- Intended as a development diagnostic, not a security boundary.

## Known issues

- Settings persistence has no schema version/migration; malformed JSON falls back to
  defaults but partial objects rely on deep merge.
- Terminal settings live in the editor settings object, which is conceptually
  confusing even though it works.
- No settings sync/export/import.
- No per-language settings overrides.
