# LSP Documentation

This set documents the LSP integration in MervCode: the servers that can be
started, how they are launched and proxied, the lifecycle and ownership
rules, the wire protocol, performance characteristics, the test suite, and
known limitations. Everything below was verified against the source tree
(`lsp_bridge.go`, `toolchain.go`, `typescript_lsp.go`, `frontend/src/editor/lsp/`),
not from the legacy `docs/LSP-Architecture.md`.

## Start here

1. [`SERVER_INVENTORY.md`](SERVER_INVENTORY.md) — every language server that can
   be started, its launch command, transport, status, and lifecycle owner.
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) — how the frontend LSP client, the Go
   bridge, and stdio language servers fit together.
3. [`LIFECYCLE.md`](LIFECYCLE.md) — connection, server-process, and shutdown
   lifecycle; ownership and reuse rules.
4. [`PROTOCOL.md`](PROTOCOL.md) — JSON-RPC framing in both directions.
5. [`TESTING.md`](TESTING.md) — what the automated tests cover and how to run
   them.
6. [`PERFORMANCE.md`](PERFORMANCE.md) — measured characteristics and targets.
7. [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md) — current gaps.

## Documents

| Document | Purpose |
| --- | --- |
| [`SERVER_INVENTORY.md`](SERVER_INVENTORY.md) | Language/server inventory with launch commands and status. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Frontend client + backend bridge + stdio servers. |
| [`LIFECYCLE.md`](LIFECYCLE.md) | Lifecycle, ownership, reuse, crash recovery, shutdown. |
| [`PROTOCOL.md`](PROTOCOL.md) | Wire framing rules (WebSocket JSON-RPC vs LSP `Content-Length`). |
| [`TESTING.md`](TESTING.md) | Test suite description and commands. |
| [`PERFORMANCE.md`](PERFORMANCE.md) | Performance characteristics and targets (no invented baselines). |
| [`EXTERNAL_REFERENCES.md`](EXTERNAL_REFERENCES.md) | Official documentation for each external server. |
| [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md) | Verified gaps and known limitations. |

## Ground rules

- Statuses use the documentation vocabulary: IMPLEMENTED / PARTIALLY IMPLEMENTED /
  PLANNED / BROKEN / UNVERIFIED.
- A language is only IMPLEMENTED when the toolchain is registered in
  `toolchain.go`, the frontend module can reach a working server, and the
  feature is reachable from the running app.
