# LSP Protocol

MervCode's bridge is a dumb proxy: it never interprets LSP messages. It only
changes the transport framing.

## Direction 1: frontend -> bridge (WebSocket)

- Connection: `ws://127.0.0.1:<port>/lsp?token=<token>` (loopback).
- Frames: WebSocket **text** frames. Each frame is a single JSON-RPC
  message (any JSON, validated with `json.Valid`).
- JSON-RPC message shape:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "textDocument/hover", "params": { } }
{ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": { } }
{ "jsonrpc": "2.0", "id": 1, "result": { } }
{ "jsonrpc": "2.0", "id": 1, "error": { "code": -32601, "message": "..." } }
```

- Notifications have no `id`; responses/echoes have `id` and `result`/`error`.
- Max frame size: 32 MiB (`lspMaxMessageSize`), enforced by the WebSocket read
  limit.

## Direction 2: bridge -> server (stdio, LSP framing)

- Frames on the server process stdin/stdout use the LSP `Content-Length`
  framing: a header block of `Content-Length: <n>` lines terminated by a
  blank line, followed by exactly `<n>` bytes of JSON.
- `wsToStdio` writes: `Content-Length: <len>\r\n\r\n` + payload.
- `stdioToWS` reads frames via `readLSPFrame` (parses headers, enforces the
  32 MiB cap) and sends the payload as a WebSocket **text** frame.
- Invalid JSON from the client is dropped with
  `"invalid JSON-RPC message from client"` and the bridge returns an error
  (connection ends).
- Invalid JSON from the server is likewise an error.

## Message flow summary

| Message | Direction | Handling in bridge |
| --- | --- | --- |
| JSON-RPC request/notification from frontend | WebSocket text frame | Re-framed as LSP stdio frame to server stdin; logged (`[LSP traffic]`). |
| LSP message from server stdout | stdio frame | Payload sent as WebSocket text frame; logged. |
| `textDocument/didOpen`, `didChange`, `didClose` | frontend → server | Passed through. |
| `textDocument/publishDiagnostics` | server → frontend | Passed through. |
| hover / completion / definition / references / codeAction / workspace/symbol requests | both | Passed through; no method routing in the backend. |
| `shutdown` / `exit` requests | both | Passed through; the backend does not send them itself. |

## Logging

Every crossing frame is logged via `logJSONRPC` with direction, id, method,
and a summarized payload. Document `text` fields are truncated to 300 chars;
payload/result summaries are truncated to 2000 bytes so logs stay bounded.

## Limits

- Max message size: 32 MiB (both WebSocket read limit and LSP frame length cap).
- Frame logging is summarized (see above), not full payloads.
