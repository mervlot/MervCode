# App Shell (`Home.tsx`)

`frontend/src/pages/Home.tsx` is the IDE shell. It composes `vscode-workbench`'s
`WorkbenchShell`, `TitleBar` (via `WorkbenchTitleBar`), and `ResizablePane`
primitives with MervCode's activity bar, sidebar, editor area, bottom terminal
panel, status bar, dialogs, and command palette, and owns most cross-cutting state.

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
- Full-window Settings page overlay (state preserved behind it; opened via `Ctrl/Cmd+,`).
- Bottom-panel hide/maximize without unmounting: hiding adds `.merv-panel-hidden` to the
  bottom `ResizablePane`; maximizing adds `.merv-panel-maximized` on the shell root so
  `.merv-editor-column` is hidden via CSS while Monaco tabs stay mounted. The shell
  never receives `panelMaximized={true}`.

## Layout

```text
┌──────────────────────────────────────────────────────────────┐
│ WorkbenchTitleBar (TitleBar slots: menus, cmd center, actions)│
├──────┬───────────────────────────────────────────────────────┤
│ Act. │ Sidebar (ResizablePane: Explorer/Search/Git/tools)    │
│ Bar  ├───────────────────────────────────────────────────────┤
│      │ EditorArea (EditorTabs + toolbar + active view)       │
│      │                                                       │
│      ├───────────────────────────────────────────────────────┤
│      │ TerminalPanel (ResizablePane; mounted when hidden)    │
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
- Dirty-tab close paths (button, middle-click, `Ctrl+W`, context-menu Close/Others/To
  Right/All) stay synchronous: clean tabs close immediately; dirty tabs set
  `pendingDiscard` and open `DiscardChangesDialog` (shadcn `AlertDialog`).
  `confirmPendingDiscard()` performs the deferred close and `cancelPendingDiscard()`
  dismisses it. `revealTabInExplorer` issues a state-driven `{ path, nonce }` request.

Tabs are plain `FileTab` objects (`name`, `path`, `content?`, `category?`, `isDir`).

## File operations (`useFileOps`)

- Opening uses `InspectAndReadFile`, routing based on `category`:
  - `editor` → Monaco
  - image → `ImageViewer`
  - spreadsheet → `SpreadSheetViewer`
- Saving calls `WriteFile`.
- `openPathByString` resolves a path, optionally jumps to a line, and opens it.
- A retry loop reveals a line after the editor mounts.

## Explorer (`ExplorerPanel.tsx`)

- Renders a lazy directory tree from `ReadDir`.
- Expanded directories (`openDirs`) are owned by `Home` and passed down as the
  single source of truth; clicks call `onOpenDirsChange` directly instead of
  running a local-state sync effect, preventing expand/collapse flicker.
- Open dirs persist per project in the order opened, are saved immediately on
  toggle (serialized so older snapshots cannot overwrite newer ones), and are
  flushed before switching roots. Restored folders reload their children.
- The Explorer `...` actions menu uses shadcn `DropdownMenu`; recent projects
  live under a `Recent` submenu that opens beside the menu on hover/click.
- Supports create file/folder, rename, delete, drag-move, and open.
- Uses a large local SVG icon map plus special folder icons.
- Handles the `openFolderRequest` prop from `Home` (which mounts Explorer
  first) to launch `FolderDialog`.
- Shows a root loading state and a root-open error with Retry/Open Folder/Recent
  projects instead of an empty tree.
- Shows refresh/file-action errors in a dismissible banner with Retry.
- Handles the `revealRequest` (`{ path, nonce }`) prop from `Home` → `Sidebar`, waiting
  for the async root to load before revealing; repeated reveals of the same path retry
  via the changing nonce (no window event is dispatched).
- Owns `StartWatcher`/`StopWatcher` and debounces `workspace-changed` refreshes.
- Context menus for file operations.

## Search (`SearchPanel.tsx`)

- Debounced 250 ms on query/root changes.
- Calls `SearchInWorkspace` (backend literal search, max 300 results).
- Groups results by file and highlights the query in previews.
- A request-id guard drops stale responses; previous results are cleared as soon
  as the query changes so old matches never render under new text.
- Clicking a result opens the file at the matched line.
- Shows loading/error/empty states and hides result groups without a query.

## Source control (`SourceControlPanel.tsx`, `StatusBar.tsx` / workbench shell)

- Calls `GitStatus(root)` on mount/refresh and resets when the root changes.
- Refreshes on `workspace-changed` with a 300 ms debounce.
- A request-id guard drops stale responses.
- Renders branch and changed files with status labels (A/D/R/U/M).
- Clicking a file opens it.
- Status bar loads/displays the git branch for the current workspace.
- No staging or commit actions.

## Status bar and footer

- `StatusBar.tsx` shows cursor position, language, indentation, encoding-ish info,
  branch, and dirty count depending on props.
- `Footer.tsx` is legacy and not mounted by the current shell.

## Dialogs and overlays

- `CommandPalette` — fuzzy command search.
- `ToolchainPrompt` — missing runtime/tool install flow. It checks tools on mount,
  offers automatic installation only when `ToolStatus.autoInstallable` is true,
  otherwise shows manual hints, and re-checks tools after an install.
- `TabContextMenu` — shadcn `ContextMenu` with close/close others/right/all, copy path,
  and reveal actions.
- `DiscardChangesDialog` — shadcn `AlertDialog` for dirty-tab closes.
- `LspInspector` — developer diagnostics (polling while open, shadcn `Dialog`).
- `SettingsPanel` — full-window overlay; reset confirmation uses shadcn `AlertDialog`.
- Explorer create/rename/delete prompts use shadcn `Dialog`/`AlertDialog`; only the
  browser-native `beforeunload` unsaved-changes guard remains native (in-app close
  flows use the discard dialog).

## Side panels

- Explorer (`ExplorerPanel.tsx`), Search (`SearchPanel.tsx`), Source Control
  (`SourceControlPanel.tsx`).
- Android (`AndroidPanel.tsx`): SDK/tool overrides, devices, scrcpy mirroring,
  app install/launch, file push/pull, and Gradle build/install/launch. Environment
  loading is owned by the parent so the header refresh can force a re-detect.
- Java & Kotlin (`JvmPanel.tsx`): resolved/detected JDKs, Kotlin components and LSP
  override, Gradle status/tasks/actions, managed Gradle install, and KPM.
- Go (`GoPanel.tsx`): selected/managed Go installs, version install/select, tool
  installs, module/workspace info, and build/test/run/cross-compile actions.
- `Sidebar.tsx` hosts every panel behind an `ErrorBoundary` keyed by the active tab.

## Backend events

`Home.tsx` no longer subscribes to toolchain-missing events (there is no backend
emitter for them). The prompt checks tools directly through `CheckLanguageTools`
and listens to `toolchain:installProgress` only while mounted.

Other panel-owned subscriptions:

- `workspace-changed` — `ExplorerPanel.tsx` (tree refresh) and
  `SourceControlPanel.tsx` (git status refresh).
- `android:devicesChanged`, `android:buildOutput` — `AndroidPanel.tsx` sections.
- `gradle:output`, `gradle:installProgress`, `kpm:output` — `JvmPanel.tsx`.
- `go:started`, `go:output`, `go:done`, `go:installProgress` — `GoPanel.tsx`.
- `terminal:output:<id>`, `terminal:exit:<id>` — `TerminalPanel.tsx`.

## Persistence behavior

`persistCurrentProjectState()` snapshots:

- root path and name
- tabs (with current live content)
- active path
- open directories

It is invoked on workspace change, tab/active-path/content changes (debounced), and
`pagehide`. Failures are logged, not surfaced.

## Known gaps

- Save is per-file; no "Save All".
- No split editor, no multi-root workspace UI.
- No drag-and-drop file import from the OS.
- The shell assumes a single window; `OpenSettingsWindow` merely emits an event.
- Persisting tab content can bloat the registry for large files.
