# Project Overview

## What MervCode is (verified)

MervCode is a **native desktop IDE** built with:

- **Wails v2** (`github.com/wailsapp/wails/v2 v2.12.0`) as the desktop shell.
- A **Go** backend (`module merv-code`, `go 1.23.0`) exposed to the UI through Wails bindings.
- A **React 19 + TypeScript** frontend built with **Vite 8**, shadcn/ui + Radix UI, and `vscode-workbench@0.1.3` layout primitives.
- **Monaco Editor** for text editing.
- **xterm.js** for the integrated terminal.
- **Tailwind CSS 4** plus a semantic token layer (`frontend/src/lib/tokens.ts`,
  "Midnight Chocolate": warm near-black surfaces, off-white type, Ice Blue
  `#C0D6DF` used rarely) mirrored in `index.css` and pinned by `tokens.test.ts`.
- **Projects**: a folder plus a type (Go / Java / Kotlin / Android / folder) -
  scaffolding, a project window when none is open, a Projects sidebar tab, and
  an activity bar that shows only the panels the type needs.

The app is **frameless**, opens at 1100×700 (minimum 800×500), defaults to a dark
theme, and is designed as a desktop-first IDE rather than a web application.

### Important scope correction

Some material in the repository and in older notes describes MervCode as an
"Android development IDE." The source does **not** support that description:

- The Android side panel supports configurable SDK/adic/scrcpy overrides, ADB
  device monitoring, scrcpy mirroring, app install/launch, file push/pull, and
  Gradle build/install/launch (`android.go`, `android_project.go`,
  `android_monitor.go`, `scrcpy.go`, `frontend/src/components/editor/AndroidPanel.tsx`
  plus `android/*` sections). Live logcat, emulator/AVD lifecycle, and a debugger
  are not implemented.
- The registered language toolchains are **Go**, the **TypeScript/JavaScript
  family**, **Java**, **Kotlin**, **C/C++**, and **Rust**. Java uses bundled
  JDTLS with a JDK resolved through the JVM manager; Kotlin uses the bundled
  JetBrains Kotlin LSP + JBR; Rust uses host rustup/Cargo tooling
  (`rust-analyzer`, `rustfmt`, `clippy`).
- Java/Kotlin formatters and linters (`google-java-format`, Checkstyle, ktfmt,
  ktlint) and the KPM JVM bridge are active. JDK and Kotlin components are not
  auto-downloaded and are reported with manual hints / panel status.

See [`ANDROID/README.md`](ANDROID/README.md) and
[`FEATURES/README.md`](FEATURES/README.md) for the full classification.

## Repository inventory

```text
mervcode/
├── main.go                     Wails entrypoint, window options, shutdown hooks
├── func.go                     App struct, file ops, watcher, search, git, media read
├── lsp_bridge.go               WebSocket ↔ stdio LSP bridge + server registry
├── toolchain.go                Language toolchain registry (Go, TS, Java, Kotlin, Rust, C/C++)
├── toolchain_manager.go        Tool discovery, install viability, availability checks
├── go_toolchain.go, go_language.go, go_install.go, go_project.go  Go environment/install/actions
├── jdk.go, jdtls.go, gradle.go JDK selection, JDTLS launch, Gradle actions/install
├── kotlin.go, kotlin_env.go, ktfmt.go, ktlint.go  Kotlin LSP/JBR + components/format/lint
├── kpm.go, kpm_lsp.go          KPM actions and JVM bridge
├── android.go, android_project.go, android_monitor.go, scrcpy.go  Android panel backend
├── workspace.go                Nearest-marker project-root resolution + cache
├── workspace_state.go          Repo-local workspace registry (.mervcode/workspaces.json)
├── rust_toolchain.go           Rust config/environment/probing/component installs
├── rust_language.go            rust-analyzer LSP/rustfmt/Clippy parsing/options
├── rust_project.go             Cargo inspection/actions/templates/cancellation
├── rust_process_unix.go, rust_process_windows.go  Process-tree cancellation helpers
├── terminal.go                 Cross-platform terminal sessions (go-pty)
├── adb.go                      `adb devices -l` parser and property lookup
├── bundled_runtime.go          Bundled runtime discovery, project hashing, jar lookup
├── eslint.go                   ESLint invocation/parser
├── golangci-lint.go            golangci-lint invocation/parser
├── checkstyle.go               Checkstyle (active Java toolchain)
├── google_java_format.go       google-java-format (active Java toolchain)
├── typescript_lsp.go           Fallback tsserver.js resolution
├── fileLinks.go                Monaco file-link provider backend helpers
├── types/                      Shared Go DTOs (files, LSP, git, search)
├── utils/                      Small Go utility helpers
├── KPM/                        Separate Kotlin/JVM package manager (own Go module)
├── frontend/                   React + Monaco + xterm application
├── runtime/                    Bundled JDTLS/Kotlin LSP/JDK tooling (~1.5 GB)
├── test/                       Fixture directories (git, android, .apple)
├── MervMono/                   Roboto Mono variable fonts + OFL (not the editor font)
├── frontend/src/assets/fonts/  Monaspace Argon/Krypton/Neon/Radon/Xenon woff2 (editor font)
├── .mervcode/workspaces.json   Persisted workspace registry (machine-local paths)
├── docs/                       Documentation (this tree + legacy docs)
├── wails.json                  Wails config (pnpm hooks, app name)
└── go.mod / go.sum             Go module and dependency lock
```

