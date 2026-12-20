# Rust Support

Rust is a first-class language integration built on the existing MervCode
language registry, LSP bridge, toolchain prompt, terminal profiles, and
sidebar-panel patterns. Tooling is provided by official rustup/Cargo binaries
(`rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`, `clippy`); no fake
compiler, package manager, or download source is used.

## Configuration (`MervCode/rust.json`)

Persisted per user (under `os.UserConfigDir()/MervCode/rust.json`, mode `0600`)
with atomic temp-file + rename writes. Empty paths mean auto-detect.

| Field | Behavior |
| --- | --- |
| `rustcPath`, `cargoPath`, `rustupPath`, `analyzerPath`, `rustfmtPath` | Optional explicit executable overrides. Validated as existing, executable files (not directories) before saving. |
| `defaultProfile` | `debug` or `release` (normalized; invalid values rejected). |
| `target` | Optional Rust target triple (validated identifier characters). |
| `toolchain` | Optional `rustup` toolchain override; exported as `RUSTUP_TOOLCHAIN`. |
| `offline` | Adds `--offline` / `CARGO_NET_OFFLINE=true` to Cargo actions and rust-analyzer env. |
| `locked` | Adds `--locked` to Cargo build/check/test/run/clippy actions. |
| `features`, `allFeatures` | Default Cargo feature selection: `--features <list>` and/or `--all-features`; feature names are validated. |

Bindings: `GetRustConfig()`, `SetRustConfig(cfg)`, `RustEnvironment(root)`.
`SetRustConfig` validates and persists config, invalidates the Rust environment
cache, and returns the freshly detected environment. Project mutations also
invalidate the cache so sidebar state does not go stale.

## Environment detection

`RustEnvironment` reports every usable installation, the selected installation,
tool statuses, and (when a project root is supplied) read-only Cargo project
information.

- Candidate resolution checks explicit configured paths, PATH, Cargo bin
  directories (`CARGO_HOME`, `~/.cargo/bin`, `%USERPROFILE%\.cargo\bin`),
  and rustup locations.
- Probing executes real binaries with version commands, not just path checks.
  `rustc`/`cargo` must both be functional for the selected installation to be
  considered functional (`rustup` shims alone are not proof).
- `rustup` creates shims (for example `rust-analyzer`) even when the component
  is missing. Those tools are reported as `installed: true`, `functional: false`
  with the probe error so they are never presented as usable.
- `rustup` and `clippy` are optional for `ToolStatus`; `rustc`, `cargo`,
  `rust-analyzer`, and `rustfmt` are required for full editing support.
- `CheckLanguageTools("rust")` sets `autoInstallable` only when required
  components are missing, rustup itself is functional, and every missing
  required component has an installable rustup component. Otherwise it shows
  manual rustup guidance.
- `InstallTools("rust")` runs only `rustup component add rust-analyzer`,
  `rustup component add rustfmt`, and `rustup component add clippy` through a
  functional rustup. Progress is emitted on both `rust:installProgress` and the
  shared `toolchain:installProgress` event, so the Rust panel and
  `ToolchainPrompt` both work.

## Editor and LSP

`frontend/src/editor/monaco/languages/rust.ts` registers Monaco language `rust`
and wires:

- **LSP**: rust-analyzer through the existing `openLSPDocument` /
  `lsp_bridge.go` path. One connection is cached per
  `(rust, resolved project root)` by the existing connection registry; hidden
  tabs do not spawn duplicate servers. Project roots resolve via markers
  `Cargo.toml`, `Cargo.lock`, `.cargo/config.toml`, and `rust-toolchain.toml`,
  so every member of a Cargo workspace resolves to the workspace root.
- **Formatting**: `FormatDocument("rust", …)` runs `rustfmt --edition <edition>
  --emit stdout` over stdin. Edition comes from the nearest `Cargo.toml`
  (default 2021).
- **Linting**: `registerLinter("rust", model, { onSaveOnly: true })` runs
  `cargo clippy --manifest-path <Cargo.toml> --message-format=json
  --all-targets` (plus configured target/features/offline/locked args). Cargo
  clippy reads the project from disk, so markers refresh on save rather than on
  every keystroke. Diagnostics are parsed from `compiler-message` JSON spans and
  filtered to the linted file; pretty cargo diagnostics are parsed as fallback.

