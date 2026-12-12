# LSP Testing

Tests live in the Go test suite (`package main`), using only the standard
library plus the already-required dependencies (gorilla/websocket is
available via the Wails dependency graph; no new dependencies were added).

## Current test files

| File | Covers |
| --- | --- |
| `lsp_bridge_test.go` | LSP stdio frame parsing (`readLSPFrame`), frame edge cases, `randomToken`, log payload summarization, `CreateLSPSession` validation (unknown language, missing root, token URL minting), invalid-token rejection on the WebSocket upgrade, and duplicate-server suppression (`stopDuplicateLSPServersLocked`). |
| `workspace_test.go` | Project-root resolution (pre-existing). |
| `kpm_lsp_test.go` | KPM (currently broken/stale, pre-existing). |

## Commands

```sh
go test ./...
go test -run 'TestReadLSPFrame|TestRandomToken|TestSummarize|TestCreateLSPSession|TestHandleLSPWebSocket|TestStopDuplicate' -v .
```

`go test .` (the root package) also requires `frontend/dist` to exist because
of the `//go:embed all:frontend/dist/*` directive in `main.go`.

## What is covered today

### A. Frame/protocol tests (lsp_bridge_test.go)

- Valid LSP `Content-Length` frame is parsed.
- Missing `Content-Length` header is rejected.
- Non-numeric `Content-Length` is rejected.
- Truncated message body is rejected.
- `Content-Length` above the 32 MiB cap is rejected.
- `randomToken` returns unique 32-hex-char tokens.
- `summarizeJSONRPCPayload` truncates long document text (300-char preview
  plus `...`).
- `CreateLSPSession` rejects unregistered languages (e.g. `java`) and
  missing root directories.
- `CreateLSPSession("go", root)` mints a `ws://.../lsp?token=<32 hex>` URL.
- The WebSocket upgrade rejects an invalid token with HTTP 401.
- `stopDuplicateLSPServersLocked` force-cancels a previous running server
  with the same `(lang, root)`.

### B. Not yet covered (remaining work)

The full protocol and lifecycle matrix (initialize/initialized handshake,
didOpen/didChange/didClose, publishDiagnostics, completion, hover, definition,
references, rename, cancellation, shutdown/exit, real server integration on
fixtures, crash recovery, and server availability/timeout failures) needs a
mock LSP server harness. Those tests are planned; see
[`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md).

## Test infrastructure rules

- Unit tests must not require installed language servers.
- Tests must not depend on network access.
- Child processes (if added later) must be cleaned up even on failure.
- No new dependencies without documenting why they are necessary.
- There is no frontend test runner (no Vitest/Jest/Playwright); frontend
  validation is typecheck/lint only.

## Pre-existing unrelated failures

`go test ./...` currently reports failures outside the LSP bridge:

- `TestResolveProjectRoot*` (3 tests): fail with `no toolchain configured for
  kotlin` because the kotlin toolchain entry is commented out in `toolchain.go`.
- `TestEnsureKPMJVMProjectModelGeneratesBridgeFiles`: stale test; the KPM/JVM
  model implementation it exercises is commented out.

These are not caused by (and were not fixed by) the LSP audit. The LSP-specific
selection above passes in full.

## Real-server integration prerequisites

`gopls` and `typescript-language-server` are **not installed** on the audit
machine, so no real-server integration test was executed. No integration result
is claimed. When installed, the bridge can be exercised end to end via
`CreateLSPSession` + the loopback WebSocket.