## Technology versions

| Area | Version / choice | Source |
| --- | --- | --- |
| Go module | `merv-code`, Go `1.23.0` | `go.mod` |
| Wails | `v2.12.0` | `go.mod` |
| go-pty | `github.com/aymanbagabas/go-pty v0.2.2` (creack/pty on Unix) | `go.mod` |
| File watching | `github.com/fsnotify/fsnotify v1.9.0` | `go.mod` |
| WebSocket | `github.com/gorilla/websocket v1.5.3` | `go.mod` |
| React | `^18.2.0` | `frontend/package.json` |
| Vite | `^8.0.14` | `frontend/package.json` |
| Monaco | `^0.52.2` | `frontend/package.json` |
| xterm | `@xterm/xterm ^6.0.0` | `frontend/package.json` |
| Tailwind | `^4.3.0` | `frontend/package.json` |
| TypeScript | `^6.0.3` | `frontend/package.json` |
| Biome | `^2.5.2` | `frontend/package.json` |
| Package manager | pnpm (preferred for all frontend commands and Wails hooks) | `wails.json`, `frontend/pnpm-lock.yaml` |

## Runtime modes

1. **Wails desktop build** — `wails build` runs `pnpm install` and `pnpm run build`,
   embeds `frontend/dist`, and produces `merv-code` / `merv-code.exe`.
2. **Source development** — `wails dev` (not to be run automatically; see
   [`DEVELOPMENT/README.md`](DEVELOPMENT/README.md)).
3. **Frontend-only validation** — `pnpm --dir frontend run typecheck|lint|build`.
4. **KPM standalone** — a separate Go module under `KPM/`; not integrated into the
   Wails app at runtime.

## Verified capabilities

