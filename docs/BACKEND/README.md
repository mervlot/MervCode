# Backend (Go)

The backend is the Go module `merv-code` compiled into the Wails desktop binary.
It owns every native operation: filesystem access, file watching, workspace
resolution, LSP process bridging, external tool execution, terminal sessions, ADB
enumeration, and workspace-state persistence.

## Package / file map

| File | Responsibility |
| --- | --- |
| `main.go` | Wails app options, embedded assets, shutdown hooks. |
| `func.go` | `App` struct, startup, watcher, file CRUD, media inspection, search, git. |
| `lsp_bridge.go` | Loopback HTTP + WebSocket server, one-shot tokens, stdio proxying, server registry. |
| `toolchain.go` | Language toolchain registry, config types, `FormatDocument`, `LintDocument`, profiles. |
| `toolchain_manager.go` | Binary discovery, availability checks, installer viability (`autoInstallable`), installers, progress events. |
| `go_toolchain.go`, `go_language.go`, `go_install.go`, `go_project.go` | Go environment detection/selection, managed installs, tool installs, project actions/events. |
| `jdk.go`, `jdtls.go`, `gradle.go`, `jvm_tools_test.go` | JDK discovery/selection, JDTLS launch, Gradle actions/managed install, JVM fixtures/tests. |
| `kotlin.go`, `kotlin_env.go`, `ktfmt.go`, `ktlint.go`, `kpm.go`, `kpm_lsp.go` | Kotlin LSP/JBR, component detection, formatter/linter, KPM actions and JVM bridge. |
| `rust_toolchain.go`, `rust_language.go`, `rust_project.go`, `rust_process_unix.go`, `rust_process_windows.go`, `rust_toolchain_test.go` | Rust config/environment/tool probing, rust-analyzer/rustfmt/Clippy integration, Cargo inspection/actions/templates/cancellation, tests. |
| `android.go`, `android_project.go`, `android_monitor.go`, `scrcpy.go` | Android environment/config, Gradle project/build actions, device monitor, scrcpy mirroring. |
| `workspace.go` | Nearest-marker project root resolution with a cache. |
| `workspace_state.go` | `.mervcode/workspaces.json` registry read/write. |
| `terminal.go` | Cross-platform terminal session lifecycle (go-pty), output/exit events. |
| `adb.go` | `adb devices -l` parsing and device property lookup. |
| `bundled_runtime.go` | Bundled runtime lookup, project hash, jar discovery. |
| `eslint.go`, `golangci-lint.go` | Tool-specific args/parsers. |
| `checkstyle.go`, `google_java_format.go` | Java linter/formatter helpers (active Java toolchain). |
| `typescript_lsp.go` | Fallback `tsserver.js` path for plain JS/JSX projects. |
| `fileLinks.go` | File-link existence/directory checks used by Monaco provider. |
| `types/` | Shared DTO structs serialized over Wails. |
| `utils/` | Small generic helpers (file/dir checks, copy). |

## The `App` struct

```go
type App struct {
    ctx           context.Context
    watcher       *fsnotify.Watcher
    watcherCtx    context.Context
    watcherCancel context.CancelFunc
    watcherMu     sync.Mutex
    currentRoot   string
}
```

`NewApp()` returns an empty `App`; `Startup(ctx)` stores the Wails context. Other
state (terminals, LSP bridge, toolchains, workspace caches) lives in package-level
singletons or separate structs.

## Binding conventions

- Methods on `*App` with exported names become `window.go.main.App.<Name>`.
- Method results are JSON-serialized; Go structs use `json` tags matching the
  TypeScript declarations in `frontend/wailsjs/go/models.ts`.
- Backend→frontend pushes use `runtime.EventsEmit(ctx, name, payload)`.
- Errors are returned as Go `error` and surface as rejected promises.

## Concurrency and lifecycle

- File watcher: one active watcher; starting a new workspace stops the previous one.
- Terminal sessions: `terminalMu` guards a map of sessions; each session has output
  and exit goroutines.
- LSP bridge: a single `lspBridge` guarded by `mu`, holding session and server maps.
- Workspace cache: `sync.RWMutex`; invalidated explicitly.
- Tool installation is synchronous per call and emits progress events.

## Error-handling patterns

- User-facing operations return descriptive errors (`fmt.Errorf("...: %w", err)`).
- Non-fatal probes (git missing, not a repo, unreadable file) are reported as
  "empty/not a repo" rather than errors where the UI has a clean state.
- Watcher and LSP stderr loops intentionally swallow expected shutdown errors.

## Backend documents

- [`APP_AND_BINDINGS.md`](APP_AND_BINDINGS.md) — `App` methods, DTOs, events.
- [`FILE_SYSTEM.md`](FILE_SYSTEM.md) — file CRUD, media classification, search, git.
- [`WORKSPACE_AND_PERSISTENCE.md`](WORKSPACE_AND_PERSISTENCE.md) — root resolution and registry.
- [`LSP_BRIDGE.md`](LSP_BRIDGE.md) — WebSocket/stdio bridge internals.
- [`TOOLCHAINS.md`](TOOLCHAINS.md) — registry, discovery, installers, formatters, linters.
- [`TERMINAL.md`](TERMINAL.md) — Terminal sessions and events (go-pty).
- [`ADB.md`](ADB.md) — Android device enumeration.
