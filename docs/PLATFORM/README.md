# Platform Support and Bundled Runtimes

## Supported platform today

| Platform | Build | Run | Terminal | Notes |
| --- | --- | --- | --- | --- |
| Windows 10/11 (WebView2) | Expected to work | Expected | Pseudo-console (via `go-pty`) | Primary target. |
| Linux | Works with WebKitGTK 4.1 + `-tags webkit2_41` | Works (needs a display) | PTY (via `go-pty`) | See `dev.sh` for this machine's setup. |
| macOS | Works (WKWebView) | Works | PTY (via `go-pty`) | Needs Xcode/GTK equivalents. |

The terminal backend is cross-platform: it uses `github.com/aymanbagabas/go-pty`,
which wraps the pseudo-console API on Windows and creack/pty on Unix. Shell
choices are detected at runtime (`ListTerminalShells`), and only installed shells
are offered.

## Embed and WebKit build prerequisites

A second, independent failure was the embed directive in `main.go`:

```go
//go:embed all:frontend/dist/*
var assets embed.FS
```

Without a prior frontend build, `go build`/`go test` fail with
`pattern all:frontend/dist/*: no matching files found`.

For Linux, Wails links WebKitGTK. Use the `webkit2_41` tag for WebKitGTK 4.1
(the Wails default is 4.0); with WebKitGTK 4.0 the tag is not needed. System
packages are the cleanest option; this machine's dev headers were extracted
locally (no sudo) and are wired up by `dev.sh`.

## Windows-specific behavior

- **Native OS window frame** (`Frameless: false`). The in-app title bar
  (`WorkbenchTitleBar.tsx`) contains menus, the command center, and layout toggles,
  not custom window controls.
- **WebView2** is the rendering engine; it must be installed on the target machine
  or packaged by the installer.
- **Terminal**: the pseudo-console API requires a Windows version that supports
  it (Windows 10 1809+).
- **Paths** are Windows absolute paths throughout the workspace registry
  (`.mervcode/workspaces.json` contains `C:\...` entries).
- **Shells**: detected at runtime via `ListTerminalShells` — `pwsh.exe`
  (PowerShell 7, preferred when installed), `powershell.exe -NoLogo`, and
  `cmd.exe`.

- **Components**: Rust detection checks PATH, `CARGO_HOME`, user `.cargo/bin`;
  process-tree cancellation uses `taskkill /T /F` on Windows. Runtime-verified
  only on Linux in this environment.

## Bundled runtime layout

`runtime/` is a ~1.5 GB tree that ships next to the executable. It is **not**
embedded in the Go binary. `bundled_runtime.go` resolves it in this order:

1. `<exe dir>/runtime/<name>`
2. `<exe dir>/resources/runtime/<name>`
3. `<cwd>/runtime/<name>`

```text
runtime/
├── java/
│   ├── jdtls/                 Eclipse JDT Language Server (bin, config_*, plugins)
│   ├── checkstyle/            Checkstyle jars
│   ├── google-java-format/    google-java-format jar
│   └── spotbugs/              SpotBugs 4.10.3
└── kotlin/
    ├── kotlin-lsp/            JetBrains Kotlin LSP + bundled JBR
    ├── ktfmt/                 ktfmt 0.64 fat jar
    └── ktlint/                ktlint binary
```

Only Windows distributions include `config_win` for JDTLS among the checked-in
configs; other platform configs (`config_linux`, `config_mac`, …) are present but
unused because the app does not run there.

### Current reachability

The bundled runtime is **active**. Java and Kotlin toolchain entries in
`toolchain.go` resolve JDTLS, the Kotlin LSP (with bundled JBR), google-java-format,
Checkstyle, ktfmt, and ktlint from `runtime/`. The Java & Kotlin side panel reports
their availability and accepts JDK/Gradle/Kotlin-LSP overrides.

## `external/zed/` (removed)

`external/zed/` was a vendored ~106 MB copy of the Zed editor source tree. It was
third-party reference material, not first-party code, was not imported or
referenced by the Go module, frontend build, tests, or scripts, and carried a GPL
license (`LICENSE-GPL`) that is incompatible with shipping it inside a proprietary
binary. It was removed from the working tree during the 2026-12-20 audit cleanup;
see [`../AUDIT_REPORT.md`](../AUDIT_REPORT.md).

## Rust support by platform

Rust is not bundled with MervCode; it uses the host toolchain discovered at
runtime (`rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`, `clippy`) or
explicit path overrides in `MervCode/rust.json`.

- **Linux / macOS / Windows**: detection checks configured paths, PATH, Cargo
  bin directories (`CARGO_HOME`, `~/.cargo/bin`, Windows user profile), and
  rustup locations. Binaries are probed by execution, so platform-specific
  rustup shims for missing components are marked installed-but-nonfunctional.
- **Component installs**: only `rustup component add rust-analyzer|rustfmt|clippy`
  through a functional rustup; otherwise manual setup guidance. No bundled or
  third-party Rust downloads.
- **Cargo actions**: run real `cargo`/`rustfmt` processes with output streamed
  through `rust:*` events. Unix cancellation kills the process group
  (`Setpgid` + `SIGKILL`); Windows uses `taskkill /T /F` with a direct-kill
  fallback. Only Linux behavior was exercised on this host; Windows and macOS
  paths are implemented but unverified at runtime here.
- **Terminal**: `rust:selected` profile injects the selected Rust/Cargo env into
  the normal host shell via go-pty (cross-platform).
- **Debugging**: no DAP/CodeLLDB integration on any platform; external
  `rust-gdb`/`rust-lldb` can be run from the terminal (LLDB requires `lldb`
  installed). See [`../DEBUGGING/GDB_LLDB.md`](../DEBUGGING/GDB_LLDB.md).
- **rust-analyzer live LSP**: on the Linux development host the rust-analyzer
  component is missing (shim present but nonfunctional), so live rust-analyzer
  sessions were not validated here; the UI/backend report the missing component
  accurately and return setup guidance.

## High-DPI and fonts

- Monaco re-measures fonts after `document.fonts.ready` so the bundled Monaspace
  fonts do not desync carets on late font load.
- `mouseWheelZoom` plus the `monaco.editor.EditorZoom` listener fold zoom into the
  persisted `fontSize`, resetting the multiplier to avoid double application.
- No explicit per-monitor DPI manifest is configured in the audited source.

## Packaging for production

Missing:

- Windows installer (MSI/NSIS) and uninstaller.
- WebView2 bootstrapper/evergreen handling.
- Code signing (SmartScreen will warn).
- Version metadata embedded in the binary.
- Auto-update channel.
- Decision on whether to ship or drop `runtime/` (`external/zed/` has been removed).

See [`../DEVELOPMENT/BUILD_AND_RUN.md`](../DEVELOPMENT/BUILD_AND_RUN.md) and
[`../ROADMAP/README.md`](../ROADMAP/README.md).

## Cross-platform plan

1. ~~Introduce a PTY interface~~ Done: `termSession` uses the `pty.Pty` interface.
2. ~~Split implementations with build tags~~ Done: `go-pty` handles Windows (pseudo-console) and Unix (creack/pty) internally.
3. ~~Make the root package compile on all platforms~~ Done via the go-pty swap.
4. Add CI matrix builds (Windows required; Linux/macOS once buildable).
5. Audit path handling, shell selection, and the workspace registry for POSIX.
6. Verify WebKitGTK (Linux) and WKWebView (macOS) behavior for the frameless UI.
