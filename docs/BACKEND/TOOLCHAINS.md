# Toolchains, Formatters, and Linters

`toolchain.go` is the central registry. Every backend entry point (LSP, formatting,
linting, availability checks) routes through it.

## Registered toolchains (verified)

### Go

| Field | Value |
| --- | --- |
| ID / Name | `go` / Go |
| LSP | `gopls -mode=stdio` (resolved from the selected Go toolchain; `IsAvailable`/`Resolve` set env/GOROOT) |
| Formatter | `gofmt` by default, or `goimports` when configured (stdin) |
| Linter | optional: `golangci-lint` or `staticcheck` (dynamic resolve + parser). Missing linter does not block editing. |
| Markers | `go.mod`, `go.work` |
| Runtime | `go` (selected/managed installation) |
| Installers | `go install` for gopls/goimports/staticcheck/golangci-lint/dlv using the selected Go toolchain |

Go has a first-class environment model (`go_toolchain.go`): detected/managed installs,
selected version, GOROOT/GOPATH/GOBIN/GOMOD/GOWORK/GOOS/GOARCH/CGO, module/workspace
status, stdlib presence, and per-tool status. Managed installs (`go_install.go`) use
official `go.dev/dl` metadata, SHA-256 verification, extraction, and post-install
binary/version verification. Project actions (`go_project.go`) expose module init,
tidy, download, test, build, run, and cross-compile with streamed output.

Because `golangci-lint run` has no stdin mode, the Go linter operates on the file's
last-saved contents on disk, not the unsaved buffer. Staticcheck also lints package
sources from disk.

### TypeScript / JavaScript family

| Field | Value |
| --- | --- |
| ID / Name | `typescript` / TypeScript / JavaScript |
| LSP | `typescript-language-server --stdio` |
| Initialization | `typescriptInitializationOptions()` injects a fallback `tsserver.path` |
| Formatter | `prettier --stdin-filepath <path>` |
| Linter | `eslint` (stdin, dynamic args, JSON parser) |
| Markers | `tsconfig.json`, `jsconfig.json`, `package.json` |
| Runtime | `node` |
| Installers | `npm install -g typescript typescript-language-server`, `prettier`, `eslint` |

Monaco IDs `typescript`, `typescriptreact`, `javascript`, `javascriptreact` all
canonicalize to the single `typescript` toolchain via `canonicalToolchainLang`.

### Rust

Rust is enabled in the live registry (`rust`).

- Environment model: `rust_toolchain.go` — `RustConfig`, installations, tool
  probing, `RustEnvironment`, `GetRustConfig`, `SetRustConfig`, tool installs.
- Config: `MervCode/rust.json` (`rustcPath`, `cargoPath`, `rustupPath`,
  `analyzerPath`, `rustfmtPath`, `defaultProfile`, `target`, `toolchain`,
  `offline`, `locked`, `features`, `allFeatures`). Validation rejects invalid
  profiles/targets/toolchains/features and non-executable configured paths;
  saves are atomic.
- Detection: resolves explicit paths, PATH, Cargo bin dirs, and rustup locations;
  probes every tool by running real version commands. Rustup shims whose
  component is missing are reported `installed: true, functional: false`.
- LSP: `rust-analyzer` via `ResolveRustLSP` (requires functional `rustc`/`cargo`
  and rust-analyzer). Initialization options come from
  `rustInitializationOptions` in `GetLanguageProfile("rust", root)`: direct
  `checkOnSave`, `check.command` (`clippy` when functional else `check`), and
  `cargo.target`/`features`/`extraEnv`/`extraArgs`.
- Formatter: `rustfmt --edition <manifest edition> --emit stdout` over stdin
  (`ResolveRustFormatter`).
- Linter: `cargo clippy --manifest-path <Cargo.toml> --message-format=json
  --all-targets` (`ResolveRustLinter`), parsed by `parseRustClippyJSON` with a
  pretty-output fallback and filtered to the linted file.
- Markers: `Cargo.toml`, `Cargo.lock`, `.cargo/config.toml`,
  `rust-toolchain.toml`.
- Runtime: `rustc`/`cargo`; installers for `rust-analyzer`, `rustfmt`, and
  `clippy` run `rustup component add <component>` only when rustup itself is
  functional. Required tools are `rustc`, `cargo`, `rust-analyzer`, `rustfmt`;
  `rustup` and `clippy` are optional for `ToolStatus`.
