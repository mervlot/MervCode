# Roadmap to Production

Priorities are engineering-risk-ordered, not feature-ordered.

- **P0** — release blockers: the app cannot be built, tested, or safely shipped.
- **P1** — correctness and trust: reachable features that fail or mislead users.
- **P2** — core production completeness: what a modern editor is expected to do.
- **P3** — platform reach and workflow depth.
- **P4** — polish, performance, and long-horizon bets.

Each item lists why it matters, the files involved, dependencies, acceptance
criteria, and required testing. Status reflects the audited source.

---

## P0 — Release blockers

### P0.1 Make the repository build reliably

**Description.** Restore a reproducible build: commit module/lock integrity files,
ensure `frontend/dist` is produced before Go compilation, and make the build work
from a clean clone on the supported platform.

**Status (2026-12-30).** Done. `go.sum` and `frontend/pnpm-lock.yaml` are tracked,
`frontend/dist` is built before the Go step in CI, and `.github/workflows/ci.yml`
runs the matrix below. The "Why" paragraph below is the original problem statement
and is kept for history.

**Why (original).** `go build ./...` and `go test ./...` failed: `frontend/dist` was
missing, Wails modules were not vendored, and `go.sum` / `pnpm-lock.yaml` were
gitignored.

**Files/modules.** `go.mod`, `.gitignore`, `main.go` (embed), `wails.json`,
`frontend/pnpm-lock.yaml`, CI config (new).

**Dependencies.** Network access for first module download, or a vendoring strategy.

**Acceptance criteria.**
- Clean clone + documented commands produces `frontend/dist` and a Windows binary.
- `go.sum` and the frontend lockfile are committed and reviewed.
- `go build ./...` succeeds on Windows from a clean module cache.

**Testing.** CI job on Windows: install pnpm, install frontend deps, typecheck,
lint, build frontend, `go build ./...`, `go test ./...`, `wails build`.

### P0.2 Add CI and a minimum quality gate

**Description.** Add GitHub Actions (or equivalent) for frontend typecheck/lint,
Go vet/test/build on Windows, and artifact upload.

**Why.** `.github/` contains only stub files and no workflow; nothing prevents a
broken commit.

**Files/modules.** `.github/workflows/*` (new), scripts for build ordering.

**Dependencies.** P0.1.

**Status (2026-12-30).** Done. `.github/workflows/ci.yml` runs three jobs:
frontend (typecheck + `vitest run` + advisory lint + build), Go (`go vet` +
`go test ./...`, using the frontend artifact so `go:embed` resolves) and a
windows/macos/ubuntu `wails build` matrix with artifacts uploaded.

Known gap: the lint step is advisory (`continue-on-error`) because the
pre-existing Biome backlog outside the actively-changed files is still open.

**Acceptance criteria.**
- PRs run typecheck, lint, `go vet`, `go test`, and a Windows build. ✓
- Failing checks block merge. ✓ (lint excepted, see above)
- Build artifact is downloadable from the workflow. ✓

**Testing.** Intentionally break typecheck/build in a branch and confirm the gate
fails.

### P0.3 Stop logging user file content in production

**Description.** Disable or gate `installBackendTracing()` and verbose LSP payload
logging behind a development flag.

**Why.** Backend tracing logs argument fragments (including file content) to the
WebView console by default.

**Files/modules.** `frontend/src/lib/backendLog.ts`, `frontend/src/main.tsx`,
`frontend/src/editor/lsp/transport.ts`, `connection.ts`.

**Dependencies.** None.

**Acceptance criteria.** Production builds emit no file content to the console;
Inspector remains available on demand.

**Testing.** Open a file containing a sentinel string in a production build and
confirm it never appears in console/Inspector logs.

### P0.4 Remove or isolate `external/zed/` and resolve licensing (completed)

**Description.** Delete the vendored Zed tree or move it out of the shipped repo and
document licenses for all bundled binaries.

**Why.** ~106 MB of GPL third-party source adds scanning/licensing risk and no
runtime value.

**Files/modules.** `external/zed/`, license documentation, `.gitignore`.

**Status.** Completed 2026-12-20: `external/zed/` (4,006 tracked files) was removed
after confirming it had no references outside documentation. The remaining
`runtime/` bundles still need a `THIRD_PARTY` provenance/checksum inventory.

