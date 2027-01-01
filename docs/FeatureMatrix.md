# Feature Matrix

Roadmap and current feature parity for the main IDE systems. Update this whenever a feature changes status.

## Editor and shell

| Feature | Status | Notes |
| --- | --- | --- |
| File explorer | Done | Backend `ReadDir`, file watcher integration. |
| File tabs | Done | Draggable tabs, context menu, dirty indicators. |
| Monaco editor host | Done | Per-file models and active-tab feature lifecycle. |
| Syntax highlighting | Done | Monaco language detection/registry. |
| Settings page | Done | Full-window schema-driven page, search, workbench + terminal controls, confirmed reset. |
| Persistent settings | Done | Go-owned `settings.json` (`GetSettings`/`SaveSettings`, atomic write), localStorage kept as an offline mirror; deep-merged defaults. |
| Workspace restore | Partial | Restores root, project type, tabs, active path and per-file cursor/selection/scroll (`editorState` in `workspaces.json`, validated on both sides); not split-editor or terminal layout history. |
| Projects | Done | A folder with a type (go / java / kotlin / android / folder). Picker window when no project is open, a Projects sidebar tab (new, open, switch, exit, change type), and the activity bar shows the panels the project's type needs (Go; Java & Kotlin for Java/Kotlin; Java & Kotlin + Android for an Android app). |
| Slow-load placeholders | Done | Faint static rows (no spinner, no text) while a file read, a workspace restore, a folder listing or the workspace root is in flight; the content fades in over 140ms. |
| Theme persistence | Done | `mervcode:theme`. |
| Colour system | Done | "Midnight Chocolate": warm near-black browns, off-white type, and Ice Blue (`#C0D6DF`) as the only chromatic accent - spent on the unsaved dot, the activity bar's open-view rule, the brand mark and keyboard focus. Hover, active and selection are grey. Semantic tokens in `lib/tokens.ts` (Chakra-style `defineTokens`), mirrored in `index.css` and pinned by `tokens.test.ts`; Monaco, xterm and the native window background derive from the same palette. |
| Command palette | Done | IDE commands and shortcuts. |
| Side panels | Done | Explorer, Search, Source Control, Android, Java & Kotlin, Go, C/C++, Rust (each inside a keyed `ErrorBoundary`). The activity-bar rail is colour-only - no pill, no radius; a 2px Ice Blue rule marks the open view. It shows Explorer, Search, Source Control, Projects and the single panel that belongs to the open project's type. |
| Explorer | Done | Lazy tree, CRUD, drag-move, root error/retry, refresh error banner, watcher debounce. Indent guides with a lit active chain, grey selection gutter on the active row, git decorations (colour + letter, folders inherit). Folders expand immediately and hold faint rows while their listing is read. |
| Git panel/status | Partial | Status/branch list, request guard, debounced watcher refresh; no staging/commit. |
| Search panel | Partial | Debounced literal workspace search, stale-response guard, grouped results, max 300. |
| Android panel | Done | Tool config/redetect, devices, scrcpy, apps, files, build/install/launch. |
| Java & Kotlin panel | Done | JDK selection, Kotlin components/LSP override, Gradle actions/install, KPM. |
| Go panel | Done | Installation detection/install/select, tool installs, project actions, cross-compile. |
| C/C++ panel | Done | Toolchain detect/select, standards/compile-commands config, save-triggered clang-tidy, single-file build/run, managed Windows toolchain install/remove, tool status. |
| Rust panel | Done | Rust/rustup detection and probing, component installs via functional rustup, Cargo settings, project inspection, build/run/check/test/clippy/format/clean, dependencies, templates, cancellation, output/diagnostics. |
| Image/PDF/media viewers | Partial | Category-specific viewers exist. |

## LSP protocol features

