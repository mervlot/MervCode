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
- Terminal (default shell, font, cursor blink, scrollback, height)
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

`editor/settingsSchema.ts` (1583 lines) is a declarative schema:

- Sections: `editor`, `appearance`, `cursor`, `intellisense`, `behavior`, `scrolling`,
  `advanced`.
- Field types include boolean, select, number/slider, color-ish options, and nested
  paths.
- `SettingsPanel.tsx` renders sections, supports search across fields, and shows
  grouped results.
- Each field has getter/setter helpers to read/write nested `EditorSettings` paths.

### Search behavior

- Case-insensitive query.
- Results grouped by section and group title.
- Selecting a result scrolls/activates the section.
- Clearing the query restores normal section navigation.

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
- Sets `document.documentElement[data-theme]`.
- Exposes `theme`, `setTheme`, `toggleTheme`.
- `index.css` defines CSS variables per theme; Tailwind utilities reference them.

## Workspace state

- Last root restored on startup.
- Project tabs/open dirs restored from the backend registry.
- Content is stored with each tab; live content is snapshotted before shutdown.
- Unknown/missing project state is normalized to an empty state.

## Backend tracing

`lib/backendLog.ts` wraps every `window.go.main.App` method at startup:

- Logs method, summarized args, result/rejection, and latency.
- Truncates long strings to 300 chars.
- Enabled by `installBackendTracing()` in `main.tsx`.
- Intended as a development diagnostic, not a security boundary.

## Known issues

- `Ctrl+,` is displayed in the command palette but not bound.
- Settings persistence has no schema version/migration; malformed JSON falls back to
  defaults but partial objects rely on deep merge.
- Terminal settings live in the editor settings object, which is conceptually
  confusing even though it works.
- No settings sync/export/import.
- No per-language settings overrides.
