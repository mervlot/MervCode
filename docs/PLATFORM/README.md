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

- **Frameless window** (`Frameless: true`) with custom controls in
  `Header.tsx`. Window minimize/maximize/close go through `window.runtime`.
- **WebView2** is the rendering engine; it must be installed on the target machine
  or packaged by the installer.
- **Terminal**: the pseudo-console API requires a Windows version that supports
  it (Windows 10 1809+).
- **Paths** are Windows absolute paths throughout the workspace registry
  (`.mervcode/workspaces.json` contains `C:\...` entries).
- **Shells**: detected at runtime via `ListTerminalShells` — `pwsh.exe`
  (PowerShell 7, preferred when installed), `powershell.exe -NoLogo`, and
  `cmd.exe`.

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

The bundled runtime is effectively **dormant**. The Java and Kotlin toolchain
entries in `toolchain.go` are commented out, and the resolvers that would call
`resolveBundledRuntimeDir` / `findJarByPrefix` live in fully commented files under
`pending/`. Shipping `runtime/` today only bloats the installer; nothing loads it.

## `external/zed/`

`external/zed/` (~106 MB) is a vendored copy of the Zed editor source tree. It is
third-party reference material, not first-party code, is not imported by the Go
module or the frontend build, and should be treated as an external dependency or
removed. Its license is GPL (see `external/zed/LICENSE-GPL`), which is
**incompatible** with shipping it inside a proprietary binary if any code were
linked. It is not currently linked.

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
- Decision on whether to ship or drop `runtime/` and `external/zed/`.

See [`../DEVELOPMENT/BUILD_AND_RUN.md`](../DEVELOPMENT/BUILD_AND_RUN.md) and
[`../ROADMAP/README.md`](../ROADMAP/README.md).

## Cross-platform plan

1. ~~Introduce a PTY interface~~ Done: `termSession` uses the `pty.Pty` interface.
2. ~~Split implementations with build tags~~ Done: `go-pty` handles Windows (pseudo-console) and Unix (creack/pty) internally.
3. ~~Make the root package compile on all platforms~~ Done via the go-pty swap.
4. Add CI matrix builds (Windows required; Linux/macOS once buildable).
5. Audit path handling, shell selection, and the workspace registry for POSIX.
6. Verify WebKitGTK (Linux) and WKWebView (macOS) behavior for the frameless UI.