| Feature | Status | Notes |
| --- | --- | --- |
| Hover | Done | Capability-gated, cancellable, active-document routed. |
| Completion | Done | Capability-gated, cancellable, trigger-character support. |
| Definition | Done | Monaco definition provider. |
| References | Done | Monaco references provider. |
| Diagnostics | Done | `publishDiagnostics` -> Monaco markers. |
| Incremental document sync | Done | Falls back to full sync when required. |
| Capability negotiation | Done | Parsed in `capabilities.ts`. |
| Request cancellation | Done | `$/cancelRequest`, stale cancellation responses handled. |
| Request scheduling | Done | Priority queue with concurrency cap. |
| Crash recovery | Done | Backoff reconnect, disabled after repeated failures. |
| Multi-root resolution | Done | Per-file nearest project marker. |
| Active-tab lifecycle | Done | Hidden tabs do not spawn duplicate LSP/lint sessions. |
| Completion resolve | Done | `completionItem/resolve` for lazy details/docs. |
| Signature help | Done | Monaco signature provider, active-document routed. |
| Rename | Done | `textDocument/rename` + `prepareRename`, workspace edits applied. |
| Code actions | Done | `codeAction/resolve` and server commands via `mervcode.lsp.executeCommand`. |
| Semantic tokens | Done | Legend/delta decode in `semanticTokens.ts`, theme mapped. |
| Inlay hints provider | Done | Monaco inlay hints provider, capability-gated. |
| Folding range provider | Done | LSP folding registered alongside Monaco's built-in folding. |
| Document symbols | Done | Outline/breadcrumbs via hierarchical document symbols. |
| Workspace symbols | Todo | Needs index/provider. |
| Declaration / type definition / implementation | Done | Registered in `providers.ts`. |
| Document highlights | Done | Registered in `providers.ts`. |
| Range formatting | Done | LSP range formatting; full-document formatting is formatter-owned. |
| Dynamic capability registration | Todo | Currently acknowledged generically only. |
| Progress UI | Todo | No UI for `$/progress` yet. |

## Language support

| Language | LSP | Formatter | Linter | Status |
| --- | --- | --- | --- | --- |
| Go | `gopls` | `gofmt` / `goimports` | `golangci-lint` / `staticcheck` | Supported |
| TypeScript | `typescript-language-server` | Prettier | ESLint | Supported |
| TSX | `typescript-language-server` | Prettier | ESLint | Supported |
| JavaScript | `typescript-language-server` | Prettier | ESLint | Supported |
| JSX | `typescript-language-server` | Prettier | ESLint | Supported |
| Java | bundled JDTLS | google-java-format | Checkstyle | Supported (JVM-01..10) |
| Kotlin | bundled Kotlin LSP | ktfmt | ktlint | Supported (JVM-01..10) |
| C | `clangd` | `clang-format` | `clang-tidy` (on save) | Supported (shared `cpp` toolchain; `.h` C++ header fallback) |
| C++ | `clangd` | `clang-format` | `clang-tidy` (on save) | Supported (shared `cpp` toolchain) |
| Rust | `rust-analyzer` | `rustfmt` | `cargo clippy` (on save) | Supported (requires installed Rust components) |

### Go

| Feature | Status | Notes |
| --- | --- | --- |
| Installation detection | Done | Path, version, GOROOT/GOPATH/GOBIN, GOOS/GOARCH, CGO, module/workspace. |
| Managed Go install | Done | Official `go.dev/dl` archives, SHA-256 verification, managed directory, multi-version select. |
| Compatible tool installs | Done | Resolves the newest `gopls`/tool release supported by the selected Go toolchain. |
| `gopls` LSP | Done | Uses the selected installation's GOROOT; Monaco capabilities attach through the existing bridge. |
| Formatter | Done | `gofmt` over stdin, `goimports` when configured. |
| Optional linters | Done | `golangci-lint`/`staticcheck`; missing optional tools never block editing. |
| Project actions | Done | Init, tidy, download, test, build, run, cross-compile, streamed output, cancel. |
| Compiler diagnostics | Done | Build/test output normalized into `LintDiagnostic` markers. |
| Delve debugging (DAP) | Todo | `dlv` is detected/installable; debug UI and DAP client are not implemented. |

### Rust

| Feature | Status | Notes |
| --- | --- | --- |
| Toolchain detection | Done | `rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`, Clippy probed by executing binaries; rustup shims without components reported nonfunctional. |
| Configuration | Done | `MervCode/rust.json`: path overrides, profile, target, toolchain, offline/locked, features/all-features. |
| Component installs | Done | `rustup component add rust-analyzer/rustfmt/clippy` only through a functional rustup; manual hints otherwise. |
| `rust-analyzer` LSP | Done | Through shared LSP bridge/cache; profile returns initializationOptions (`checkOnSave`, `check.command`, Cargo target/features/extraEnv/extraArgs). |
| Formatter | Done | `rustfmt --edition <manifest edition> --emit stdout` over stdin. |
| Linter | Done | `cargo clippy --message-format=json --all-targets`; diagnostics filtered to open file, refreshed on save. |
| Cargo workflows | Done | Project inspection; build, run, check, test, Clippy, format, clean; package/profile/target selection; dependencies add/remove. |
| Templates | Done | Hello World binary, CLI app, library, Cargo workspace, multi-module project. |
| Terminal profile | Done | `rust:selected` injects selected Cargo/Rust env into the normal shell. |
| Cancellation | Done | Per-run context + process-tree kill on Unix; `taskkill /T /F` on Windows; cancel/cleanup tested. |
| CodeLLDB / LLDB / DAP debugging | Todo | No DAP debugger UI or CodeLLDB integration; external `rust-gdb`/`rust-lldb` may be run from the terminal. See `LANGUAGES/RUST.md`. |

