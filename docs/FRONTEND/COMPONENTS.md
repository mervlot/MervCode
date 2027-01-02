# Component Inventory

All components live under `frontend/src/components/editor/` unless noted. This is a
behavioral inventory, not an exhaustive JSX listing.

## Shell and chrome

`Home.tsx` composes the `vscode-workbench` layout primitives (`WorkbenchShell`,
`TitleBar`, `ResizablePane`) with MervCode/shadcn controls. Native OS window
decorations remain (`main.go` `Frameless: false`).

| Component | Responsibility | Notes |
| --- | --- | --- |
| `WorkbenchTitleBar.tsx` | Title bar menus, command center, sidebar/terminal toggles | Uses `vscode-workbench` `TitleBar` slots with shadcn `Menubar`/`Button` and lucide icons. |
| `ActivityBar.tsx` | Vertical icon rail | Explorer, Search, Source Control, Projects, the panels the open project's type needs (Go / Java & Kotlin / Android), Settings. |
| `Sidebar.tsx` | Panel host | Switches between panels inside an `ErrorBoundary` keyed by active tab; wrapped by `ResizablePane` in `Home`. Hosts the Projects tab. |
| `ProjectPicker.tsx` | Project window | Recent list, a generator list + form to scaffold a new project, Open folder with type detection. Drawn as a `fixed inset-0 z-[60]` overlay over the workbench (never instead of it), so the explorer stays mounted and can open a recent or close the folder; `shouldShowPicker` decides when it is up, and it is held back while a saved workspace is still loading. The workbench behind it is dimmed and blurred (`bg-app-surface/80` + `backdrop-blur-sm`) and the panel is centred with `m-auto`. |
| `ProjectsPanel.tsx` | Sidebar Projects tab | Current project card, New project / Open folder / Switch project / Exit project, type chips, recent list. |
| `EditorArea.tsx` | Editor column host | Composes `EditorTabs`, `ToolBar`, active viewer/editor, and empty state; keeps inactive tabs mounted. |
| `EditorSkeleton.tsx` | Quiet placeholder | Faint static rows while a file/workspace/folder is read (no spinner); content fades in over 140 ms (`.merv-fade-in`). |
| `EditorTabs.tsx` | Tab strip | Drag reorder, dirty markers, close buttons, context menu (shadcn `ContextMenu`), middle-click close. |
| `TabContextMenu.tsx` | Shared tab context menu content | Close/close others/close right/close all/copy path/reveal in Explorer. |
| `StatusBar.tsx` | Bottom status | Cursor, language, indentation, branch, dirty count, Source Control entry. |
| `ToolBar.tsx` | Editor toolbar actions | Show/hide controls controlled by editor settings. |
| `EmptyState.tsx` | No-workspace state | Open-folder call to action. |
| `ErrorBoundary.tsx` | Render error containment | Wraps panels/viewers. |
| `DiscardChangesDialog.tsx` | Dirty-tab close confirmation | shadcn `AlertDialog` driven by `useTabManager`'s deferred `pendingDiscard` state. |
| `Footer.tsx` | Legacy auxiliary component | Not mounted by the current shell. |

## Explorer and workspace

| Component | Responsibility |
| --- | --- |
| `ExplorerPanel.tsx` | Lazy tree, file/folder CRUD, rename/delete, dialogs/context menus, prop-driven open-folder and reveal requests. |
| `Workspace.tsx` | Legacy alternate workspace tree; not mounted by the current shell. |
| `FileTabIcons.tsx` | Tab icon selection. |
| `src/editor/iconRegistry.tsx` | Legacy file/dir icon map driven by `vars/icon.json` plus local SVGs. |

`ExplorerPanel.tsx` is the mounted tree. Reveal in Explorer is driven by a
`{ path, nonce }` request passed from `Home` → `Sidebar` → `ExplorerPanel`, which
waits for its root to load; no window event is dispatched.

## Tabs and editor area

| Component | Responsibility |
| --- | --- |
| `EditorArea.tsx` | Composes `EditorTabs`, toolbar, active view; renders empty state and keeps inactive tabs mounted. |
| `EditorTabs.tsx` | Tab strip, drag reorder, dirty markers, close buttons, shadcn context menu. |
| `TabContextMenu.tsx` | Shared context actions (close, close others/right/all, copy path, reveal). |
| `FileViewer.tsx` | Routes a tab to Editor/ImageViewer/SpreadSheetViewer/media viewers. |
| `Editor.tsx` (page) | Monaco host and feature lifecycle. |
| `ImageViewer.tsx` (page) | Zoomable image preview from data URI/base64. |
| `SpreadSheetViewer.tsx` (page) | CSV/TSV table preview with search. |
| `SettingsPanel.tsx` | Full-window schema-driven settings page with shadcn controls, search, section/group navigation, AlertDialog reset confirmation, and Back/Esc return. |

## Search and source control

| Component | Responsibility |
| --- | --- |
| `SearchPanel.tsx` | Debounced workspace search, grouped results, open-at-line. |
| `SourceControlPanel.tsx` | Git status list, branch, status badges, open file. |

## Terminal and Android

