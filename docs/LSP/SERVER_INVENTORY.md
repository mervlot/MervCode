# LSP Server Inventory

Verified against the source tree: `toolchain.go` (registry entries and argv),
`lsp_bridge.go` (process spawn), `typescript_lsp.go` (tsserver fallback),
`frontend/src/editor/lsp/*` (frontend client capabilities).

## Inventory table

| Language (Monaco) | Server | Launch command | Transport | Status | Lifecycle owner | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `go` | gopls | `gopls -mode=stdio` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** | `lsp_bridge.go` (`handleLSPWebSocket`) | `toolchain.go` (go entry), `lsp_bridge.go` |
| `typescript`, `typescriptreact`, `javascript`, `javascriptreact` | typescript-language-server | `typescript-language-server --stdio` | stdio (bridge → server); WebSocket (frontend ↔ bridge) | **IMPLEMENTED** (active toolchain `typescript`; shared by the four Monaco language IDs) | `lsp_bridge.go` (`handleLSPWebSocket`) | `toolchain.go` (typescript entry), `typescript_lsp.go` (tsserver path via initializationOptions) |
| `java` | JDTLS | `java <jvm args> --jar <equinox launcher> -configuration <dir> -data <workspace>` (exact argv in `pending/jdtls.go`) | stdio | **PLANNED** (toolchain entry commented out) | none (draft in `pending/jdtls.go`) | `pending/jdtls.go` |
| `kotlin` | JetBrains Kotlin LSP (intellij-server) | `<runtime>/kotlin-lsp/bin/intellij-server.exe --stdio --system-path <dir>` (draft in `pending/kotlin.go`) | stdio | **PLANNED** (toolchain entry commented out) | none (draft in `pending/kotlin.go`) |
| KPM JVM projects | KPM-generated project model (`settings.gradle.kts`, `build.gradle.kts`, `.project`, `.classpath`) | n/a (model files, not a server) | n/a | **ABSENT** (generation code commented out in `pending/kpm_lsp.go`) | none | `pending/kpm_lsp.go` |

Notes:

- The Go toolchain (`gopls`), golangci-lint, gofmt are Go toolchain integrations
  (LSP/formatter/linter); they are not language servers.
- Formatters/linters that are wired for active toolchains: `gofmt` (go),
  `prettier` (typescript), `eslint` (typescript), `golangci-lint` (go).
  Java tooling (`google-java-format`, `checkstyle`, `ktfmt`, `ktlint`) has live
  adapter code but is unreachable because the Java/Kotlin toolchain entries are
  commented out.

## Launch command resolution

In `handleLSPWebSocket`, the command is resolved in this order:

1. If `LSPConfig.Resolve != nil`, call it with the session root.
2. Otherwise `findToolBinary(tc.LSP.Command)` + `tc.LSP.Args`.

Resulting argv for active toolchains:

- go: `["gopls", "-mode=stdio"]`
- typescript: `["typescript-language-server", "--stdio"]`

The server process is started with `exec.CommandContext` with `cmd.Dir = root`
(the resolved project root), inheriting the app environment plus any
`LSPConfig.Env` entries. Stderr is drained into `lsp:serverLog` events.

## TypeScript tsserver fallback

`typescript-language-server` is only the LSP wrapper; it still needs a real
TypeScript install (`typescript/lib/tsserver.js`) for language intelligence.
`typescript_lsp.go` supplies a fallback path via `initializationOptions`
(`tsserver.path`) when the workspace has none. Workspace-local TypeScript still
wins.

## Disabled JVM toolchains

The `"java"` and `"kotlin"` entries in `toolchain.go` are commented out. The
frontend still registers java/kotlin Monaco language modules, but
`CreateLSPSession`/`CheckLanguageTools` report "no toolchain configured", so
those languages get syntax highlighting only.
