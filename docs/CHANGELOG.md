# Changelog

This is the documentation-audit changelog for the source tree as it exists today. It
records what the audit established and what was added to `docs/`. It is **not** a
product release history — the application has no embedded versioning, and no
git tags were used to produce this document.

## Update: Java / Kotlin / Gradle / KPM language support

- Re-enabled `java` and `kotlin` toolchains and added the full LSP provider set
  (signature help, completion resolve, declaration/type definition/
  implementation, document highlights, document symbols, code actions + resolve,
  rename + prepareRename, range formatting, folding, semantic tokens, inlay
  hints). Server code actions dispatch through one
  `mervcode.lsp.executeCommand` command.
- New JVM backend: `jdk.go` (discovery/selection, `JVMConfig`, `mergeEnv`),
  `jdtls.go` (bundled Equinox launcher, per-project workspace),
  `kotlin.go` (JetBrains Kotlin LSP over bundled JBR),
  `ktfmt.go`/`ktlint.go`, and `gradle.go` (wrapper-first actions, managed
  install with SHA-256, cancellation, offline, error classification).
- New `JvmPanel` sidebar tab ("Java & Kotlin") exposing JDK, Gradle, and KPM
  controls, with `gradle:output`/`kpm:output` streaming.
- KPM integration: `kpm.go` bindings and `kpm_lsp.go` bridge generation.
  `KPMTasks` now treats a missing `kpm.run` as an empty task list, not an error.
- Real verification: JDTLS handshake (26 capabilities), Kotlin LSP handshake
  (25 capabilities), Gradle 9.9.4 `java-app`/`kotlin-app`/`multi-module`
  builds, and KPM end-to-end compile/test/run. See
  [`LANGUAGES/JAVA_KOTLIN_AUDIT.md`](LANGUAGES/JAVA_KOTLIN_AUDIT.md) and
  [`KPM/KPM_TEST_RESULTS.md`](KPM/KPM_TEST_RESULTS.md).
- New tests: `jvm_tools_test.go`, `jvm_fixtures_test.go`, and the env-gated
  `jvm_lsp_integration_test.go` (`MERVCODE_JVM_LSP_INTEGRATION=1`).

## Audit baseline

- **Date:** 2026-12-10
- **Scope:** entire repository (`go` backend, React/TypeScript frontend, `KPM` module,
  `runtime/`, `external/`, `.github/`, tests, build config).
- **Method:** direct source reading; no behavior inferred from filenames, README
  claims, or interface stubs. Build/test commands were attempted and their real
  outcomes recorded.
- **Non-goals:** no application source was modified; no dependencies were installed;
  `wails dev` was not run; nothing was committed.

## Update: terminal cross-platform (go-pty) and shell detection

- `terminal.go` now uses `github.com/aymanbagabas/go-pty v0.2.2` instead of
  `github.com/UserExistsError/conpty`. On Windows go-pty talks to the
  pseudo-console API; on Unix it uses creack/pty. The `conpty` dependency is
  gone from `go.mod`.
- New `ListTerminalShells` binding returns only installed shells; the system
  default is exposed as the `value: ""` entry with `isDefault: true`.
- Frontend terminal profile updates: shell choices come from the backend
  detection, unavailable shells are not shown, and unknown selections fall
  back to the system default.
- `dev.sh` added at the repo root for Linux dev runs: sets `PATH`,
  `PKG_CONFIG_PATH` (local WebKitGTK dev headers extracted without sudo),
  `GOTOOLCHAIN=local`, and runs `wails dev -tags webkit2_41`.
- Linux Wails builds that link WebKitGTK 4.1 require the `webkit2_41` tag.

## Documentation added

| Path | Contents |
| --- | --- |
| `docs/README.md` | New authoritative index; legacy links preserved. |
| `docs/PROJECT_OVERVIEW.md` | Verified scope, inventory, doc-vs-code discrepancies. |
| `docs/ARCHITECTURE.md` | Process model, startup/shutdown, bindings/events, LSP flow. |
| `docs/BACKEND/` | Bindings/DTOs, file ops/search/git, workspace+p persistence, LSP bridge, toolchains, terminal, ADB. |
| `docs/FRONTEND/` | App shell, editor/Monaco, LSP client, linting, settings/state, components, terminal UI. |
| `docs/ANDROID/` | Real state of Android/ADB support. |
| `docs/PACKAGE_MANAGER/` | KPM overview, architecture, command reference. |
| `docs/FEATURES/` | IMPLEMENTED/PARTIAL/PLANNED/BROKEN/UNVERIFIED matrix. |
| `docs/DEVELOPMENT/` | Build/run, testing, code style. |
| `docs/PLATFORM/` | Windows-only reality, cross-platform gaps, bundled runtime layout. |
| `docs/SECURITY/` | Trust boundaries, process execution, bridge, path handling, supply chain. |
| `docs/ROADMAP/` | Prioritized P0–P4 plan with acceptance criteria. |
| `docs/CHANGELOG.md` | This file. |