| Component | Responsibility |
| --- | --- |
| `TerminalPanel.tsx` | xterm tabs with Fit/WebLinks/Unicode11 addons, backend event bridge. (`addon-clipboard`, `addon-search`, `addon-webgl` are dependencies but not wired here.) |
| `AndroidPanel.tsx` | Parent for Android environment, devices, screen mirroring, app install/launch, file transfer, and build sections. |

## Language tooling UI and side panels

| Component | Responsibility |
| --- | --- |
| `ToolchainPrompt.tsx` | Checks tools, offers automatic install only when `autoInstallable` is true, otherwise shows manual hints; triggers `InstallTools`, listens for progress, and re-checks after install. |
| `JvmPanel.tsx` | JDK selection, Kotlin environment/components + LSP override, Gradle status/tasks/actions, managed Gradle install with progress, and KPM actions. |
| `GoPanel.tsx` | Go installation detection/install/select, tool installation, module/workspace info, build/test/run/cross-compile, streamed output. |
| `RustPanel.tsx` | Rust toolchain/tools probing and rustup component installs, Cargo settings (profile/target/toolchain/offline/locked/features/paths), read-only project inspection, Cargo actions with output/diagnostics/cancel, dependency add/remove, project templates. |
| `AndroidPanel.tsx` + `android/*` | Android SDK/tool overrides, ADB devices, scrcpy, app install/launch, file push/pull, Gradle build/install/launch. |
| `LspInspector.tsx` | Connection/server snapshots, request stats, diagnostics, logs, restart/kill. Polls while open instead of relying on server lifecycle events. |
| `CommandPalette.tsx` | Fuzzy command search and execution. |
| `PlaceHolderPanel.tsx` | Generic empty/placeholder panel body. |

## Shared UI primitives (`components/ui/`)

shadcn/ui components (Radix UI primitives + `cmdk`) restyled to MervCode tokens:
`button`, `checkbox`, `input`, `textarea`, `select`, `slider`, `switch`, `tabs`,
`dialog`, `alert-dialog`, `dropdown-menu`, `context-menu`, `menubar`, `command`,
`scroll-area`, `separator`, `badge`, and `tooltip`. Shared settings-field wrappers
live in `components/controls/` (`SelectField.tsx`). MervCode's palette tokens
(`bg-surface`, `text-secondary`, `bg-accent`, `bg-ice`, `text-accent-ink`, …)
are used directly; shadcn's default palette CSS variables are not imported. The
values come from `lib/tokens.ts` ("Midnight Chocolate"), mirrored in
`index.css` and pinned by `lib/tokens.test.ts`.

## Supporting frontend modules

| Module | Responsibility |
| --- | --- |
| `hooks/useTabManager.ts` | Tab state, dirty tracking, drag reorder, cycling, deferred dirty-discard confirmation (`pendingDiscard`), reveal-in-Explorer request. |
| `hooks/useFileOps.ts` | Open/save via Wails, line reveal. |
| `hooks/useEditorSettings.ts` | Settings load/merge/update/persist. |
| `lib/persistence.ts` | Last root + project state load/save wrappers (tabs, open dirs, `editorState`, `projectType`). |
| `lib/tokens.ts` | The palette: semantic tokens per theme (`PALETTE.dark` / `.light`), `hex8`, and the rules the UI follows (grey state, rare Ice Blue). |
| `lib/projects.ts` | Project types, panels per type, folder-name sanitising, relative time, parent-folder storage. |
| `lib/backendLog.ts` | Global Wails call tracing. |
| `editor/lsp/*` | LSP client. |
| `editor/lint/*` | Lint runner. |
| `editor/monaco/*` | Registry, setup, options, providers, languages. |
| `editor/settingsSchema.ts` | Settings UI schema. |
| `contexts/ThemeContext.tsx` | Theme state. |
| `vars/sideBarTabs.ts` | Left rail tabs: four fixed tabs plus the panels the open project's type lists (`sideBarTabsFor`). |
| `editor/monaco/languages/rust.ts` | Rust language module: rust-analyzer LSP, rustfmt formatting via `FormatDocument`, on-save Clippy lint markers. |
| `vars/file_folder_icon_map.ts` | Extension/folder name → imported SVG icon map. |
| `vars/footerLangMap.ts` | Extension → human-readable language label for the footer/status bar. |
| `monaco-basic-languages.d.ts`, `vite-env.d.ts` | Ambient type declarations only (no runtime code). |

## Duplication / dead-code notes

- `Workspace.tsx`, `Footer.tsx`, and `editor/iconRegistry.tsx` are legacy/unmounted
  code kept out of the active shell; do not route new features through them.
- `FileViewer.tsx` imports `detectLang` directly; keep viewer routing consistent
  when adding new viewers.
- Several dependencies (`@xterm/addon-clipboard`, `@xterm/addon-search`,
  `@xterm/addon-webgl`) are installed; verify each is actually attached before
  claiming the corresponding feature.
- `Greet` binding remains from the Wails template.

## Adding a viewer

1. Add a `category` value in backend `InspectAndReadFile` (if not editor/image/sheet).
2. Extend `FileViewer.tsx` to route that category.
3. Add an `ErrorBoundary` wrapper.
4. Ensure the tab's `category` survives persistence (`workspace_state.go`).
5. Update this inventory and the feature matrix.
