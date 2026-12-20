# Component Inventory

All components live under `frontend/src/components/editor/` unless noted. This is a
behavioral inventory, not an exhaustive JSX listing.

## Shell and chrome

| Component | Responsibility | Notes |
| --- | --- | --- |
| `Header.tsx` | Frameless title bar, window controls, menu, command palette host, git branch, dirty indicator | Uses `window.runtime` minimize/maximize; builds the `Command[]` list. |
| `TopMenu.tsx` | Menu-bar dropdowns | Calls the open-folder and settings callbacks passed by `Home`. |
| `ToolBar.tsx` | Toolbar actions | Layout/terminal/sidebar toggles. |
| `LeftBar.tsx` | Vertical icon rail | Core tabs (Explorer, Search, Source Control), divider, tool tabs (Android, Java & Kotlin, Go), Settings. |
| `Sidebar.tsx` | Panel host | Resizable; switches between panels inside an `ErrorBoundary` keyed by active tab. |
| `StatusBar.tsx` | Bottom status | Cursor, language, branch, dirty count. |
| `Footer.tsx` | Auxiliary status/actions | Complements StatusBar. |
| `EmptyState.tsx` | No-workspace state | Open-folder call to action. |
| `ErrorBoundary.tsx` | Render error containment | Wraps panels/viewers. |

## Explorer and workspace

| Component | Responsibility |
| --- | --- |
| `ExplorerPanel.tsx` | Lazy tree, file/folder CRUD, rename/delete, context menus, prop-driven open-folder request. |
| `Workspace.tsx` | Alternate/simple workspace tree built on `FolderDialog`, `ReadDir`, `ReadFile`. |
| `FileTabIcons.tsx` | Tab icon selection. |
| `src/editor/iconRegistry.tsx` | Extension/folder → icon mapping driven by `vars/icon.json` plus local SVGs. |

`ExplorerPanel.tsx` is the primary tree (841 lines). `Workspace.tsx` is a simpler
older tree component; verify which one the active shell mounts before changing tree
behavior.

## Tabs and editor area

| Component | Responsibility |
| --- | --- |
| `EditorArea.tsx` | Composes tabs + active view; renders empty state. |
| `TabBar.tsx` | Tab strip, drag reorder, dirty markers, close buttons. |
| `TabContextMenu.tsx` | Context actions (close, close others, reveal). |
| `FileViewer.tsx` | Routes a tab to Editor/ImageViewer/SpreadSheetViewer/media viewers. |
| `Editor.tsx` (page) | Monaco host and feature lifecycle. |
| `ImageViewer.tsx` (page) | Zoomable image preview from data URI/base64. |
| `SpreadSheetViewer.tsx` (page) | CSV/TSV table preview with search. |
| `SettingsPanel.tsx` | Full-window schema-driven settings page with search, section/group navigation, confirmation reset, and Back/Esc return. |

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

| Component | Responsibility |
| --- | --- |
| `Toggle.tsx` | Animated on/off switch (uses `motion/react`). |
| `Slider.tsx` | Range input with value readout. |
| `Select.tsx` | Styled dropdown used by the settings schema. |

## Supporting frontend modules

| Module | Responsibility |
| --- | --- |
| `hooks/useTabManager.ts` | Tab state, dirty tracking, drag reorder, cycling. |
| `hooks/useFileOps.ts` | Open/save via Wails, line reveal. |
| `hooks/useEditorSettings.ts` | Settings load/merge/update/persist. |
| `lib/persistence.ts` | Last root + project state load/save wrappers. |
| `lib/backendLog.ts` | Global Wails call tracing. |
| `editor/lsp/*` | LSP client. |
| `editor/lint/*` | Lint runner. |
| `editor/monaco/*` | Registry, setup, options, providers, languages. |
| `editor/settingsSchema.ts` | Settings UI schema. |
| `contexts/ThemeContext.tsx` | Theme state. |
| `vars/sideBarTabs.ts` | Left rail tab definitions (Explorer, Search, Source Control, Android, Java & Kotlin, Go, C/C++, Rust). |
| `editor/monaco/languages/rust.ts` | Rust language module: rust-analyzer LSP, rustfmt formatting via `FormatDocument`, on-save Clippy lint markers. |
| `vars/file_folder_icon_map.ts` | Extension/folder name → imported SVG icon map. |
| `vars/footerLangMap.ts` | Extension → human-readable language label for the footer/status bar. |
| `monaco-basic-languages.d.ts`, `vite-env.d.ts` | Ambient type declarations only (no runtime code). |

## Duplication / dead-code notes

- `Workspace.tsx` and `ExplorerPanel.tsx` overlap. Confirm mount points before
  changing file-tree behavior; keeping both risks divergent behavior.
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
