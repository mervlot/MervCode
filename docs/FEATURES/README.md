# Features

This section classifies every material capability from source. A feature is
**IMPLEMENTED** only when the code path is reachable end-to-end from the running app
and does not depend on a disabled registration.

## Status matrix

### Shell and workspace

| Feature | Status | Notes |
| --- | --- | --- |
| Native Wails window | IMPLEMENTED | Frameless, 1100×700, min 800×500. |
| Custom window controls | IMPLEMENTED | Minimize/maximize via `window.runtime`. |
| Folder picker / open workspace | IMPLEMENTED | `FolderDialog`, `mervcode:open-folder` event. |
| Lazy file tree | IMPLEMENTED | `ExplorerPanel` + `ReadDir`. |
| Create file/folder | IMPLEMENTED | Backend CRUD + explorer menu. |
| Rename/delete | IMPLEMENTED | Backend CRUD + explorer menu. |
| Recursive watcher | IMPLEMENTED | fsnotify, skip list, 200 ms debounce. |
| Workspace text search | IMPLEMENTED | Literal, max 300 results/4 MB. |
| Git status | IMPLEMENTED | Branch + porcelain changes. |
| Git staging/commit/diff | PLANNED | No code. |
| Recent projects | IMPLEMENTED | Backend registry sorted by update time. |
| Workspace restore | IMPLEMENTED | Tabs/open dirs/active path. |
| Multi-root workspace UI | PLANNED | Per-file root resolution exists; no UI. |

### Editing

| Feature | Status | Notes |
| --- | --- | --- |
| Monaco editor | IMPLEMENTED | Per-tab models. |
| Tabs, dirty state, reorder | IMPLEMENTED | `useTabManager`. |
| Save / save active | IMPLEMENTED | Ctrl+S, `WriteFile`. |
| Save all | PLANNED | Not implemented. |
| Auto-save (delay/focus/window) | IMPLEMENTED | Editor settings. |
| Format on save/type/paste | PARTIAL | Save/format shortcuts wired; type/paste depend on Monaco settings mapping. |
| Find/replace | IMPLEMENTED | Monaco built-ins. |
| Command palette | IMPLEMENTED | `Ctrl+Shift+P`. |
| `Ctrl+,` settings shortcut | BROKEN | Advertised in palette, not bound. |
| Image viewer | IMPLEMENTED | Zoomable. |
| CSV/TSV viewer | IMPLEMENTED | Read-only table + search. |
| Split editor / diff | PLANNED | No code. |
| Settings UI | IMPLEMENTED | Schema-driven, searchable. |
| Theme toggle/persist | IMPLEMENTED | Dark/light. |

### Language tooling

| Feature | Status | Notes |
| --- | --- | --- |
| Go LSP (hover/completion/definition/references/diagnostics) | IMPLEMENTED | Requires `gopls`. |
| TS/JS LSP | IMPLEMENTED | Requires `typescript-language-server`; fallback tsserver. |
| Prettier formatting | IMPLEMENTED | Requires `prettier`. |
| ESLint linting | IMPLEMENTED | Requires `eslint`. |
| golangci-lint linting | IMPLEMENTED | Requires `golangci-lint`. |
| Tool detection/install prompts | IMPLEMENTED | PATH-tolerant; installers. |
| Language server capabilities gating | IMPLEMENTED | Hover/completion/definition/references only. |
| Signature help | PLANNED | Not registered. |
| Rename symbol | PLANNED | Not registered. |
| Code actions / quick fixes | PLANNED | Not registered. |
| Document/workspace symbols | PLANNED | Not registered. |
| Semantic tokens | PLANNED | Not registered. |
| Inlay hints | PLANNED | Monaco option exists; no LSP provider. |
| Call hierarchy / type hierarchy | PLANNED | No code. |
| Java LSP (JDTLS) | PLANNED/BROKEN | Toolchain commented out; resolvers in `pending/`. |
| Java formatting (google-java-format) | PLANNED/BROKEN | Helper exists; unreachable. |
| Java linting (Checkstyle) | PLANNED/BROKEN | Helper exists; unreachable. |
| Kotlin LSP | PLANNED/BROKEN | Toolchain commented out; resolvers in `pending/`. |
| Kotlin formatting (ktfmt) | PLANNED/BROKEN | Resolver in `pending/`. |
| Kotlin linting (ktlint) | PLANNED/BROKEN | Resolver in `pending/`. |
| LSP Inspector | IMPLEMENTED | Connections, servers, logs, stats. |