All standard LSP providers in the existing frontend (completion, hover,
diagnostics, definition/declaration, references, rename, document/workspace
symbols, code actions, signature help, semantic tokens, inlay hints, folding,
range formatting) apply to rust-analyzer through the shared provider layer.

rust-analyzer settings are built by `rustInitializationOptions` from the current
Rust config and returned by `GetLanguageProfile("rust", root)` as direct
`initializationOptions`:

- `checkOnSave: true`
- `check.command`: `clippy` when a functional Clippy is available, otherwise
  `check`
- `cargo.target`, `cargo.features` (sorted; omitted when empty), `cargo.extraEnv`
  (`CARGO_NET_OFFLINE` / `RUSTUP_TOOLCHAIN` when configured), and
  `cargo.extraArgs` (`--offline`, `--locked`, `--all-features`)

Changing Rust config requires restarting the rust-analyzer server from the LSP
Inspector to apply configuration changes to a running session (the Rust panel
mentions this after saving).

## Cargo projects and actions

Read-only project inspection parses `Cargo.toml` (package name/version/edition,
workspace markers, member expansion, packages, dependencies) without mutating
the project. Invalid manifests return a clear error instead of being treated as
empty.

Bindings in `rust_project.go`:

| Binding | Behavior |
| --- | --- |
| `RustProjectInfo(root)` | Read-only manifest/workspace/package/dependency summary. |
| `RustBuild(root, pkg, profile, target)` | `cargo build` with profile/target/package selection. |
| `RustRun(root, pkg, profile, target, runArgs)` | `cargo run` with profile/target/package selection and explicit program arguments (split without a shell). |
| `RustCheck(root, pkg, profile, target)` | `cargo check`. |
| `RustTest(root, pkg, profile, target)` | `cargo test`. |
| `RustClippy(root, pkg, profile, target)` | `cargo clippy`, normalized diagnostics. |
| `RustFormat(root)` | `cargo fmt`. |
| `RustClean(root, pkg)` | `cargo clean`. |
| `RustAddDependency(req)` | `cargo add` for version, path, or git dependencies with features/optional/dev/build/no-default-features and package selection. |
| `RustRemoveDependency(root, pkg, name, dev)` | `cargo remove`. |
| `RustCreateProject(root, kind, name)` | Creates one of the templates below; refuses non-empty target directories. |
| `RustCancel(runID)` / `StopAllRustRuns()` | Cancels a single running action / all actions on app shutdown. |

Behavior details:

- Profiles default to the configured `defaultProfile`; `debug`/`release` are
  passed as `--profile` values where applicable.
- `--manifest-path` points at the resolved project; `--package` selects a
  workspace package when specified.
- Selected toolchain, offline, locked, target, and feature settings are applied
  consistently to the real Cargo invocation; project `Cargo.toml` and
  `.cargo/config.toml` remain authoritative for everything else.
- Output is streamed through `rust:started` (`{runId, kind, command}`),
  `rust:output` (`{runId, chunk}`), and `rust:done` (`{runId, kind, status,
  exitCode, durationMs, error, diagnostics}`) using the same run-ID/cancel
  pattern as Go/Gradle.
- Cancellation uses a per-run context; on Unix the child process group is
  killed (`Setpgid` + `kill(-pid, SIGKILL)`) so Cargo children stop with it. On
  Windows `taskkill /T /F` is used with a direct kill fallback.
- Offline mode with an un-fetched missing dependency fails through Cargo's real
  error quickly rather than hanging or pretending success.

### Project templates

`RustCreateProject` creates complete valid Cargo projects (edition 2021):

- `binary` / `bin`: Hello World `src/main.rs` with unit test.
- `cli`: argument-parsing CLI (`--name <name>`) with tests.
- `library` / `lib`: `src/lib.rs` with test.
- `workspace`: root workspace with `crates/core` library and `crates/app`
  binary depending on it by path.
- `multi-module` / `multi_module` / `multimodule`: root package with binary
  and local library module structure with tests.

Input names are validated (`^[A-Za-z][A-Za-z0-9_-]*$`). Existing files are
never overwritten.

## Terminal integration