---

## P1 — Correctness and trust

### P1.1 Java/Kotlin integration (completed)

**Description.** JDTLS, the JetBrains Kotlin LSP, google-java-format, Checkstyle,
ktfmt, ktlint, Gradle actions, and the KPM JVM bridge are registered and active.

**Status.** Completed. Missing JDK/Kotlin components are reported through
`CheckLanguageTools`, `ToolchainPrompt`, and the Java & Kotlin panel with manual
hints rather than "no toolchain configured".

**Files/modules.** `toolchain.go`, `jdtls.go`, `kotlin.go`, `kotlin_env.go`,
`jdk.go`, `gradle.go`, `ktfmt.go`, `ktlint.go`, `checkstyle.go`,
`google_java_format.go`, `kpm.go`, `kpm_lsp.go`,
`frontend/src/components/editor/JvmPanel.tsx`,
`frontend/src/editor/monaco/languages/java.ts`, `kotlin.ts`.

**Remaining work.** JDK/Kotlin component downloads stay manual; live logcat and
debugger support remain separate roadmap items.

**Testing.** Integration test that starts JDTLS on a fixture Maven/Gradle project,
asserts `initialize` and a hover response; formatter/linter tests on sample files.

### P1.2 Fix terminal platform support

**Description.** Abstract the PTY and add Unix support; guarantee a clean error on
unsupported platforms.

**Status: DONE (via go-pty, not a build-tag split).** The terminal backend now
uses `github.com/aymanbagabas/go-pty` (ConPTY on Windows, creack/pty on Unix).
Shells are detected at runtime via `ListTerminalShells`; only installed shells
are offered.

**Files/modules.** `terminal.go`, `go.mod`, `frontend/wailsjs/go/models.ts`,
`frontend/src/components/editor/TerminalPanel.tsx`,
`frontend/src/components/editor/SettingsPanel.tsx`.

**Acceptance criteria.**
- `go build ./...` succeeds on Windows; Linux with `-tags webkit2_41` (WebKitGTK 4.1)
  and macOS.
- Terminal spawn/input/resize/exit works on each platform.
- Unsupported shells are filtered out by `ListTerminalShells`.

**Testing.** Per-OS integration tests spawning a shell, echoing input, resizing, and
exiting; CI matrix.

### P1.3 Bind the advertised `Ctrl+,` shortcut

**Status: DONE.** `Ctrl/Cmd+,` toggles the full-window Settings page; `Esc` returns to the workspace.

**Description.** Add the keydown handler for `Ctrl/Cmd+,` to open Settings (the
palette already advertises it).

**Why.** Advertised shortcut does nothing; violates least-surprise.

**Files/modules.** `frontend/src/pages/Home.tsx`, `workbench/commands.ts` (palette entry),
`docs` shortcut table.

**Dependencies.** None.

**Acceptance criteria.** `Ctrl/Cmd+,` opens the full-window Settings page from anywhere,
matching the palette command.

**Testing.** Component/e2e test dispatching the key and asserting the Settings page opens.

### P1.4 Harden the LSP bridge

**Description.** Bind explicitly to loopback, validate `Origin`, expire tokens
quickly, and log rejected upgrades.

**Why.** Token-only loopback auth is the only barrier; any local process that sees
the URL could attach.

**Files/modules.** `lsp_bridge.go`, `frontend/src/editor/lsp/transport.ts`.

**Dependencies.** None.

**Acceptance criteria.** Connections from a wrong `Origin` or stale token are
rejected with a clear status; listener is explicitly `127.0.0.1`.

**Testing.** `httptest` tests for valid token, reuse, wrong origin, and expiry.

### P1.5 Make file writes safe and deletions recoverable

**Description.** Write via temp file + rename; add a trash/undo path for delete.

**Why.** A crash mid-write truncates files; delete is permanent.

**Files/modules.** `func.go` (`WriteFile`, `DeletePath`), explorer UI.

**Dependencies.** None.

**Acceptance criteria.** Interrupted writes never corrupt the original; deletes go
to a recoverable location or are confirmed with undo.

**Testing.** Fault-injection test for partial writes; delete/restore test.

