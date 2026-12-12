# App Shell (`Home.tsx`)

`frontend/src/pages/Home.tsx` (515 lines) is the IDE shell. It composes the header,
sidebar, editor area, status bar, terminal, dialogs, and command palette, and owns
most cross-cutting state.

## Responsibilities

- Workspace root selection and restoration.
- Tab lifecycle (`useTabManager`).
- File open/save (`useFileOps`).
- Editor/terminal settings (`useEditorSettings`).
- Sidebar width/collapse, terminal visibility, LSP inspector visibility.
- Keyboard shortcuts.
- Workspace persistence (backend registry).
- Before-unload unsaved-changes guard.
- Backend event subscriptions.
- Ctrl+wheel font zoom folding into the persisted `fontSize` setting.
- Synthetic settings tab at `mervcode://settings`.

## Layout

```text
┌──────────────────────────────────────────────────────────────┐
│ Header (frameless window controls, menu, palette, git branch)│
├──────┬───────────────────────────────────────────────────────┤
│ Left │ Sidebar (Explorer/Search/Source Control/Android)      │
│ Bar  │                                                       │
│      ├───────────────────────────────────────────────────────┤
│      │ EditorArea (tabs + active file / settings / viewers)  │
│      │                                                       │
│      ├───────────────────────────────────────────────────────┤
│      │ TerminalPanel (toggleable, resizable)                 │
├──────┴───────────────────────────────────────────────────────┤
│ StatusBar (cursor, language, branch, dirty count, …)         │
└──────────────────────────────────────────────────────────────┘
```

## Workspace lifecycle

1. On mount, load the last root from `localStorage["mervcode.last-root-path"]`.
2. If present, restore it without validating that the directory still exists; the
   explorer reports unreadable roots. Otherwise show the empty state.
3. On root change:
   - Persist the previous project state.
   - Clear tabs/content/explorer state.
   - Load the new project state from the backend registry.
   - Restore tabs, active path, saved/live content, and open directories.
4. Start the backend watcher for the new root (owned by `ExplorerPanel.tsx`, which
   also stops the previous watcher).
5. On changes (debounced 250 ms), persist tabs, active path, and open directories.

Tabs without a loaded project are still usable for single-file editing, but
workspace-level features (search, git, project-root LSP) depend on a root.

## Tab management (`useTabManager`)

Responsibilities:

- `openTab`/`openFile` adds or focuses a tab.
- `closeTab` updates active path and drops content/editor refs.
- `closeAllTabs` clears state.
- `cycleTab` implements Ctrl+Tab order.
- Drag-and-drop reorder via HTML5 drag events.
- Dirty tracking from `savedContent` vs `liveContent`.
- Tab context menu state.

Tabs are plain `FileTab` objects (`name`, `path`, `content?`, `category?`, `isDir`).

## File operations (`useFileOps`)

- Opening uses `InspectAndReadFile`, routing based on `category`:
  - `editor` → Monaco
  - image → `ImageViewer`
  - spreadsheet → `SpreadSheetViewer`
  - settings → `SettingsPanel`
- Saving calls `WriteFile`.
- `openPathByString` resolves a path, optionally jumps to a line, and opens it.
- A retry loop reveals a line after the editor mounts.

## Explorer (`ExplorerPanel.tsx`, 841 lines)

- Renders a lazy directory tree from `ReadDir`.
- Tracks expanded directories (`openDirs`).
- Supports create file/folder, rename, delete, and open.
- Uses a large local SVG icon map plus special folder icons.
- Listens for the `mervcode:open-folder` custom event to launch `FolderDialog`.
- Reports unreadable directories (e.g. cloud placeholders) inline.
- Context menus for file operations.

## Search (`SearchPanel.tsx`)

- Debounced 250 ms on query/root changes.
- Calls `SearchInWorkspace` (backend literal search, max 300 results).
- Groups results by file.
- Clicking a result opens the file at the matched line.
- Shows loading/error/empty states.

## Source control (`SourceControlPanel.tsx`, `Header.tsx`)

- Calls `GitStatus(root)` on mount/refresh.
- Renders branch and changed files with status labels (A/D/R/U/M).
- Clicking a file opens it.
- Header also polls/loads git branch for display.
- No staging or commit actions.

## Status bar and footer

- `StatusBar.tsx` shows cursor position, language, indentation, encoding-ish info,
  branch, and dirty count depending on props.
- `Footer.tsx` provides auxiliary status/actions.

## Dialogs and overlays

- `CommandPalette` — fuzzy command search.
- `ToolChainPrompt` — missing runtime/tool install flow.
- `TabContextMenu` — close/reveal actions.
- `LspInspector` — developer diagnostics.
- Native `confirm()` is used for quit-with-unsaved-changes.

## Backend events

`Home.tsx` subscribes to:

- `toolchain:languageMissing`
- `toolchain:toolsMissing`
- `toolchain:installProgress`

and logs them. **The first two have no Go emitter in the current source**, so they
are dead subscriptions; only `installProgress` actually fires. The watcher event
`workspace-changed` is consumed by `ExplorerPanel.tsx`, not `Home.tsx`.

## Persistence behavior

`persistCurrentProjectState()` snapshots:

- root path and name
- tabs (with current live content)
- active path
- open directories

It is invoked on workspace change, tab/active-path/content changes (debounced), and
`pagehide`. Failures are logged, not surfaced.

## Known gaps

- `Ctrl+,` is advertised but not bound in the keydown handler.
- Save is per-file; no "Save All".
- No split editor, no multi-root workspace UI.
- No drag-and-drop file import from the OS.
- The shell assumes a single window; `OpenSettingsWindow` merely emits an event.
- Persisting tab content can bloat the registry for large files.