### Terminal

| Feature | Status | Notes |
| --- | --- | --- |
| Integrated terminal | IMPLEMENTED (cross-platform) | go-pty: ConPTY on Windows, creack/pty on Unix. |
| Terminal tabs | IMPLEMENTED | Frontend. |
| Resize/fit | IMPLEMENTED | FitAddon + backend resize. |
| Shell selection | IMPLEMENTED | Detected via `ListTerminalShells`; only installed shells are offered; system default from `$SHELL` (Unix) or `pwsh`/`powershell` (Windows). |
| Linux/macOS PTY | IMPLEMENTED | go-pty provides Unix PTY support. |
| Shell integration | PLANNED | No cwd/command detection. |
| Session persistence | PLANNED | No code. |

### Android

| Feature | Status |
| --- | --- |
| ADB device list + monitor | IMPLEMENTED |
| Device properties/details | IMPLEMENTED |
| Wireless connect/pair/disconnect | IMPLEMENTED |
| ADB shell (real PTY) + profiles | IMPLEMENTED |
| Gradle build / install / launch | IMPLEMENTED |
| Logcat (snapshot) / screenshot / bugreport | IMPLEMENTED |
| File push/pull/sync | IMPLEMENTED |
| scrcpy mirroring | IMPLEMENTED (external tool) |
| AVD/emulator lifecycle, live logcat, debugger | PLANNED / NOT IMPLEMENTED |

### Platform and operations

| Feature | Status | Notes |
| --- | --- | --- |
| Windows build/run | UNVERIFIED | Requires Windows + Wails/WebView2. |
| Linux/macOS build | PARTIAL | Needs WebKitGTK 4.1 dev packages + `-tags webkit2_41`. |
| CI | ABSENT/BROKEN | `.github/` has stub files, no workflows. |
| Automated tests | PARTIAL | Some Go tests; no frontend tests. |
| Packaging/installer | UNVERIFIED | `wails build` only; no installer config. |
| Auto-update | PLANNED | No code. |
| Crash reporting/telemetry | PLANNED | No code. |
| Code signing | UNVERIFIED | No signing config. |

### KPM (separate module)

| Feature | Status |
| --- | --- |
| Maven resolution/lockfile/cache | IMPLEMENTED (source) |
| Java/Kotlin compilation | IMPLEMENTED (source) |
| Task runner | IMPLEMENTED (source) |
| MervCode integration | ABSENT |
| End-to-end verification | UNVERIFIED |

## Critical reachable failures

1. **Java/Kotlin frontend modules vs missing toolchains.** Opening a `.java`/`.kt`
   file registers language features, but `ResolveProjectRoot`/`CheckLanguageTools`
   fail with "no toolchain configured". The editor still edits text, but no LSP,
   formatting, or linting works.
2. **Non-Windows builds.** The terminal now builds on Linux/macOS via go-pty; Linux
   Wails builds additionally need WebKitGTK 4.1 dev packages and the `-tags
   webkit2_41` tag. `main.go` still requires `frontend/dist` before compiling the
   root Go package.
3. **Advertised shortcut mismatch.** `Ctrl+,` appears in the palette but has no
   handler.
4. **Broken committed test.** `kpm_lsp_test.go` asserts generated files that the
   commented-out `ensureKPMJVMProjectModel` never creates, so `go test` fails on
   that package once the build preconditions are met.
5. **Spreadsheet routing mismatch.** `.xlsx`/`.xls` are classified `spreadsheet` but
   `FileViewer` only mounts the table viewer for `.csv`/`.tsv`, so those files are
   handed to Monaco.

## Feature definition of done

For any language or editor feature to be marked IMPLEMENTED:

- Backend toolchain registered and reachable.
- Frontend module/registry wired.
- Detection mapping present.
- Tool availability prompt understandable.
- LSP/formatter/linter verified with a real project.
- Docs and feature matrix updated.
- At least one automated or scripted validation.

## Related

- [`../ROADMAP/README.md`](../ROADMAP/README.md)
- [`../DEVELOPMENT/TESTING.md`](../DEVELOPMENT/TESTING.md)