| Capability | Status | Evidence |
| --- | --- | --- |
| Frameless Wails window, lifecycle hooks | IMPLEMENTED | `main.go` |
| Workspace folder picker and directory tree | IMPLEMENTED | `FolderDialog`, `ReadDir`, `ExplorerPanel.tsx` |
| File open/save/create/delete/rename | IMPLEMENTED | `func.go`, `useFileOps.ts` |
| Recursive file watcher with events | IMPLEMENTED | `func.go` `StartWatcher` |
| Workspace text search | IMPLEMENTED | `SearchInWorkspace` |
| Git status panel | IMPLEMENTED | `GitStatus`, `SourceControlPanel.tsx` |
| Tabs, dirty state, drag reorder, context menu | IMPLEMENTED | `useTabManager.ts`, `EditorTabs.tsx`, `TabContextMenu.tsx` |
| Monaco editor with settings mapping | IMPLEMENTED | `Editor.tsx`, `toMonacoOptions.ts` |
| Image / video / audio / PDF / CSV / text viewers | IMPLEMENTED | `InspectAndReadFile`, `FileViewer.tsx`; `.xlsx`/`.xls` misrouted to Monaco |
| Go LSP (gopls) hover/completion/definition/references/diagnostics | IMPLEMENTED (requires gopls) | `toolchain.go`, `providers.ts` |
| TS/JS LSP via typescript-language-server | IMPLEMENTED (requires server) | `toolchain.go`, `typescript_lsp.go` |
| Prettier formatting | IMPLEMENTED (requires prettier) | `toolchain.go`, `FormatDocument` |
| ESLint linting | IMPLEMENTED (requires eslint) | `eslint.go`, `lint/runner.ts` |
| golangci-lint linting | IMPLEMENTED (requires binary) | `golangci-lint.go` |
| LSP Inspector | IMPLEMENTED | `LspInspector.tsx`, `lsp_bridge.go` |
| Integrated terminal | IMPLEMENTED (cross-platform) | `terminal.go` uses go-pty; Linux/macOS PTY support |
| Java/Kotlin LSP/format/lint | IMPLEMENTED (requires JDK/Kotlin runtime) | `toolchain.go`, `jdtls.go`, `kotlin.go`, `google_java_format.go`, `checkstyle.go`, `ktfmt.go`, `ktlint.go` |
| Rust LSP/format/lint | IMPLEMENTED (requires host rust-analyzer/rustfmt/clippy; no debugger) | `toolchain.go`, `rust_toolchain.go`, `rust_language.go`, `rust_project.go` |
| Rust Cargo project workflows/templates | IMPLEMENTED (host Cargo) | `rust_project.go`, `RustPanel.tsx`; see `LANGUAGES/RUST.md` |
| Android build/deploy/logcat | IMPLEMENTED (no debugger) | `android.go`, `adb.go`, `android_project.go`, `scrcpy.go`; see `ANDROID/` |
| KPM package manager | IMPLEMENTED (IDE actions + standalone module) | `kpm.go`, `kpm_lsp.go`, `KPM/` |
| Side panels | IMPLEMENTED | Explorer, Search, Source Control, Projects, plus the panels the open project's type needs (Go; Java & Kotlin; Android). C/C++ and Rust panels exist but are not on the rail. |
| Tool install flow | IMPLEMENTED | `CheckLanguageTools` (`autoInstallable`), `ToolchainPrompt` verify-after-install, `JvmPanel`/`GoPanel`/`RustPanel` installers |
| CI | IMPLEMENTED | `.github/workflows/ci.yml`: frontend typecheck/test/build, Go vet/test, `wails build` on Linux/macOS/Windows |
| Cross-platform build | PARTIAL | Terminal builds on Linux/macOS via go-pty; Linux Wails builds need WebKitGTK 4.1 dev packages + `-tags webkit2_41` |

## Documentation vs. code discrepancies

| Claim (README / legacy docs) | Reality in source | Impact |
| --- | --- | --- |
| Terminal is an IDE feature | Backend is cross-platform via go-pty; shell choices are detected at runtime | Cross-platform feature |
| Workspace state in `localStorage["mervcode.workspace-state"]` | Current code uses a **backend registry** at `.mervcode/workspaces.json` plus `mervcode.last-root-path`; legacy key only read as fallback | Legacy docs partially stale |
| CI/automation implied by `.github/` | No workflow files; only `i.js`, `.js`, `.ini` stubs | No automated validation |
| "Android development IDE" framing | SDK/tool detection, ADB service, real ADB shell, scrcpy, build→install→launch; no debugger/AVD lifecycle | Closer but still not Android Studio-equivalent |

## Related documents

- System design and diagrams: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Backend internals: [`BACKEND/README.md`](BACKEND/README.md)
- Frontend internals: [`FRONTEND/README.md`](FRONTEND/README.md)
- Feature status: [`FEATURES/README.md`](FEATURES/README.md)
- Build/test reality: [`DEVELOPMENT/TESTING.md`](DEVELOPMENT/TESTING.md)