`terminal.go` exposes a `rust:selected` terminal profile (`Rust — <rustc
version>`, detail with toolchain/offline) when a functional Rust installation
is detected. Selecting it runs the normal host shell with the Rust/Cargo
environment injected (`PATH` prefixed with selected tool bin directories,
`RUSTUP_TOOLCHAIN` when configured, `CARGO_NET_OFFLINE=true` when offline), via
the existing go-pty terminal session path. There is no fake shell or separate
terminal backend.

## Rust sidebar panel

`frontend/src/components/editor/RustPanel.tsx` is wired as a sidebar tab
(`vars/sideBarTabs.ts`, `Sidebar.tsx`, navigation icon mapping) with focused
sections matching existing Go/JVM panel conventions:

- **Selected toolchain**: status dot, version, source, rustc/cargo/rustup paths,
  root, errors, or official rustup setup steps.
- **Tools**: per-tool functional/installed/not-found state, required/optional
  markers, real probe errors (including shim-without-component errors), and an
  Install missing action only when rustup can actually install components.
- **Cargo settings**: profile, target, toolchain override, offline/locked,
  all-features, feature list, optional path overrides, Save (persists config and
  refreshes environment).
- **Project**: read-only manifest path, workspace/packages/members/dependencies
  summary, manifest errors, and a Refresh action (also from the panel header).
- **Cargo actions**: package selector, run arguments, Build/Run/Check/Test/
  Clippy/Format/Clean, Cancel while running, streamed output, normalized
  diagnostics.
- **Dependencies**: add (name/version/path/git/features/optional/dev/build/
  no-default-features) and remove against the selected package using Cargo.
- **Create project**: template chooser and parent/name fields, refusing
  non-empty destinations.
- **Output**: live streamed command/output/diagnostics with cap to avoid
  unbounded growth.

The shared `ToolchainPrompt` also understands `rust` through
`CheckLanguageTools("rust")` and shows manual hints when automatic install is
not viable.

## Debugging status

MervCode intentionally does **not** claim full Rust debugger support:

- There is no DAP debugger UI or debug adapter client in this codebase, and no
  CodeLLDB integration.
- `gdb`/`lldb` are only external tools for C/C++ profiles; Rust
  `rust-gdb`/`rust-lldb` wrappers are not registered as a separate debugger
  flow. They can still be run from the integrated terminal (the
  `rust:selected` profile injects the Rust environment).
- Full IDE debugging (launch/attach, breakpoints, stack/scopes/variables, DAP)
  remains a future task requiring a real DAP layer; do not treat this
  integration as an IDE debugger.

## Verification

Backend tests in `rust_toolchain_test.go` cover:

- Toolchain registry and project-root markers; config round-trip/validation.
- Fake installations and rustup shim-without-component reporting; missing
  rustup is not auto-installable.
- LSP resolution, rust-analyzer initialization options, broken shim actionable
  error; cache invalidation after project creation; Clippy JSON/pretty parsing;
  invalid manifest and action input validation; project templates.
- Real Rust workflow on a host with Rust (`TestRustRealWorkflow`): binary
  build/check/run/test/clippy/format/clean, `FormatDocument("rust")`, CLI run
  args, library tests, workspace metadata + package selection + build/run/test,
  multi-module tests, local path dependency add/remove, and offline missing
  dependency failure.
- Real cancellation (`TestRustRunCancellation`): long-running binary is stopped
  by `StopAllRustRuns` with a clear cancellation error.

Frontend validation uses `pnpm --dir frontend run typecheck` and `pnpm --dir
frontend run build` (the project has no frontend test runner).

### Host-specific limitations observed

On the development Linux host (`rustc`/`cargo` 1.100.1, `rustup` 1.29.3):

- `rust-analyzer` component is **not installed** (the rustup shim exists but
  fails with `Unknown binary 'rust-analyzer'`), so live rust-analyzer LSP
  initialization could not be verified end-to-end in this environment. The
  backend correctly reports the tool as installed-but-nonfunctional and returns
  an actionable `rustup component add rust-analyzer` error. Install that
  component with a functional rustup to use LSP features.
- `rustfmt` and `clippy` components are functional and exercised by the real
  workflow tests.
- Platform-specific process-cancellation code for Windows and macOS was not
  executed here; Unix group-kill cancellation was tested on Linux.
