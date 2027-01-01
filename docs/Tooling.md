# Tooling

This document lists the tools used to develop, build, validate, and run MervCode and its language integrations.

## Core development tools

| Tool | Purpose | Notes |
| --- | --- | --- |
| Go 1.23+ | Backend, Wails bindings, native services | Run from repository root. |
| Wails v2 | Desktop app framework | Do not run `wails dev` automatically. |
| Rust toolchain (optional external) | Rust language support | `rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`, `clippy` detected at runtime from the host; not bundled. |
| pnpm | Frontend package manager and script runner | Preferred for all frontend commands; configured in `wails.json`. |
| TypeScript | Frontend static typing | `pnpm --dir frontend run typecheck`. |
| React | UI framework | React 19. |
| shadcn/ui + Radix UI | UI controls/dialogs/menus | shadcn/ui components styled to MervCode tokens; Radix primitives for menus/dialogs/selects. |
| vscode-workbench | Layout primitives | Used for shell layout/resizable panes/title-bar CSS primitives; interactive controls remain MervCode/shadcn. |
| Vite | Frontend build/dev server | Used by Wails hooks. |
| Tailwind CSS 4 | Styling | Via `@tailwindcss/vite`. |
| Biome | Frontend lint/format checking | `pnpm --dir frontend run lint`. |
| Monaco Editor | Code editor | Direct dependency. |
| xterm.js | Integrated terminal UI | Backend is go-pty (cross-platform). |

## Frontend dependencies

See `frontend/package.json`. Important packages:

- `monaco-editor`
- `@monaco-editor/react`
- `@xterm/xterm`
- xterm addons: fit, search, unicode11, web-links, clipboard, webgl
- `react`, `react-dom`, `react-router-dom`
- `tailwindcss`, `@tailwindcss/vite`
- `motion`
- `bootstrap-icons`
- `lucide-react`
- `material-icon-theme`
- `material-symbols`
- `@biomejs/biome`
- `typescript`
- `vite`
- `vite-plugin-svgr`

## Wails frontend hooks

`wails.json` defines:

```json
{
  "frontend:install": "pnpm install",
  "frontend:build": "pnpm run build",
  "frontend:dev:watcher": "pnpm run dev --force",
  "frontend:dev:serverUrl": "auto"
}
```

Use pnpm for all Wails and frontend workflows:

```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
```

## Validation commands

From `mervcode/`:

```sh
go test ./...
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
```

Format Go files:

```sh
gofmt -w file.go another.go
```

Build frontend:

```sh
pnpm --dir frontend run build
```

Build app:

```sh
wails build
```

Do not run `wails dev` automatically while the desktop app is active.

## External language tools

Language tools are declared in `toolchain.go`. MervCode checks availability with `toolchain_manager.go` and can present install prompts.

| Language | Runtime | LSP | Formatter | Linter |
| --- | --- | --- | --- | --- |
| Go | `go` | `gopls` | `gofmt` | `golangci-lint` |
| TypeScript family | `node` | `typescript-language-server` + `typescript` | `prettier` | `eslint` |
| Java | `java` / bundled JDTLS | bundled JDTLS | google-java-format | Checkstyle |
| Kotlin | bundled Kotlin runtime/JBR | JetBrains Kotlin LSP | ktfmt | ktlint |
| Rust | `rustc` / `cargo` (via rustup) | `rust-analyzer` | `rustfmt` | `clippy` |

### Rust tooling and Cargo workflow

- Official tools only: `rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`,
  `clippy` (probed through `cargo clippy --version`). MervCode does not bundle a
  Rust toolchain or download one from a third-party mirror.
- Persistent settings live in `MervCode/rust.json` (config dir):
  optional paths for each tool, default profile (`debug`/`release`), target,
  rustup toolchain override, `offline`, `locked`, `features`, `allFeatures`.
- `CheckLanguageTools("rust")`/`InstallTools("rust")` run only when components
  are genuinely missing and a functional `rustup` is available; installs use
  `rustup component add <component>` and stream progress on `rust:installProgress`
  and `toolchain:installProgress`.
