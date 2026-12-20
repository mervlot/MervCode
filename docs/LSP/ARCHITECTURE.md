# LSP Architecture

## Overview

MervCode's LSP stack has one backend path: a Go bridge (`lsp_bridge.go`) that
exposes a loopback WebSocket endpoint and spawns language servers over stdio.
The frontend owns the LSP client (`frontend/src/editor/lsp/`); it never talks
to language servers directly.

```mermaid
flowchart TD
    subgraph Frontend["Frontend (React/TypeScript)"]
        E["Editor.tsx / monaco language modules"] --> O["openLSPDocument (editor/lsp/index.ts)"]
        O --> C["LSPConnection (connectionRegistry.ts)<br/>one per (lang, root)"]
        C --> T["WebSocketTransport (transport.ts)"]
    end
    subgraph Backend["Go backend (Wails bindings)"]
        B["CreateLSPSession / ListLSPServers / KillLSPServer"]
        H["handleLSPWebSocket (lsp_bridge.go)"]
    end
    subgraph OS["OS processes"]
        S1["gopls -mode=stdio"]
        S2["typescript-language-server --stdio"]
        S3["jdtls / kotlin-lsp / rust-analyzer / clangd ..."]
    end
    T <-->|"ws://127.0.0.1:<port>/lsp?token=..."| H
    H <-->|"Content-Length framing"| S1
    H <-->|"Content-Length framing"| S2
    H <-->|"Content-Length framing"| S3
```

## Layers

### 1. Frontend LSP client (`frontend/src/editor/lsp/`)

Files and roles:

| File | Role |
| --- | --- |
| `protocol.ts` | JSON-RPC/LSP wire types (`JSONRPCMessage`, positions, ranges, content changes, raw server capabilities, diagnostics). |
| `uri.ts` | `file://` URI helpers. |
| `transport.ts` | `WebSocketTransport`: opens the loopback WebSocket via `CreateLSPSession(lang, root)`, frames JSON-RPC both ways, logs traffic. |
| `connection.ts` | `LSPConnection`: initialize handshake, document sync (`didOpen`/`didChange`/`didClose`), request plumbing with cancellation, timeouts, crash backoff, diagnostics subscription. |
| `connectionRegistry.ts` | Module-level cache: one `LSPConnection` per `(lang, root)` key; idle connections (120 s, no open documents) are disposed. |
| `documentSync.ts` | Wires Monaco model changes to `didChange` (incremental when the server advertises `Incremental` sync; whole-document otherwise). |
| `providers.ts` | Monaco providers (hover, completion, definition, references) for registered language IDs; global per Monaco language ID, routed through the owning document's connection. |
| `capabilities.ts` | Normalizes raw server capabilities. |
| `requestScheduler.ts` | Bounded concurrency (max 6) with priority ordering; handles `codeAction`/`workspace/symbol` priority. |
| `logger.ts` | Ring-buffer log of requests, notifications, server stderr, lifecycle events; powers the LSP Inspector. |
| `index.ts` | Public entry: `openLSPDocument(editor, model, rootPath?)`. |

### 2. Go bridge (`lsp_bridge.go`)

- `startLSPBridge` lazily listens on `127.0.0.1:0`; path `/lsp?token=...`.
- `CreateLSPSession(lang, root)` validates the toolchain, resolves the root,
  mints a one-shot random token, and returns `ws://<addr>/lsp?token=<token>`.
- The WebSocket upgrade consumes the token (one-shot: deleted on first use).
- The language server command is resolved from the toolchain registry
  (`findToolBinary` + args, or a `Resolve` func).
- The server process is spawned with `exec.CommandContext`; `cmd.Dir` is the
  session root; stdin/stdout/stderr are piped.
- The bridge is a dumb proxy: WebSocket text frames (JSON-RPC) are re-framed as
  LSP `Content-Length` messages onto the server stdin; server stdout frames are
  stripped and sent back as WebSocket text frames.
- The backend does not interpret LSP messages: document sync, requests, and
  `publishDiagnostics` are passed through untouched.

### 3. Toolchain registry (`toolchain.go`)

`GetToolchain`/`canonicalToolchainLang` map Monaco language IDs to toolchain
IDs (TypeScript family → `typescript`). Each `LanguageToolchain` may declare
`LSP`, `Formatter`, `Linter`, markers, runtime, installers, and manual hints.
Go, TypeScript, Java, Kotlin, C/C++, and Rust entries are active. Java/Kotlin
rely on bundled runtime assets and the JVM manager; Rust/C/C++ rely on host
toolchains (rust-analyzer/clangd resolved at runtime).

## Data flow for one document open

1. Monaco language module calls `openLSPDocument(editor, model, rootPath)`.
2. Project root is resolved (`ResolveProjectRoot`).
3. A connection is obtained via `getConnection(lang, root)` (deduped).
4. A `didOpen` notification with the document URI and text is sent.
5. Feature requests (hover, completion, definition, references) are routed
   through the owning document's connection.
6. Server `publishDiagnostics` are surfaced as Monaco markers for the owning
   model.