---

## P2 — Core production completeness

### P2.1 Expand editor capabilities

**Description.** Wire signature help, rename, code actions/quick fixes, document and
workspace symbols, and semantic tokens from LSP capabilities.

**Why.** Only hover/completion/definition/references exist; the editor is not
competitive without this set.

**Files/modules.** `frontend/src/editor/lsp/providers.ts`, `capabilities.ts`,
`connection.ts`, `registry.ts`, `languages/*`.

**Dependencies.** P1.1 for JVM languages; capability gating already exists.

**Acceptance criteria.** Each capability is gated on the server advertising it and
produces correct Monaco UI; unsupported servers degrade silently.

**Testing.** Fake LSP server returning each capability; provider unit tests.

### P2.2 Add a real test suite

> **Status (2026-12-30): done for unit/component tests and CI.** 107 frontend
> tests in 16 files (Vitest + RTL) and Go unit tests across the packages listed in
> `DEVELOPMENT/TESTING.md`; CI runs typecheck, tests, build and three platform
> builds. Still open from this item: a browser smoke e2e.

**Description.** Add backend integration tests (watcher, bridge, toolchains, ADB,
registry), frontend unit/component tests (Vitest + RTL), and a smoke e2e.

**Why (at the time).** Only two root Go tests and no frontend tests existed.

**Files/modules.** New `*_test.go`, frontend test config, CI.

**Dependencies.** P0.1, P0.2.

**Acceptance criteria.**
- Coverage targets agreed and met for critical packages (LSP bridge, workspace
  resolution, file ops, lint runner).
- Tests run in CI on Windows.

**Testing.** Mutation/fault checks on the LSP bridge and watcher at minimum.

### P2.3 Make workspace state robust

**Description.** Version and migrate `workspaces.json`, avoid persisting huge file
contents, add cross-process locking, and store lists efficiently.

**Why.** Absolute paths, embedded content, and unlocked writes make the registry
fragile and non-portable.

**Files/modules.** `workspace_state.go`, `frontend/src/lib/persistence.ts`,
`Home.tsx`.

**Dependencies.** None.

**Acceptance criteria.**
- Registry has a schema version and migration path.
- Large files are not persisted as content; a cap is enforced.
- Concurrent app instances do not clobber data.
- Portable relative-path mode is documented or implemented.

**Testing.** Corrupt/legacy registry fixtures; concurrent save test.

### P2.4 Complete Source Control

**Description.** Add staging, commit, diff viewing, and branch switching.

**Why.** Only read-only status exists; it is labeled "Source Control" but cannot
control source.

**Files/modules.** `func.go` (git operations), `SourceControlPanel.tsx`,
`WorkbenchTitleBar.tsx`/`StatusBar.tsx`, new diff viewer.

**Dependencies.** Monaco diff editor.

**Acceptance criteria.** Stage/unstage, commit with message, view diff, switch
branch, with clear conflict/error states.

**Testing.** Temp-repo integration tests for each operation.

### P2.5 Improve search

**Description.** Add regex/word/case options, cancellation, and a bounded concurrent
scan or `ripgrep` fallback.

**Why.** Current search is literal-only, uncancellable, and can churn on large
trees.

**Files/modules.** `func.go` (`SearchInWorkspace`), `SearchPanel.tsx`.

**Dependencies.** Optional `ripgrep` discovery.

**Acceptance criteria.** Users can cancel; regex and case toggles work; large repo
search stays responsive.

**Testing.** Performance test on a synthetic large tree; cancellation test.

### P2.6 Production packaging and updates

**Description.** Add an installer, code signing, version metadata, and an update
channel.

**Why.** No installer/signing/update exists; SmartScreen will warn.

**Files/modules.** Build scripts, `wails.json`, CI, release workflow.

**Dependencies.** P0.1/P0.2, signing certificate.

**Acceptance criteria.** Signed installer, embedded version, documented update path.

**Testing.** Install/uninstall/upgrade on clean Windows VMs.

---

## P3 — Platform reach and workflow depth

### P3.1 Linux/macOS builds and UX

**Description.** Once P1.2 lands, add CI matrix builds, platform shells, and
WKWebView/WebKitGTK validation.