Kotlin components (compiler, launcher, stdlib, language server, Java runtime)
are detected independently; automated per-component installation is still
limited to guidance where MervCode has no safe download source.


JVM project support (Gradle, JDK selection, KPM bridge) is documented in
[`LANGUAGES/`](LANGUAGES/) and [`KPM/`](KPM/).

## Terminal

| Feature | Status | Notes |
| --- | --- | --- |
| Integrated terminal panel | Done | xterm frontend + go-pty backend (ConPTY on Windows, creack/pty on Unix). |
| Multiple terminal tabs | Done | Each tab has a backend session id. |
| Shell selection | Done | Default shell setting for new tabs. |
| Resize handling | Done | xterm fit addon + backend resize. |
| Structured exit events | Done | `terminal:exit:<id>` includes exit code. |
| Post-exit input handling | Done | Ignored/no-op to avoid race crashes. |
| Terminal settings | Done | Shell, font, line/letter spacing, contrast, cursor, smooth scroll, scrollback, panel height. |
| Persistent terminal sessions | Todo | Sessions do not survive app restart. |
| Non-Windows PTY | Done | go-pty provides Unix PTY support. |

## Settings

| Feature | Status | Notes |
| --- | --- | --- |
| Schema-driven settings UI | Done | `settingsSchema.ts`. |
| Search settings | Done | Searches labels/descriptions/keywords. |
| Reset defaults | Done | Settings page button with confirmation; restores defaults and dark theme. |
| Deep merge defaults | Done | New nested settings appear for old users. |
| Monaco option mapping | Done | `toMonacoOptions.ts`, `toModelOptions`. |
| Auto-save modes | Done | Off, afterDelay, focus change, window change. |
| Isolated terminal settings | Done | Terminal settings do not alter Monaco. |
| Per-language settings | Todo | No language-specific settings layer yet. |
| Settings export/import | Done | Export/Import in the Settings panel footer (`ExportSettings`/`ImportSettings`). |
| Workspace settings layer | Done | `<root>/.mervcode/settings.json` merged over the user layer (objects merge, scalars replace; `defaultShell`/`terminal.*` are user-only). |
| Per-language settings | Todo | No language-specific settings layer yet. |

## Developer tooling

| Feature | Status | Notes |
| --- | --- | --- |
| LSP Inspector | Done | Servers, docs, capabilities, requests, notifications, diagnostics, perf, logs. |
| Backend call tracing | Done | `frontend/src/lib/backendLog.ts`. |
| Protocol traffic logs | Done | Request/response/notification JSON summarized. |
| Tool availability prompts | Done | `CheckLanguageTools`, `ToolchainPrompt`; re-checks tools after install. |
| Automatic tool install | Partial | Offered only when `autoInstallable` is true (viable installer per missing required tool); verified after install; manual hints otherwise. |
| Mock LSP tests | Done | Vitest + Testing Library (`pnpm run test`); the LSP lifecycle tests drive a fake WebSocket and mocked Wails bindings. |
| CI | Done | `.github/workflows/ci.yml`: frontend (typecheck/test/build), Go (`vet`/`test`), 3-OS `wails build` matrix with artifacts. |
| E2E desktop tests | Todo | Not implemented. |
| Rust backend/workflow tests | Done | `rust_toolchain_test.go`: fake installs/validation/parsers/templates plus real host Cargo workflow and cancellation (`go test ./...`). rust-analyzer live LSP untested on host lacking the component. |

## Priority roadmap

1. Workspace symbols provider and progress UI for long JVM imports.
2. Outline/breadcrumbs wiring on top of document symbols.
3. Per-language settings.
4. Terminal session persistence.
5. Frontend test runner (Vitest) for LSP/lint/format behaviour.
