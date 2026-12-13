# Workspace & Project State

MervCode stores project UI state in a small repo-local JSON registry and keeps
only the last opened root path in the webview's `localStorage`.

## Storage locations

| Store | Written by | Contents |
| --- | --- | --- |
| `.mervcode/workspaces.json` | Go `workspace_state.go` via Wails bindings | Per-project tabs, active tab, Explorer expansion state, recent projects, and toolchain assignments. |
| `localStorage["mervcode.last-root-path"]` | `frontend/src/lib/persistence.ts` | The last opened project root for fast startup seeding. |
| `localStorage["mervcode:editorSettings"]` | `frontend/src/hooks/useEditorSettings.ts` | Editor and terminal settings, deep-merged with defaults. |
| `localStorage["mervcode:theme"]` | `frontend/src/contexts/ThemeContext.tsx` | `"dark"` or `"light"`. |

The old `localStorage["mervcode.workspace-state"]` key is read only as a
legacy fallback for the last root path. New project state is written to
`.mervcode/workspaces.json`.

## Registry shape

The registry is versioned and keyed by absolute project root:

```json
{
  "version": 1,
  "lastOpenedRoot": "C:\\path\\to\\project",
  "projects": {
    "C:\\path\\to\\project": {
      "rootPath": "C:\\path\\to\\project",
      "name": "project",
      "activePath": "C:\\path\\to\\project\\src\\main.go",
      "tabs": [],
      "openDirs": [],
      "toolchains": {},
      "updatedAt": "2026-08-07T00:00:00Z"
    }
  }
}
```

`toolchains` is populated from `toolchain.go` and records each language's
configured LSP, formatter, linter, and project markers. It is a snapshot of
what MervCode expects to use for that project, not a replacement for the
central runtime/toolchain registry.

## Write safety

`SaveProjectWorkspaceState` is a read-modify-write of one shared file, so
`workspace_state.go` serializes it with a process-wide mutex and writes through
a temp file in the same directory followed by `os.Rename`. A crash or a second
writer can no longer leave a half-written registry.

Readers decode a single JSON value instead of requiring the whole file to be
valid. This recovers the complete leading document from files damaged by older
non-atomic writers. If even the first value is unreadable, it is renamed to
`workspaces.json.corrupt-<unix-time>` and the app starts with an empty registry
instead of failing every project load.

## Project Switching

`Home.tsx` owns the active workspace root and editor tabs. When the root
changes, it clears the current editor surface immediately, then loads only that
root's saved project state through `LoadProjectWorkspaceState(rootPath)`.

This prevents tabs from one folder appearing in another folder. Before changing
roots, `Home` flushes the current project's latest tab/tree state to the
registry.

## Explorer State

`ExplorerPanel` owns the live tree cache and open-folder map. It receives a
project's saved `openDirs` from `Home` and reports changes back as the user
expands/collapses directories.

Workspace refresh is event-driven:

- `StartWatcher(rootPath)` emits `workspace-changed` for filesystem changes.
- Explorer debounces those events and refreshes the changed directory when it is already visible.
- Manual refresh still rereads the current root.
- There is no background 30-second polling loop.

Explorer also exposes:

- Open Folder.
- Open Recent project list from `ListRecentProjects()`.
- Close Folder, which clears the active root and stops the watcher.

## Tabs

Open tabs are persisted per project. When saved, each tab includes its latest
live editor content snapshot so restore/dirty tracking can come back without
mixing state across projects.

`Home.tsx` keeps the authoritative live buffer in a ref and coalesces React
state updates (~150 ms) so typing does not re-render the whole IDE shell per
keystroke. Registry writes are debounced separately (~800 ms) because each one
serializes every open tab through Wails. Saves and persistence read the ref, so
coalescing never writes stale text.

Actual file contents are still read from and written to disk via Go bindings
such as `InspectAndReadFile` and `WriteFile`; the registry is only UI/session
state.

## Resetting State

To reset project state, close MervCode and delete:

```text
.mervcode/workspaces.json
```

To reset only the last opened root pointer, clear:

```js
localStorage.removeItem("mervcode.last-root-path")
```

Editor settings and theme are independent and use their own localStorage keys.
