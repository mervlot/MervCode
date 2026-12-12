# LSP Lifecycle

## Entry point

`frontend/src/editor/lsp/index.ts` exports `openLSPDocument(editor, model,
rootPath?)`. For each editor tab/model it:

1. Resolves the project root for the model's language
   (`resolveProjectRoot` → Wails `ResolveProjectRoot`).
2. Gets or creates an `LSPConnection` via `getConnection(lang, root)`.
3. Associates the document URI with that connection
   (`setDocumentConnection`).
4. Registers Monaco providers (idempotent per Monaco language ID) and wires
   document sync (`didOpen`/`didChange`/`didClose`).
5. Returns a cleanup function that stops the sync, clears the URI mapping,
   closes the document, and releases the connection when idle.

## Connection ownership

- One `LSPConnection` per `(lang, root)` key, cached in
  `frontend/src/editor/lsp/connectionRegistry.ts`.
- The TypeScript family (typescript, typescriptreact, javascript,
  javascriptreact) maps to the single toolchain `typescript`, so all four
  Monaco language IDs share one connection per project root.
- Connections idle for 120 s with no open documents are disposed
  (`releaseConnectionWhenIdle`, `IDLE_DISPOSE_MS = 120_000`).

## Server process lifecycle (backend)

A server process is created when a frontend WebSocket connects to the bridge:

1. Frontend calls `CreateLSPSession(lang, root)`; the backend validates the
   toolchain, resolves the root, mints a one-shot token, and returns a
   `ws://.../lsp?token=...` URL.
2. The WebSocket upgrade consumes the token (one-shot).
3. The bridge resolves the server command from the toolchain registry
   (`findToolBinary` + args, or a `Resolve` func) and spawns the process with
   `exec.CommandContext`; `cmd.Dir` is the session root.
4. `lsp:serverStarted` is emitted with the `LSPServerInfo` payload.
5. The process runs until: the transport (WebSocket) closes, the server exits,
   `KillLSPServer` is called, or the bridge shuts down.

### Duplicate suppression

`stopDuplicateLSPServersLocked` runs when a new server for
`(lang, root)` starts: any *other* running server with the same
`(lang, root)` is force-cancelled (kill, not graceful shutdown). This
guarantees at most one running server per `(lang, root)` scope.

## Shutdown paths

| Trigger | Effect |
| --- | --- |
| WebSocket transport close | `cancel()` + stdin close; server killed via context. |
| Server process exit | `cmd.Wait` goroutine observes exit; status becomes `stopped` (intentional) or `crashed`. |
| `KillLSPServer(id)` | Force kill via context cancel. |
| Duplicate `(lang, root)` session | Previous server for that pair is cancelled. |
| App shutdown (`StopLSPBridge`) | Cancels all running servers, clears sessions, closes the listener. Wired from `main.go` `OnShutdown`. |
| Frontend pagehide | `disposeAllConnections()` + `StopLSPBridge()`. |

Events emitted by the backend (Wails events):

- `lsp:serverStarted` / `lsp:serverStopped` with `LSPServerInfo`.
- `lsp:serverLog` with `{id, lang, line, time}` per stderr line.

## Crash recovery (frontend)

`LSPConnection` implements crash detection: if the transport closes
unexpectedly, it schedules a reconnect with a bounded backoff
(MAX_RESTARTS = 5) and replays open documents on the new connection.
Repeated crashes disable the connection for the language/root scope.

## Rules (do not regress)

- One server process per `(lang, root)`; reuse the existing connection when
  the key is unchanged.
- Hidden editor tabs suspend LSP attach (cleanup on deactivate), but the
  shared connection is reused when the tab becomes active again.
- Provider registration is idempotent per Monaco language ID.

## Duplicate startup analysis

Duplicate server starts are prevented at several layers:

1. **Frontend connection cache** (`connectionRegistry.ts`): one
   `LSPConnection` per `(lang, root)`. Repeated opens of files in the same
   project reuse the same connection; no second WebSocket session is created.
2. **TypeScript family**: the four Monaco language IDs map to the single
   toolchain `typescript`, so they share one connection per root.
3. **Provider registration** (`providers.ts`): guarded by a
   `registeredLanguages` set; Monaco providers are registered once per
   language ID.
4. **Document open** (`connection.openDocument`): `didOpen` is deduplicated
   per URI.
5. **Backend duplicate suppression**: `stopDuplicateLSPServersLocked`
   cancels any running server with the same `(lang, root)` before a new
   one starts (kill, not graceful).

Remaining (latent) risks, not duplicate servers:

- Editor tab activation/deactivation re-attaches document sync for the
  active tab (cleanup on deactivate); this causes document lifecycle churn
  but not duplicate processes.
- If `openLSPDocument` is called twice for the same model URI without the
  first cleanup running, `wireDocumentSync` can add a second
  `model.onDidChangeContent` subscription; `didOpen` is still deduplicated,
  but edits could produce duplicate `didChange` notifications.
- The LSP Inspector refreshes on a 1 s interval plus `lsp:serverStarted` /
  `lsp:serverStopped` events plus an initial call; redundant refreshes are
  benign.