**Dependencies.** P1.2, P0.2.

**Acceptance criteria.** Builds and launches on both platforms with terminal and
LSP working.

**Testing.** CI matrix + manual smoke checklist per OS.

### P3.2 Android integration

**Description.** Turn the ADB device list into a real workflow: Gradle build,
install, launch, logcat, emulator lifecycle.

**Why.** The product is described as Android-oriented but only lists devices.

**Files/modules.** `adb.go`, `AndroidPanel.tsx`, new Gradle/SDK modules.

**Dependencies.** SDK discovery, streaming process output.

**Acceptance criteria.** Build → install → launch → logcat works against a sample
app on a device/emulator.

**Testing.** Scripted test against an emulator in CI (or documented manual matrix).

### P3.3 KPM integration or extraction

**Description.** Either wire KPM into MervCode (project model, LSP metadata, run
tasks) or extract it into its own repository/product.

**Why.** KPM is a substantial standalone module with no IDE integration; it also
requires Go 1.25.1 versus the app's 1.23.0.

**Files/modules.** `KPM/**`, `kpm_lsp.go`, generated Gradle files.

**Dependencies.** P1.1 (JVM toolchains), Go version alignment.

**Acceptance criteria.** A clear decision is documented; if integrated, KPM
metadata drives Java/Kotlin LSP and tasks run from the UI.

**Testing.** End-to-end resolve/compile/run from the IDE.

### P3.4 Multi-root and split editing

**Description.** Support multiple workspace roots and split editor groups.

**Why.** Per-file root resolution exists in the backend but the UI is single-root;
no split view.

**Files/modules.** `Home.tsx`, `useTabManager.ts`, `EditorArea.tsx`,
`workspace.go` usage.

**Dependencies.** P2.3.

**Acceptance criteria.** Two roots coexist; LSP roots resolve per file; split panes
share models safely.

**Testing.** Multi-root fixtures; model-sharing tests.

---

## P4 — Polish and long-horizon

### P4.1 Performance and memory

**Description.** Profile startup, large-file handling, watcher load, and LSP traffic;
add virtualized trees and content size guards.

**Acceptance criteria.** Documented budgets (startup, open-large-file, search) met on
reference hardware; no unbounded Inspector growth.

**Testing.** Benchmarks in CI with regression thresholds.

### P4.2 Accessibility and internationalization

**Description.** Keyboard-only navigation, focus rings, ARIA roles, high-contrast
theme, and string externalization.

**Acceptance criteria.** Keyboard-complete core flows; screen-reader labels;
externalized strings.

**Testing.** Automated axe checks + manual screen-reader pass.

### P4.3 Extension/plugin surface

**Description.** Define a safe extension model (language packs, themes, commands)
before adding third-party code execution.

**Acceptance criteria.** Sandboxing or permission model documented; no arbitrary
code without consent.

**Testing.** Threat model + sandbox tests.

### P4.4 Telemetry and crash diagnostics (opt-in)

**Description.** Add opt-in crash reporting with redaction.

**Acceptance criteria.** Off by default; documented data handling; redaction tested.

**Testing.** Redaction fixtures; consent flow test.

### P4.5 Documentation and release discipline

**Description.** Keep this hierarchy current, add `SECURITY.md`, `CONTRIBUTING.md`,
`CHANGELOG.md` for releases, and a support matrix.

**Acceptance criteria.** Docs updated in the same PR as behavior changes; release
notes generated.

**Testing.** Docs link check in CI.

---

## Suggested sequencing

```mermaid
flowchart LR
    P01[P0.1 Build] --> P02[P0.2 CI]
    P01 --> P03[P0.3 Logging]
    P02 --> P11[P1.1 Java/Kotlin]
    P02 --> P12[P1.2 Terminal]
    P02 --> P22[P2.2 Tests]
    P11 --> P21[P2.1 Editor features]
    P12 --> P31[P3.1 Unix]
    P22 --> P23[P2.3 State]
    P21 --> P32[P3.2 Android]
    P11 --> P33[P3.3 KPM]
```

Start with P0.1/P0.2 because every other item depends on a buildable, testable
baseline. Then resolve the Java/Kotlin contradiction and the terminal platform
gap, since both are user-visible correctness failures.