## Documentation corrected or reconciled

| Legacy document | Issue found | Resolution |
| --- | --- | --- |
| `docs/ProjectOverview.md` | Describes Java/Kotlin support as working. | Kept; reconciled in `PROJECT_OVERVIEW.md` and `FEATURES/`. |
| `docs/LanguageSupport.md` | Claims Java/Kotlin toolchains; references root-level Kotlin Go files. | Kept; source shows commented-out toolchains and `pending/` drafts. |
| `docs/FeatureMatrix.md` | Overstates implemented features. | Kept; superseded by verified `FEATURES/README.md`. |
| `docs/LSP-Architecture.md` | Historically references direct bindings. | Kept; current path is the WebSocket bridge only. |
| `docs/Tooling.md` | Lists Java/Kotlin tools as active. | Kept; active set is Go + TypeScript family. |
| `docs/SettingsAndTerminal.md` | Terminal described generally. | Kept; terminal is cross-platform via go-pty (see the update above). |
| Root `README.md` | Lists Java and Kotlin as supported language families. | Flagged as a discrepancy; not edited (documentation-only scope). |

## Verified code-state findings

### Build and test

- `go build ./...` **fails** on Linux: `github.com/UserExistsError/conpty` excludes
  all files under build constraints; `main.go` also requires `frontend/dist`, which
  is absent.
- `go test ./...` **fails** for the same reasons plus a Wails module download
  timeout in this environment.
- `KPM go test ./...` **did not complete**: it attempted to download Go 1.25.1.
- Frontend `typecheck`/`lint` were **not run**: `frontend/node_modules` and
  `frontend/dist` are missing.

### Language support

- Go backend toolchains registered: `go`, `typescript`. The `java` and `kotlin`
  entries are entirely commented out in `toolchain.go`.
- `pending/jdtls.go`, `pending/kotlin.go`, `pending/kpm_lsp.go`, `pending/ktfmt.go`,
  `pending/ktlint.go` are `package pending` and fully commented.
- `lsp_bridge.go` still contains commented-out calls to
  `ensureKPMJVMProjectModel`, so even a future JVM toolchain would not get the
  generated Gradle/Eclipse project model without re-enabling that code.
- `kpm_lsp_test.go` is internally inconsistent: the generation call is commented
  out but the test still asserts generated files exist.
- Frontend still registers `java`/`kotlin` Monaco language modules, so those files
  get syntax highlighting and provider registration but no working LSP, format, or
  lint. `ResolveProjectRoot`/`CheckLanguageTools` return "no toolchain configured".

### Terminal

- `terminal.go` now uses go-pty (cross-platform); the root package builds on
  Linux/macOS. Linux Wails builds need WebKitGTK 4.1 dev packages and the
  `-tags webkit2_41` tag (wired up by `dev.sh` on hosts without system
  packages).

### Android

- Only ADB device enumeration and property lookup exist. No Gradle, APK, deploy,
  emulator, or logcat integration.

### KPM

- Standalone Go module (`module kpm`, `go 1.25.1`), not linked into the app.
- Maven-compatible resolver, cache, lockfile, compiler, and task runner are present
  in source with unit tests in seven packages.
- No MervCode integration; generated Gradle files imply an intended JDTLS/Kotlin LS
  interoperability path that is not wired.

### Repository hygiene

- `.gitignore` ignores `go.sum`, `pnpm-lock.yaml`, `KPM`, `runtime/`, `.mervcode/`,
  and `AGENTS.md`, yet these are present/committed. Lockfile ignoring is a
  reproducibility and security concern.
- Stray artifacts present: `merv-code.exe`, `wails-err.log`, `wails-out.log`,
  `w.csv`, `frontend/errors.txt`, `frontend/tsc-errors.txt`, `KPM/kpm`,
  `KPM/kpm.exe`.
- `.github/` contains only stub files (`.ini`, `i.js`, `.js`), no workflows.
- `.mervcode/workspaces.json` contains machine-local Windows paths and persisted
  tab content.
- `external/zed/` (~106 MB) is vendored GPL third-party code, unused at runtime.

## Status vocabulary adopted

| Status | Meaning |
| --- | --- |
| IMPLEMENTED | Reachable end-to-end from the running app. |
| PARTIALLY IMPLEMENTED | Some layers exist; a required layer is missing/disabled/platform-bound. |
| PLANNED | Types/design/interfaces only. |
| BROKEN | Reachable but fails, or cannot build. |
| UNVERIFIED | Present in source but not exercised in this environment. |

## Known documentation gaps (future work)

- No runtime verification on Windows was possible; Java/Kotlin, terminal, and
  packaging remain UNVERIFIED beyond source inspection.
- KPM behavior was not executed against Maven Central.
- No automated docs link/lint check exists.

See [`ROADMAP/README.md`](ROADMAP/README.md) for the engineering plan that would
close these gaps.
