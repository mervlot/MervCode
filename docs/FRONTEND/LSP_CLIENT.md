# LSP Client

The frontend LSP client lives in `frontend/src/editor/lsp/`. It speaks JSON-RPC over
a WebSocket to `lsp_bridge.go`, which proxies to a stdio language server.

## Module layout

| File | Responsibility |
| --- | --- |
| `index.ts` | Public exports and `openLSPDocument`. |
| `connectionRegistry.ts` | One connection per `(lang, root)`, idle disposal, root resolution. |
| `connection.ts` | Lifecycle, requests, documents, diagnostics, crash recovery. |
| `transport.ts` | WebSocket transport + raw frame logging. |
| `documentSync.ts` | Monaco change events → LSP `didChange`. |
| `providers.ts` | Monaco hover/completion/definition/reference providers. |
| `capabilities.ts` | Normalizes server capabilities. |
| `requestScheduler.ts` | Priority queue + concurrency cap. |
| `diagnostics.ts` | LSP diagnostic → Monaco marker. |
| `logger.ts` | In-memory ring buffer for the Inspector. |
| `protocol.ts` | Wire types. |
| `uri.ts` | Path ↔ `file://` URI helpers. |

## Connection lifecycle

```mermaid
stateDiagram-v2
    [*] --> connecting
    connecting --> ready: initialize + capabilities
    connecting --> reconnecting: connect/initialize failure
    ready --> reconnecting: socket close/crash
    reconnecting --> connecting: backoff elapsed
    reconnecting --> disabled: 5 crashes
    ready --> closed: dispose
    connecting --> closed: dispose
    disabled --> connecting: manual reconnect
```

- **Key:** `${lang}::${root}`.
- **Idle disposal:** 120 s with no open documents
  (`IDLE_DISPOSE_MS = 120_000`).
- **Restart policy:** up to 5 attempts, exponential backoff
  `min(30s, 500ms * 2^attempt)`.
- **Document replay:** on reconnect, open documents are re-sent with version reset
  to 1.
- **Disabled state:** after 5 failures, requests resolve `null`; the Inspector offers
  a manual restart.

## Initialization

Sent by `connection.ts`:

- `processId: null`
- `rootUri` from the resolved project root
- `workspaceFolders` with the root
- `initializationOptions` and workspace `settings` from
  `GetLanguageProfile(lang, root)`; for Java, `settings` is sent as
  `{settings: {java: {...}}}` after `initialized`.
- capabilities for hover, completion (no snippets), definition, references,
  synchronization (`didSave`), publish diagnostics, workspace folders, and
  configuration.

If the server returns no capabilities, the connection throws and enters reconnect
handling instead of pretending to be ready.

Server-initiated `workspace/configuration` requests are answered with `{}` per item.
Other server requests are answered with `null`.

## Document synchronization

`documentSync.ts`:

- `didOpen` on attach.
- On content change:
  - If server sync kind is `Incremental`, send Monaco's exact change ranges
    converted from 1-based to 0-based.
  - Otherwise send the full document text.
- `didClose` on cleanup.

Monaco's change list is already ordered for sequential application, so no diffing is
implemented.

## Requests and scheduling

`requestCancellable(method, params, {priority, supersedeKey})`:

- Priority defaults from `priorityForMethod`:
  - `interactive` — hover/completion
  - `navigation` — definition/references
  - `bulk` — everything else
- `RequestScheduler` cap: 6 concurrent; priority order, FIFO within a priority.
- If a request is still queued, cancelling removes it.
- If already sent, cancellation sends `$/cancelRequest`.
- `supersedeKey` cancels the previous in-flight request for the same document, so
  stale hover/completion responses cannot overwrite newer ones.

### Timeouts

| Language | Timeout |
| --- | --- |
| `java`, `kotlin` | 60 s |
| everything else | 10 s |

Timeouts resolve `null` and log a `timed-out` status.

## Providers

`providers.ts` registers once per Monaco language ID:

| Provider | LSP method | Notes |
| --- | --- | --- |
| Hover | `textDocument/hover` | Markdown/plaintext content |
| Completion | `textDocument/completion` | Maps LSP kinds to Monaco kinds |
| Definition | `textDocument/definition` | Resolves `Location`/`Location[]` |
| References | `textDocument/references` | `includeDeclaration: true` |

Providers look up the owning connection dynamically (`getConnectionByKey`) rather
than closing over a specific connection, so reconnects and restarts work.

**Not implemented:** signature help, rename, code actions, document symbols,
workspace symbols, semantic tokens, inlay hints, folding ranges, formatting via LSP,
or progress notifications.

## Capability gating

`ServerCapabilities` normalizes awkward LSP unions into booleans:

- `hover`, `definition`, `references`, `completion`
- `completionResolve`
- `completionTriggerCharacters`
- `syncKind`

Providers should be gated on these so unsupported features do not silently fail.

## Diagnostics

- `textDocument/publishDiagnostics` notifications become Monaco markers via
  `diagnostics.ts`.
- Severity map: 1 error, 2 warning, 3 info, 4 hint.
- Markers are set on the model by the provider/sync layer.

## Logging and Inspector

`logger.ts` keeps a ring buffer of:

- requests with timing/status
- notifications
- stderr lines
- lifecycle events

`LspInspector.tsx` renders:

- connection snapshots (status, restart count, open docs, capabilities)
- request stats (latency, errors, cancels, timeouts)
- diagnostics
- server registry from `ListLSPServers`, refreshed on `lsp:serverStarted` /
  `lsp:serverStopped` (no separate crashed event; check `status` on the stopped
  payload)
- restart and kill actions (`KillLSPServer`)

Raw frames are also logged to the browser console with `[lsp ↑]` / `[lsp ↓]`.
Document text is summarized to 300 characters in logs.

## Root resolution

`connectionRegistry.resolveProjectRoot` calls Go `ResolveProjectRoot`; on failure it
falls back to the file's directory. This is what makes a single opened folder behave
like a multi-root workspace for languages with different project roots.

## Known issues

- Java/Kotlin connections cannot initialize because no backend toolchain exists.
- No LSP-based formatting; formatting goes through `FormatDocument` instead.
- No `workspace/didChangeConfiguration` push when settings change.
- No semantic token highlighting.
- Inspector data grows unbounded until the app reloads (ring buffer is bounded, but
  per-connection histories persist for the session).
- Server-initiated requests other than `workspace/configuration` are answered `null`,
  which may be wrong for future servers (e.g. `workspace/applyEdit`).
