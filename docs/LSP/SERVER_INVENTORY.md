# LSP Server Inventory

Verified against the source tree: `toolchain.go` (registry entries and argv),
`lsp_bridge.go` (process spawn), `typescript_lsp.go` (tsserver fallback),
`frontend/src/editor/lsp/*` (frontend client capabilities).

## Inventory table

| Language (Monaco) | Server | Launch command | Transport | Status | Lifecycle owner | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `go` | gopls | `gopls -mode=stdio` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** | `lsp_bridge.go` (`handleLSPWebSocket`) | `toolchain.go` (go entry), `lsp_bridge.go` |
| `typescript`, `typescriptreact`, `javascript`, `javascriptreact` | typescript-language-server | `typescript-language-server --stdio` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** (active toolchain `typescript`; shared by the four Monaco language IDs) | `lsp_bridge.go` (`handleLSPWebSocket`) | `toolchain.go` (typescript entry), `typescript_lsp.go` (tsserver path via initializationOptions) |
| `java` | JDTLS | `<jdk>/bin/java <jvm args> -jar <equinox launcher> -configuration <config> -data <workspace>` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** | `lsp_bridge.go` (`handleLSPWebSocket`) | `jdtls.go`, `toolchain.go` |
| `kotlin` | JetBrains Kotlin LSP (intellij-server) | `<runtime>/kotlin/kotlin-lsp-<platform>/bin/intellij-server --stdio --system-path <dir>` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** | `lsp_bridge.go` (`handleLSPWebSocket`) | `kotlin.go`, `toolchain.go` |
| `rust` | rust-analyzer | `rust-analyzer` with selected Rust/Cargo env (resolved by `ResolveRustLSP`) | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** (requires functional rust-analyzer component; host rustup shim alone is rejected) | `lsp_bridge.go` (`handleLSPWebSocket`) | `rust_language.go`, `rust_toolchain.go`, `toolchain.go` |
| KPM JVM projects | KPM-generated Gradle/Eclipse project model (`settings.gradle.kts`, `build.gradle.kts`, `.project`, `.classpath`) | n/a (model files, not a server) | n/a | **IMPLEMENTED** | generated per root on demand | `kpm_lsp.go` |

Notes:

- The Go toolchain (`gopls`), golangci-lint, gofmt are Go toolchain integrations
  (LSP/formatter/linter); they are not language servers.
- Formatters/linters wired for active toolchains: `gofmt`/`goimports` and
  `golangci-lint`/`staticcheck` (go), `prettier` and `eslint` (typescript),
  `google-java-format` and `checkstyle` (java), `ktfmt` and `ktlint` (kotlin),
  `clang-format` and `clang-tidy` (cpp), and `rustfmt` and `cargo clippy` (rust).

## Launch command resolution

In `handleLSPWebSocket`, the command is resolved in this order:

1. If `LSPConfig.Resolve != nil`, call it with the session root.
2. Otherwise `findToolBinary(tc.LSP.Command)` + `tc.LSP.Args`.

Resulting argv for active toolchains:

- go: selected installation's `gopls -mode=stdio` with matching GOROOT env
- typescript: `typescript-language-server --stdio`
- java: JDK `java` launcher with JDTLS Equinox jar/config/data args
- kotlin: bundled `intellij-server --stdio --system-path <per-project cache>`
- rust: resolved `rust-analyzer` binary with selected Rust/Cargo env
  (`ResolveRustLSP`); fails with an actionable error when rust-analyzer is not
  functional (e.g. rustup shim without the component) or the toolchain is not
  functional. Project roots use `Cargo.toml`, `Cargo.lock`,
  `.cargo/config.toml`, and `rust-toolchain.toml`, so workspace members resolve
  to the workspace root and share one server per `(rust, root)` connection.

The server process is started with `exec.CommandContext` with `cmd.Dir = root`
(the resolved project root), inheriting the app environment plus any
`LSPConfig.Env` entries. Stderr is drained into `lsp:serverLog` events.

Rust initialization options are returned from `GetLanguageProfile("rust", root)`
(`checkOnSave`, `check.command` clippy-or-check, `cargo.target`,
`cargo.features`, `cargo.extraEnv`, `cargo.extraArgs`); restart the server from
the Inspector after changing Rust config. See
[`../LANGUAGES/RUST.md`](../LANGUAGES/RUST.md).

## TypeScript tsserver fallback

`typescript-language-server` is only the LSP wrapper; it still needs a real
TypeScript install (`typescript/lib/tsserver.js`) for language intelligence.
`typescript_lsp.go` supplies a fallback path via `initializationOptions`
(`tsserver.path`) when the workspace has none. Workspace-local TypeScript still
wins.

## JVM toolchains

The `"java"` and `"kotlin"` entries in `toolchain.go` are active. `CheckLanguageTools`
resolves Java through the JVM manager (`jdk.go`) and Kotlin through compiler/LSP
detection (`kotlin_env.go`). Missing JDK, Kotlin LSP, or bundled formatter/linter
assets are reported in `ToolStatus` and in the Java & Kotlin panel; they are not
silently treated as available.
