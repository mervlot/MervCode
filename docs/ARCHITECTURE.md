# Architecture

## Process and layer model

MervCode is a single desktop process (Wails/WebView2 on Windows) with three logical
layers:

1. **Go application layer** — native operations, process supervision, persistence,
   LSP bridging, PTY sessions.
2. **Wails binding layer** — generated `window.go.main.App` methods that the UI calls
   as promises, plus Wails runtime events for backend→frontend pushes.
3. **React/WebView UI** — layout, Monaco models, xterm instances, feature lifecycle.

```mermaid
flowchart TB
    subgraph Desktop["Wails desktop process"]
        subgraph UI["WebView (React 18 + Monaco + xterm)"]
            Home["Home.tsx<br/>shell state + shortcuts"]
            Editor["Editor.tsx<br/>Monaco host"]
            LSPClient["editor/lsp<br/>LSPConnection per (lang, root)"]
            Lint["editor/lint<br/>debounced runner"]
            TermUI["TerminalPanel.tsx"]
        end

        subgraph Bridge["Wails bindings + events"]
            Bind["window.go.main.App.*"]
            Events["runtime.EventsEmit / EventsOn"]
        end

        subgraph Go["Go backend"]
            App["App struct<br/>func.go"]
            WS["workspace.go + workspace_state.go"]
            LSPB["lsp_bridge.go<br/>HTTP + WebSocket server"]
            TC["toolchain.go + toolchain_manager.go<br/>go_* / jdk / jdtls / kotlin* / rust_* / gradle"]
            PTY["terminal.go (go-pty)"]
            AND["android*.go + adb.go + scrcpy.go"]
        end

        UI <--> Bridge
        Bridge <--> Go
    end

    LSPB <-->|WebSocket JSON-RPC| LSPClient
    LSPB <-->|stdio| Servers["gopls / typescript-language-server /<br/>JDTLS / Kotlin LSP / rust-analyzer"]
    PTY <-->|PTY| Shell["bash/zsh/fish/sh/pwsh/powershell/cmd"]
    AND -->|exec| AdbBin["adb / scrcpy"]
    App -->|exec| Tools["go / node / gradle / kpm / rustc / cargo /<br/>prettier / eslint / golangci-lint / git"]
```

## Startup sequence

```mermaid
sequenceDiagram
    participant OS
    participant Wails
    participant Go as App (Go)
    participant UI as React
    participant LSP as LSP bridge

    OS->>Wails: launch merv-code
    Wails->>Go: NewApp()
    Wails->>Go: Startup(ctx)
    Go->>Go: store ctx only
    Wails->>UI: load embedded frontend/dist
    UI->>UI: installBackendTracing()
    UI->>Go: load last root / ListRecentProjects()
    UI->>Go: StartWatcher(root) when a workspace opens
    Go-->>UI: workspace-changed events
    UI->>Go: CreateLSPSession(lang, root) on first active tab
    Go->>LSP: startLSPBridge() (lazy)
    LSP-->>UI: ws://127.0.0.1:<port>/lsp?token=...
    UI->>LSP: WebSocket JSON-RPC initialize / initialized
    UI->>Go: didOpen / didChange via socket
```

Key details:

- `main.go` only wires the Wails app; `func.go` `Startup` stores the context. There is
  no eager LSP server start at boot.
- The LSP bridge HTTP/WebSocket server is started lazily on the first
  `CreateLSPSession` call (`lsp_bridge.go`).
- The frontend restores the last workspace root from `localStorage`
  (`mervcode.last-root-path`), then asks the backend for the project state registry.
- File watching starts per opened workspace and is torn down on workspace change or
  shutdown.

## Shutdown sequence

`main.go` registers `OnShutdown`:

```go
app.StopWatcher()
app.StopAllTerminals()
app.StopLSPBridge()
app.StopAllRustRuns()
```

The frontend also listens for `pagehide` and calls `disposeAllConnections()` and
`StopLSPBridge()`, plus persists the current project state. This is defense in depth
for WebView reloads and normal app close.

## Frontend ↔ backend communication

### Wails bindings (request/response)

Generated in `frontend/wailsjs/go/main/App.d.ts`. Verified surface includes:

