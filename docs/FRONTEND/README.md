# Frontend

The frontend is a React 19 + TypeScript single-page application rendered inside the
Wails WebView. It owns layout, editor models, LSP client state, settings, lint
scheduling, and terminal UI. Native work always crosses a Wails binding.

## Stack and entry points

| Item | Value |
| --- | --- |
| Entry | `frontend/src/main.tsx` → `App.tsx` → `pages/Home.tsx` |
| Router | `HashRouter` with a single `/` route (`react-router-dom`) |
| Theme | `contexts/ThemeContext.tsx` (`mervcode:theme`) |
| Styling | `index.css` (Tailwind 4 import + MervCode tokens + Monaspace fonts); shadcn/ui controls styled to MervCode tokens; `vscode-workbench` layout/CSS primitives |
| Editor | Monaco via raw `monaco-editor` (the `@monaco-editor/react` wrapper is installed but unused) |
| Terminal | `@xterm/xterm` + fit/weblinks/unicode11 addons |
| Icons | lucide-react for shell/activity bar/terminal/dialogs, Tabler (`components/icons`), react-icons brand logos, Bootstrap Icons inside migrated panels, local file icons (`editor/iconRegistry.tsx`) — see [ICON_SYSTEM.md](ICON_SYSTEM.md) |
| Animations | `motion` / `motion/react` |

## Directory map

```text
frontend/src/
├── main.tsx                 React root, backend tracing, Monaco worker wiring
├── App.tsx                  ThemeProvider + router
├── index.css                Tailwind, theme tokens, fonts, Monaco overrides
├── pages/
│   ├── Home.tsx             IDE shell state, shortcuts, layout, persistence
│   ├── Editor.tsx           Monaco host + active-tab feature lifecycle
│   ├── ImageViewer.tsx      Image preview
│   ├── SpreadSheetViewer.tsx CSV/TSV table preview
│   └── …
├── components/editor/       Workbench title bar, activity bar, sidebar panels,
│                            editor tabs, settings, terminal, LSP inspector,
│                            Android panel, tool prompts, ProjectPicker,
│                            ProjectsPanel, EditorSkeleton
├── components/ui/           shadcn/ui components restyled to MervCode tokens
├── components/controls/     Shared settings/panel control wrappers
├── workbench/               Shell commands and path helpers
├── hooks/                   useEditorSettings, useTabManager, useFileOps
├── editor/
│   ├── detectLang.ts        extension → Monaco language ID
│   ├── languageIds.ts       Monaco ID → backend toolchain ID
│   ├── iconRegistry.tsx     file/dir icons
│   ├── lint/                debounced linter runner + marker mapper
│   ├── lsp/                 connection, transport, providers, scheduler, logger
│   ├── monaco/              registry, setup, options, link provider, languages
│   └── settingsSchema.ts    schema-driven settings UI definition
├── contexts/ThemeContext.tsx
├── lib/                     tokens (palette), projects (types/panels), persistence,
│                            theme (window background), backend call tracing
├── vars/sideBarTabs.ts      fixed tabs + the panels a project type needs
├── test/                    component tests (jsdom): activity bar, project
│                            picker, projects panel, editor view state, save stability
├── components/icons/       centralized app icon system (see ICON_SYSTEM.md)
└── assets/                  icons, fonts
```

## State ownership

| State | Owner |
| --- | --- |
| Tabs, active path, saved/live content | `Home.tsx` + `useTabManager` |
| File open/save helpers | `useFileOps` |
| Editor/terminal settings | `useEditorSettings` |
| Theme | `ThemeContext` |
| Workspace root | `Home.tsx` |
| LSP connections | `editor/lsp/connectionRegistry.ts` |
| LSP UI snapshots | `LspInspector.tsx` |
| Terminal sessions | `TerminalPanel.tsx` |
| Settings page | full-window overlay state in `Home.tsx` |

## Keyboard shortcuts (verified)

| Shortcut | Action | Implemented in |
| --- | --- | --- |
| `Ctrl/Cmd+S` | Save active file (format-on-save aware) | `Home.tsx` keydown + Monaco action |
| `Ctrl/Cmd+W` | Close active tab | `Home.tsx` |
| `Ctrl/Cmd+`` ` `` | Toggle terminal | `Home.tsx` |
| `Ctrl/Cmd+B` | Toggle sidebar | `Home.tsx` |
| `Ctrl/Cmd+Tab` | Cycle tabs (Shift reverses) | `Home.tsx` |
| `Ctrl/Cmd+Shift+P` | Command palette | `Home.tsx` |
| `Ctrl/Cmd+Shift+L` | Toggle LSP Inspector | `Home.tsx` |
| `Ctrl/Cmd+Alt+F` | Format document | `Editor.tsx` Monaco command |
| `Ctrl/Cmd+,` | Open/toggle full-window Settings page | `Home.tsx` keydown |

Shortcuts are suppressed while focus is in an input/textarea unless it is inside
Monaco, except save which works everywhere.

## Command palette

Built in `workbench/commands.ts` (`buildShellCommands`) and rendered by `CommandPalette.tsx`
(hosted by `Home.tsx` and opened from `WorkbenchTitleBar.tsx`).
Commands include: toggle terminal/sidebar, switch theme, save file, close tab/all
tabs, search, source control, settings, open folder, LSP inspector, and jump-to-tab
entries. Fuzzy scoring favors substring matches then subsequence matches.

## Frontend documents

- [`APP_SHELL.md`](APP_SHELL.md) — `Home.tsx`, layout, tabs, explorer, search, git.
- [`EDITOR_AND_MONACO.md`](EDITOR_AND_MONACO.md) — `Editor.tsx`, models, options, formatting.
- [`LSP_CLIENT.md`](LSP_CLIENT.md) — connection lifecycle, transport, providers, inspector.
- [`LINTING.md`](LINTING.md) — debounce, markers, cancellation.
- [`SETTINGS_AND_STATE.md`](SETTINGS_AND_STATE.md) — schema, defaults, persistence.
- [`COMPONENTS.md`](COMPONENTS.md) — component inventory and responsibilities.
- [`TERMINAL_UI.md`](TERMINAL_UI.md) — xterm panel behavior.