- Project actions: `rust_project.go` implements read-only manifest/workspace
  inspection (`RustProjectInfo`), `RustBuild`, `RustCheck`, `RustTest`,
  `RustRun`, `RustClippy`, `RustFormat`, `RustClean`, dependency add/remove, and
  templates via `RustCreateProject` (binary, cli, library, workspace,
  multi-module). Runs stream `rust:started`/`rust:output`/`rust:done` and are
  cancellable (`RustCancel`, `StopAllRustRuns`). Unix cancellation kills the
  process group; Windows uses `taskkill /T /F`.
- Terminal: `rust:selected` profile injects the selected Rust/Cargo environment
  into the host shell.
- Panel: `RustPanel.tsx` exposes toolchain/tools/config/project/actions/
  dependencies/templates/output.
- Debugging: no DAP debugger UI / CodeLLDB integration (`gdb`/`lldb` are C/C++
  profile tools only; see [`../DEBUGGING/GDB_LLDB.md`](../DEBUGGING/GDB_LLDB.md)).

### Java

Java is enabled in the live registry.

- LSP: bundled JDTLS (`runtime/java/jdtls`), resolved by `ResolveJDTLS`, with JDK/JRE selection from the JVM manager.
- Formatter: `google-java-format` (bundled jar, resolved by `ResolveGoogleJavaFormat`).
- Linter: Checkstyle (resolved by `ResolveCheckstyle`).
- Markers: `pom.xml`, Gradle files, `kpm.json`, `kpm.lock`, `kpm.run`.
- Runtime: `java`, resolved through the JVM manager (`jdk.go`), not a bare PATH lookup.
- Install flow: no automatic JDK download. `CheckLanguageTools` reports whether a JDK is resolvable and points at the Java & Kotlin panel; bundled JDTLS/formatter/linter missing states are reported as manual hints.
- Panel: `JvmPanel.tsx` shows the resolved JDK, detected JDKs, JDTLS availability, Gradle status/tasks, managed Gradle install, and KPM.

### Kotlin

Kotlin is enabled in the live registry.

- LSP: bundled JetBrains Kotlin LSP (`runtime/kotlin/kotlin-lsp-<platform>`), resolved by `ResolveKotlinLS`.
- Formatter: `ktfmt` (`ResolveKtfmt`).
- Linter: `ktlint` (`ResolveKtlint`).
- Markers: Gradle/KPM files.
- Runtime: Kotlin LSP launcher (`intellij-server` placeholder in registry); component detection is independent.
- Install flow: no automatic Kotlin download. Missing compiler/LSP/components are reported with manual guidance; the Java & Kotlin panel accepts a Kotlin LSP directory override.
- Panel: `JvmPanel.tsx` shows compiler/launcher/stdlib/LSP/Java component status, versions, paths, and the LSP override.

Kotlin detection reports compiler (`kotlinc`), runtime launcher (`kotlin`), stdlib, language server, and Java runtime separately (`kotlin_env.go`). A missing optional component does not make the compiler look missing. `CheckLanguageTools` treats Kotlin as usable when the compiler or the LSP is available, and reports missing LSP/tools separately. `SetJVMConfig` invalidates the Kotlin environment cache so a path override is reflected immediately.

## Availability detection

`findToolBinary(name)` (in `toolchain_manager.go`) resolves executables using:

- `exec.LookPath` (PATH)
- `GOBIN`, `GOPATH/bin`, and `~/go/bin` fallbacks
- Windows extension handling (`.exe`, `.cmd`, `.bat`)

This PATH-tolerant approach exists because GUI-launched apps often inherit a shorter
environment than a terminal.

`lspToolAvailable`, `formatterToolAvailable`, `linterToolAvailable` call each config's
optional `IsAvailable` hook first, then fall back to binary lookup. This matters for
bundled tools whose `Command` is a placeholder rather than a real PATH binary.

## Installation

`CheckLanguageTools(lang)` returns `ToolStatus` with runtime/tool state plus
`autoInstallable`, which is true only when every missing required tool has at
least one installer whose own binary resolves on this machine. The prompt only
offers automatic installation when that flag is true.

`InstallTools(lang)`:

1. Rejects unknown toolchains.
2. Verifies the language runtime is usable: `go`/`node` via `findToolBinary`,
   Java via the JVM manager (`resolveJDK`), Kotlin via compiler/LSP detection,
   Rust via `rustCheckStatus` (functional `rustc`+`cargo`).