| Method | Direction | Purpose |
| --- | --- | --- |
| `FolderDialog()` | UI→Go | Native folder picker |
| `ReadDir(path)` | UI→Go | Directory listing |
| `InspectAndReadFile(path)` | UI→Go | Classify and return file content/category |
| `WriteFile(path, content)` | UI→Go | Save file |
| `CreateFile`, `CreateFolder`, `DeletePath`, `RenamePath` | UI→Go | Explorer mutations |
| `SearchInWorkspace(root, query)` | UI→Go | Text search |
| `GitStatus(root)` | UI→Go | Git panel data |
| `ResolveProjectRoot(lang, file, fallback)` | UI→Go | Project root for LSP |
| `GetLanguageProfile(lang, root)` | UI→Go | Markers + initialization options + workspace settings |
| `CheckLanguageTools(lang)` | UI→Go | Tool availability |
| `InstallTools(lang)` | UI→Go | Attempt installation |
| `FormatDocument(lang, path, content)` | UI→Go | Formatter result |
| `LintDocument(lang, path, content)` | UI→Go | Normalized diagnostics |
| `CreateLSPSession(lang, root)` | UI→Go | One-shot token for WebSocket bridge |
| `ListLSPServers`, `KillLSPServer(id)` | UI→Go | Inspector / server control |
| `LoadWorkspaceRegistry`, `ListRecentProjects`, `LoadProjectWorkspaceState`, `SaveProjectWorkspaceState` | UI→Go | Workspace persistence |
| `AdbDevices()` | UI→Go | Android device list |
| `StartTerminal`, `TerminalInput`, `ResizeTerminal`, `StopTerminal` | UI→Go | Terminal control |
| `GetRustConfig`, `SetRustConfig`, `RustEnvironment` | UI→Go | Rust config/environment/tool probing |
| `RustProjectInfo`, `RustBuild`, `RustCheck`, `RustTest`, `RustRun`, `RustClippy`, `RustFormat`, `RustClean` | UI→Go | Rust Cargo project inspection/actions |
| `RustAddDependency`, `RustRemoveDependency`, `RustCreateProject`, `RustCancel` | UI→Go | Rust dependencies, templates, cancellation |
| `Quit()` | UI→Go | App exit |

### Wails events (backend→frontend push)

| Event | Payload | Emitter |
| --- | --- | --- |
| `workspace-changed` | `{type, path}` | `func.go` watcher |
| `terminal:output:<id>` | UTF-8 chunk | `terminal.go` |
| `terminal:exit:<id>` | `{exitCode, ok, error?}` | `terminal.go` |
| `toolchain:installProgress` | `{tool,status,message,line?,append?}` | `toolchain_manager.go` / `go_install.go` |
| `go:started`, `go:output`, `go:done`, `go:installProgress` | action/install progress | `go_project.go`, `go_install.go` |
| `rust:started`, `rust:output`, `rust:done`, `rust:installProgress` | action/install progress + diagnostics | `rust_project.go`, `rust_toolchain.go` |
| `gradle:output`, `gradle:done`, `gradle:installProgress` | Gradle run/install progress | `gradle.go` |
| `kpm:output`, `kpm:done` | KPM run progress | `kpm.go` |
| `android:devicesChanged`, `android:buildOutput`, `android:buildFinished`, `android:scrcpyChanged`, `android:scrcpyExit` | Android state/output | `android_monitor.go`, `android_project.go`, `scrcpy.go` |
| `lsp:serverStarted` / `lsp:serverStopped` | `LSPServerInfo` | `lsp_bridge.go` (crash sets `status: "crashed"` on the stopped event) |
| `lsp:serverLog` | `{id, lang, line, time}` | `lsp_bridge.go` stderr drain (no current consumer) |
| `mervcode:toggleSettings` | `true` | `OpenSettingsWindow` (no current listener) |

### LSP transport (WebSocket + stdio)

```mermaid
flowchart LR
    A["LSPConnection<br/>(frontend)"] -->|WebSocket JSON-RPC| B["lsp_bridge.go<br/>handleLSPWebSocket"]
    B -->|Content-Length framed stdio| C["language server process"]
    C -->|stdio| B
    B -->|WebSocket| A
    B -->|stderr lines| D["lsplogger / Inspector"]
```

- The bridge listens on `127.0.0.1` with an ephemeral port.
- `CreateLSPSession` returns a one-shot random token bound to `(lang, root)`.
- The WebSocket URL includes that token; tokens are consumed on upgrade.
- Max WebSocket message size is 32 MiB.
- The bridge proxies raw JSON-RPC frames and does not interpret LSP semantics.
- Duplicate `(lang, root)` servers are stopped when a new one connects.
- Servers are tracked in a registry for the LSP Inspector.

