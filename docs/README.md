# MervCode Documentation

This directory is the authoritative documentation set for MervCode. It was written
from a direct audit of the source tree (Go backend, React/TypeScript frontend,
KPM package manager, bundled runtimes, and build configuration), not from the
repository README or existing prose alone.

> **Status vocabulary used throughout these docs**
>
> | Status | Meaning |
> | --- | --- |
> | **IMPLEMENTED** | Code exists end-to-end and is reachable from the running app. |
> | **PARTIALLY IMPLEMENTED** | Some layers exist, but a required layer is missing, disabled, or only wired on one platform. |
> | **PLANNED** | Interfaces, types, or design notes exist but there is no working path. |
> | **BROKEN** | Code exists and is reachable but fails under normal conditions or cannot build. |
> | **UNVERIFIED** | Confirmed present in source but not exercised in this audit (or untestable in this environment). |

## Start here

1. [`PROJECT_OVERVIEW.md`](PROJECT_OVERVIEW.md) — what MervCode is today, verified.
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) — process model, data flow, startup/shutdown.
3. [`FEATURES/`](FEATURES/README.md) — feature-by-feature status matrix.
4. [`ROADMAP/`](ROADMAP/README.md) — prioritized P0–P4 production plan.
5. [`CHANGELOG.md`](CHANGELOG.md) — what changed, newest first (one entry per round).

## Documentation map

### Architecture and system design

| Document | Purpose |
| --- | --- |
| [`PROJECT_OVERVIEW.md`](PROJECT_OVERVIEW.md) | Verified product scope, repository inventory, and major discrepancies. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Wails runtime, Go/React boundary, LSP bridge, lifecycle diagrams. |
| [`BACKEND/`](BACKEND/README.md) | Go packages, bindings, file ops, workspace resolution, terminal, ADB. |
| [`FRONTEND/`](FRONTEND/README.md) | React shell, Monaco, LSP client, linting, settings, components. |
| [`PLATFORM/`](PLATFORM/README.md) | Windows-only behavior, cross-platform gaps, bundled runtime layout. |
| [`DEBUGGING/`](DEBUGGING/GDB_LLDB.md) | GDB/LLDB detection and the current no-DAP / Rust debugging limitation. |
| [`LSP/`](LSP/README.md) | LSP server inventory, architecture, lifecycle, protocol, testing, performance, external references, known limitations. |

### Subsystems

| Document | Purpose |
| --- | --- |
| [`ANDROID/`](ANDROID/README.md) | Android SDK/toolchain detection, ADB service, device management, real ADB shell, scrcpy, and build/deploy workflow. |
| [`LANGUAGES/`](LANGUAGES/LANGUAGE_ARCHITECTURE.md) | Language registry, Java/Kotlin/Gradle, TypeScript/React audit, Rust toolchain/Cargo workflows, and the JVM acceptance matrix. |
| [`PACKAGE_MANAGER/`](PACKAGE_MANAGER/README.md) | KPM Kotlin/JVM dependency manager: architecture, commands, maturity. |
| [`FEATURES/`](FEATURES/README.md) | IMPLEMENTED / PARTIAL / PLANNED / BROKEN / UNVERIFIED classification. |
| [`SECURITY/`](SECURITY/README.md) | Trust boundaries, process execution, path handling, secrets, risks. |

### Working on the project

| Document | Purpose |
| --- | --- |
| [`DEVELOPMENT/`](DEVELOPMENT/README.md) | Build, run, test, lint, validate, and contribution workflow. |
| [`DEVELOPMENT/TESTING.md`](DEVELOPMENT/TESTING.md) | Test inventory, what is covered, and what fails in this environment. |
| [`DEVELOPMENT/LOGGING.md`](DEVELOPMENT/LOGGING.md) | Centralized `logs/` directory, categories, levels, rotation, configuration, secret redaction. |
| [`DEVELOPMENT/TERMINAL_PROFILES.md`](DEVELOPMENT/TERMINAL_PROFILES.md) | Terminal `+`/profile dropdown, local shells, ADB device shells, tabs and reconnect. |
| [`ROADMAP/`](ROADMAP/README.md) | Prioritized P0–P4 engineering plan with acceptance criteria. |
| [`CHANGELOG.md`](CHANGELOG.md) | Chronological record of changes since the audit: one entry per round, newest first. |
| [`AUDIT_REPORT.md`](AUDIT_REPORT.md) | 2026-12-20 repository bug/security/stability audit, verification evidence, residual risks, and deletion log. |

## Legacy documents (preserved)

These files predate the hierarchical set and are retained. Several contain claims
that no longer match the source; each is annotated with a reconciliation note in
[`PROJECT_OVERVIEW.md`](PROJECT_OVERVIEW.md#documentation-vs-code-discrepancies).

- [`ProjectOverview.md`](ProjectOverview.md)
- [`Tooling.md`](Tooling.md)
- [`LanguageSupport.md`](LanguageSupport.md)
- [`LSP-Architecture.md`](LSP-Architecture.md)
- [`SettingsAndTerminal.md`](SettingsAndTerminal.md)
- [`WorkspaceState.md`](WorkspaceState.md)
- [`Troubleshooting.md`](Troubleshooting.md)
- [`FeatureMatrix.md`](FeatureMatrix.md) — a pointer to `FEATURES/README.md`, kept so old links resolve

## Ground rules for future edits

- Classify features from source, never from an existing doc or an interface stub.
- Keep the backend and frontend language-ID distinction (Monaco IDs vs toolchain IDs).
- Do not document a language as supported unless `toolchain.go` registers it and the
  frontend module can reach a working server/formatter/linter.
- Update the matching page here when behavior, file paths, or bindings change.