- Cargo actions live in `rust_project.go`: read-only project inspection, build,
  run, check, test, Clippy, format, clean, dependency add/remove, and project
  creation templates. They execute real `cargo`/`rustfmt` commands with
  streamed `rust:started`/`rust:output`/`rust:done` events and process-tree
  cancellation.
- rust-analyzer initialization options are generated from the Rust config in
  `GetLanguageProfile("rust", root)` (`checkOnSave`, `check.command`, and Cargo
  target/features/extraEnv/extraArgs). Restart the server from the LSP Inspector
  after changing config.
- The integrated terminal exposes a `rust:selected` profile that injects the
  selected Rust/Cargo environment into the normal host shell.
- Full debugging (CodeLLDB/LLDB/DAP) is **not** implemented; see
  [`DEBUGGING/GDB_LLDB.md`](DEBUGGING/GDB_LLDB.md).

### JVM runtimes and build tooling

- Bundled language servers: `runtime/java/jdtls` and
  `runtime/kotlin/kotlin-lsp-<platform>`. The Kotlin distribution ships its own
  JBR; ktfmt/ktlint run on it.
- Bundled formatters/linters: `runtime/java/google-java-format`,
  `runtime/java/checkstyle`, `runtime/kotlin/ktfmt`, `runtime/kotlin/ktlint`.
- JDK selection and persisted JVM config live in `jdk.go` and
  `MervCode/jvm.json` (`JDKPath`, `GradlePath`, `KotlinLSPPath`,
  `GradleUserHome`, `Offline`, `KPMPath`, `KPMOffline`).
- Gradle actions live in `gradle.go`: project wrapper first, then configured,
  then a MervCode-managed install under
  `~/.local/share/MervCode/gradle/gradle-<version>`, then PATH. Managed installs
  verify SHA-256.
- KPM is a separate Go program in `KPM/`; MervCode invokes the binary and never
  links it. See [`PACKAGE_MANAGER/`](PACKAGE_MANAGER/README.md).

## Tool availability and install flow

- `CheckLanguageTools(lang)` returns runtime/tool availability and
  `autoInstallable`.
- `InstallTools(lang)` runs the selected Go toolchain's managed installers for Go
  tools, or configured installers in `toolchain.go` for other languages.
- The prompt only offers automatic installation when every missing required tool
  has a viable installer; otherwise it shows manual hints. After installation it
  re-checks tools and only closes when resolved.
- Java runtime/tooling resolves through the JVM manager (`jdk.go`); Kotlin
  components and bundled runtimes are detected without starting a JVM. The Java &
  Kotlin panel shows JDK/Kotlin/Gradle/KPM state and accepts path overrides.
- GUI apps can inherit limited PATH values, so `findToolBinary` checks PATH plus
  `GOBIN`, `GOPATH/bin`, and `~/go/bin`; bundled Java/Kotlin tools are resolved by
  their language-specific `IsAvailable`/`Resolve` hooks instead of PATH lookup.
- Rust tolerates rustup shims: binaries are probed by execution, so a shim that
  fails `--version`/`clippy --version` is reported installed-but-nonfunctional
  rather than silently treated as available. The Rust panel shows the probe
  error and setup guidance.

## TypeScript server fallback

`typescript-language-server` needs `typescript/lib/tsserver.js`. Plain JS/JSX projects may not install TypeScript locally. `typescript_lsp.go` provides a fallback to MervCode's own frontend TypeScript install or global npm TypeScript so `.js`/`.jsx` still get LSP features.

## Biome notes

`pnpm --dir frontend run lint` may report broad existing formatting/config issues. Do not mass-format unrelated files unless explicitly requested. For focused work, run TypeScript checks and diagnostics for touched files and report broad lint failures separately.

## Generated Wails bindings

Go methods exposed to the frontend are generated under `frontend/wailsjs` by Wails. If adding/removing/changing exported `App` methods, regenerate bindings through the normal Wails workflow and restart the app.

## Validation note for Rust

Backend Rust tests live in `rust_toolchain_test.go` and run under `go test ./...`.
They include fake-tool/validation tests plus host-dependent real Cargo workflows
and cancellation (skipped only when Rust is not installed on the machine).
`rust-analyzer` runtime tests require a host where that rustup component is
actually installed; shim existence alone is intentionally not accepted.