See [`BACKEND/LSP_BRIDGE.md`](BACKEND/LSP_BRIDGE.md) and
[`FRONTEND/LSP_CLIENT.md`](FRONTEND/LSP_CLIENT.md).

## Language resolution flow

```mermaid
sequenceDiagram
    participant Tab as Active tab
    participant Ed as Editor.tsx
    participant Reg as monaco/registry
    participant Conn as LSPConnection
    participant Go as Go backend

    Tab->>Ed: active=true, path
    Ed->>Ed: applyLanguageFeatures(langKey)
    Ed->>Go: ResolveProjectRoot(lang, path, root)
    Go->>Go: nearest marker walk + cache
    Go-->>Ed: projectRoot
    Ed->>Reg: registry[lang].lsp(editor, model, root)
    Reg->>Conn: getConnection(lang, root)
    Conn->>Go: GetLanguageProfile(lang, root)
    Conn->>Go: CreateLSPSession(lang, root)
    Conn->>Conn: WebSocket connect + initialize
    Conn->>Conn: didOpen + provider registration
```

Design invariants:

- **One connection per `(language, project root)`**, cached in
  `connectionRegistry.ts` with a 120-second idle dispose.
- **Only the active tab attaches LSP/lint features** (`Editor.tsx`); hidden tabs keep
  Monaco models but release language features.
- Monaco language IDs remain distinct for TS/JS/TSX/JSX while the backend uses a
  single `typescript` toolchain (`languageIds.ts`).
- Providers are gated on server capabilities (`capabilities.ts`).

## Persistence architecture

| Data | Location | Owner |
| --- | --- | --- |
| Theme | `localStorage["mervcode:theme"]` | `ThemeContext.tsx` |
| Editor/terminal settings | `localStorage["mervcode:editorSettings"]` | `useEditorSettings.ts` |
| Last workspace root | `localStorage["mervcode.last-root-path"]` | `lib/persistence.ts` |
| Per-project tabs/open dirs/toolchains | `.mervcode/workspaces.json` in the app working directory | `workspace_state.go` |
| Legacy workspace state | `localStorage["mervcode.workspace-state"]` (read-only fallback) | `lib/persistence.ts` |

The backend registry is keyed by absolute project path and stores tabs, active path,
open directories, and toolchain metadata. It is machine-local and will contain
Windows paths when produced on Windows (see the committed example).

## Build and packaging architecture

- `wails.json` defines `merv-code` as the app/output name.
- Frontend hooks use pnpm: `pnpm install`, `pnpm run build`, `pnpm run dev --force`.
- `main.go` embeds `frontend/dist/*` with `//go:embed`.
- **Build precondition:** `frontend/dist` must exist before `go build`/`go test`
  compiles the root package; otherwise the embed pattern fails.
- The Wails build does **not** copy `runtime/` next to the executable by itself;
  `wails.json` configures only the frontend hooks. Distribution must install
  `runtime/` alongside the binary manually. `bundled_runtime.go` searches next to
  the executable, then `resources/runtime`, then the current working directory.

## Known architectural constraints

1. **Terminal is cross-platform (go-pty).** The backend uses
   `github.com/aymanbagabas/go-pty`, which wraps ConPTY on Windows and creack/pty
   on Unix, so the root package builds on Linux/macOS. Linux Wails builds that
   link WebKitGTK 4.1 still need the `-tags webkit2_41` tag (see
   `docs/DEVELOPMENT/BUILD_AND_RUN.md`).
2. **JVM toolchains are active but runtime-dependent.** `java` and `kotlin` live in
   `toolchain.go`; JDTLS/Kotlin LSP, formatters, and linters resolve from bundled
   `runtime/` assets. Missing JDK or Kotlin components surface as manual hints and
   in the Java & Kotlin panel rather than automatic downloads.
3. **Global Monaco providers.** Formatting/lint providers are language-global, while
   LSP requests are routed per document connection. Correctness depends on closure
   routing in `providers.ts`/`connection.ts`.
4. **Repo-local workspace state.** Writes to `.mervcode/workspaces.json` relative to
   the process working directory; unusual launch directories fragment state.
5. **No authentication on the LSP bridge beyond the one-shot token.** The listener
   binds to loopback, but any local process able to read the token URL could attach.

## Related

- [`BACKEND/README.md`](BACKEND/README.md)
- [`FRONTEND/README.md`](FRONTEND/README.md)
- [`PLATFORM/README.md`](PLATFORM/README.md)
- [`SECURITY/README.md`](SECURITY/README.md)
