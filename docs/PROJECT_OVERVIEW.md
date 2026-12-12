# Project Overview

## What MervCode is (verified)

MervCode is a **native desktop IDE** built with:

- **Wails v2** (`github.com/wailsapp/wails/v2 v2.12.0`) as the desktop shell.
- A **Go** backend (`module merv-code`, `go 1.23.0`) exposed to the UI through Wails bindings.
- A **React 18 + TypeScript** frontend built with **Vite 8**.
- **Monaco Editor** for text editing.
- **xterm.js** for the integrated terminal.
- **Tailwind CSS 4** plus custom CSS theme tokens for styling.

The app is **frameless**, opens at 1100×700 (minimum 800×500), defaults to a dark
theme, and is designed as a desktop-first IDE rather than a web application.

### Important scope correction

Some material in the repository and in older notes describes MervCode as an
"Android development IDE." The source does **not** support that description:

- The only Android-specific code is a read-only **ADB device list** (`adb.go`,
  `AndroidPanel.tsx`). There is no Gradle invocation, emulator management, APK
  build, deploy, or logcat integration.
- The primary language toolchains that are actually registered and reachable are
  **Go** and the **TypeScript/JavaScript family**.
- **Java** and **Kotlin** frontend modules, bundled runtimes, docs, and disabled
  resolver files exist, but the backend toolchain entries are **commented out**
  in `toolchain.go` and their resolvers live under `pending/` as fully commented
  files. Java/Kotlin LSP/formatter/linter are therefore **not reachable**.

See [`ANDROID/README.md`](ANDROID/README.md) and
[`FEATURES/README.md`](FEATURES/README.md) for the full classification.

## Repository inventory

```text
mervcode/
├── main.go                     Wails entrypoint, window options, shutdown hooks
├── func.go                     App struct, file ops, watcher, search, git, media read
├── lsp_bridge.go               WebSocket ↔ stdio LSP bridge + server registry
├── toolchain.go                Language toolchain registry (Go + TS family enabled)
├── toolchain_manager.go        Tool discovery, install, availability checks
├── workspace.go                Nearest-marker project-root resolution + cache
├── workspace_state.go          Repo-local workspace registry (.mervcode/workspaces.json)
├── terminal.go                 Cross-platform terminal sessions (go-pty)
├── adb.go                      `adb devices -l` parser and property lookup
├── bundled_runtime.go          Bundled runtime discovery, project hashing, jar lookup
├── eslint.go                   ESLint invocation/parser
├── golangci-lint.go            golangci-lint invocation/parser
├── checkstyle.go               Checkstyle (disabled toolchain path)
├── google_java_format.go       google-java-format (disabled toolchain path)
├── typescript_lsp.go           Fallback tsserver.js resolution
├── fileLinks.go                Monaco file-link provider backend helpers
├── types/                      Shared Go DTOs (files, LSP, git, search)
├── utils/                      Small Go utility helpers
├── pending/                    Fully commented Java/Kotlin resolver drafts
├── KPM/                        Separate Kotlin/JVM package manager (own Go module)
├── frontend/                   React + Monaco + xterm application
├── runtime/                    Bundled JDTLS/Kotlin LSP/JDK tooling (~1.5 GB)
├── external/zed/               Vendored third-party Zed editor source (~106 MB)
├── test/                       Fixture directories (git, android, .apple)
├── MervMono/                   Roboto Mono variable fonts + OFL (not the editor font)
├── frontend/src/assets/fonts/  Monaspace Argon/Krypton/Neon/Radon/Xenon woff2 (editor font)
├── .mervcode/workspaces.json   Persisted workspace registry (machine-local paths)
├── .github/                    Stray/minified JS stubs, not real CI configuration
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
| Package manager | pnpm (Wails hooks), npm-compatible scripts | `wails.json`, `frontend/pnpm-lock.yaml` |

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
| Tabs, dirty state, drag reorder, context menu | IMPLEMENTED | `useTabManager.ts`, `TabBar.tsx` |
| Monaco editor with settings mapping | IMPLEMENTED | `Editor.tsx`, `toMonacoOptions.ts` |
| Image / video / audio / PDF / CSV / text viewers | IMPLEMENTED | `InspectAndReadFile`, `FileViewer.tsx`; `.xlsx`/`.xls` misrouted to Monaco |
| Go LSP (gopls) hover/completion/definition/references/diagnostics | IMPLEMENTED (requires gopls) | `toolchain.go`, `providers.ts` |
| TS/JS LSP via typescript-language-server | IMPLEMENTED (requires server) | `toolchain.go`, `typescript_lsp.go` |
| Prettier formatting | IMPLEMENTED (requires prettier) | `toolchain.go`, `FormatDocument` |
| ESLint linting | IMPLEMENTED (requires eslint) | `eslint.go`, `lint/runner.ts` |
| golangci-lint linting | IMPLEMENTED (requires binary) | `golangci-lint.go` |
| LSP Inspector | IMPLEMENTED | `LspInspector.tsx`, `lsp_bridge.go` |
| Integrated terminal | IMPLEMENTED (cross-platform) | `terminal.go` uses go-pty; Linux/macOS PTY support |
| Java/Kotlin LSP/format/lint | PLANNED/BROKEN | toolchain entries commented out, resolvers in `pending/` |
| Android build/deploy/logcat | IMPLEMENTED (no debugger) | `android.go`, `adb.go`, `android_project.go`, `scrcpy.go`; see `ANDROID/` |
| KPM package manager | PARTIAL (separate, untested here) | `KPM/`, own module, network-dependent |
| CI | BROKEN/ABSENT | `.github/` contains minified stubs and no workflow |
| Cross-platform build | PARTIAL | Terminal builds on Linux/macOS via go-pty; Linux Wails builds need WebKitGTK 4.1 dev packages + `-tags webkit2_41` |

## Documentation vs. code discrepancies

| Claim (README / legacy docs) | Reality in source | Impact |
| --- | --- | --- |
| `kotlin.go`, `ktfmt.go`, `ktlint.go` at repo root | Absent; drafts live in `pending/` and are commented out | Root README file map is stale |
| Java and Kotlin are "Supported" | `toolchain.go` Java/Kotlin blocks are commented out | LSP/formatter/linter cannot start; `CheckLanguageTools` returns "no toolchain configured" |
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