3. Go installs missing required tools through the selected Go toolchain.
   Rust installs missing components with `rustup component add` only when
   rustup is functional.
4. Other languages run each missing tool's first viable configured installer.
5. Executes synchronously, capturing combined output.
6. Emits `toolchain:installProgress` events with `installing` / `success` / `error`.
7. Aggregates failures into one returned error.

After installation the prompt calls `CheckLanguageTools` again and only closes
when the required state is actually resolved. If no installer is viable,
`ManualInstallHints` are returned as an actionable message; human-readable hint
strings are never executed as commands.

Limitations:

- Global installs only (no project-local tool resolution).
- No version pinning.
- Generic tool installs are synchronous; Go managed installs stream progress.
- No cancellation for generic tool installs.
- `npm`/`go`/`brew`/`scoop` must already exist.

## Formatting — `FormatDocument(lang, filePath, content)`

1. Looks up the toolchain and its formatter.
2. Resolves command/args (static, dynamic by path, or custom `Resolve`).
3. Writes content to the tool's stdin when `Stdin` is true; otherwise uses the path.
4. Returns stdout as the formatted document.
5. Returns an error containing stderr on non-zero exit.

Wired languages: Go (`gofmt`/`goimports`), TypeScript family (`prettier`), Java
(google-java-format via the JVM manager), Kotlin (ktfmt on the bundled JBR or a
resolved JDK), C/C++ (`clang-format`), and Rust (`rustfmt` with manifest
edition). Formatter/Linter configs may optionally supply `Env` hooks; Rust uses
these to inject the selected toolchain/Cargo environment.

## Linting — `LintDocument(lang, filePath, content)`

1. Looks up the toolchain and linter.
2. Resolves args: ESLint reads the buffer from stdin (`--stdin --stdin-filename`);
   golangci-lint runs `run --out-format json .` with the working directory set to
   the file's folder, then filters results to the open file.
3. Runs the tool and parses output into normalized `LintDiagnostic`.
4. Positions are 1-based by contract with the frontend marker mapper.

Wired languages: TypeScript family (`eslint`), Go (`golangci-lint`/`staticcheck`),
Java (Checkstyle on saved disk content), Kotlin (ktlint JSON output), C/C++
(`clang-tidy`), and Rust (`cargo clippy` JSON/pretty output on saved disk
content).

### Tool-specific behavior

- **ESLint** (`eslint.go`): runs with JSON output and maps messages to diagnostics.
- **golangci-lint** (`golangci-lint.go`): runs against the on-disk package
  directory containing the file (so unsaved buffers are not linted) and parses its
  JSON `Issues` array, filtering to the open file.
- **Checkstyle** (`checkstyle.go`): XML parser; runs on the last-saved file
  because Checkstyle has no stdin mode, and is best-effort.
- **google-java-format** (`google_java_format.go`): stdin formatter launched on the
  JVM manager's resolved JDK.
- **ktfmt** (`ktfmt.go`): stdin formatter launched on the Kotlin LSP's bundled JBR
  or a resolved JDK.
- **ktlint** (`ktlint.go`): stdin linter with JSON output parsed into normalized
  diagnostics.
- **rustfmt** (`rust_language.go`): `--edition <manifest edition> --emit stdout`
  over stdin.
- **cargo clippy** (`rust_language.go`): `cargo clippy --manifest-path ...
  --message-format=json --all-targets`, parsed into normalized diagnostics and
  filtered to the open file because Cargo lints the on-disk project.

## Language profiles

`GetLanguageProfile(lang, projectRoot)` returns
`{id, markers, initializationOptions?, settings?}` to the frontend.
Initialization options are sent inside the `initialize` request; `settings` is
the server-specific workspace settings map used for
`workspace/didChangeConfiguration` and `workspace/configuration`. Both can be
project-root aware (the Java profile resolves the same project JDK the server
process uses; the Rust profile rebuilds rust-analyzer Cargo settings from the
current Rust config). Adding server configuration should not require TypeScript
changes.

## Adding a language

1. Implement backend resolvers/parsers.
2. Register the `LanguageToolchain` entry in `toolchain.go` (uncomment/complete the
   Java/Kotlin blocks as the model).
3. Add/adjust the frontend language module and registry.
4. Add extension detection.
5. Verify tool availability, LSP, formatting, and linting end-to-end.
6. Update docs and feature matrix.

See [`../DEVELOPMENT/README.md`](../DEVELOPMENT/README.md) for the full checklist.
