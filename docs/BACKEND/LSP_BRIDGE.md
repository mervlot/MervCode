# LSP Bridge

`lsp_bridge.go` is the only supported path between the UI's LSP client and language
server subprocesses. The older direct-binding LSP methods are commented out in
`func.go`; do not revive them without removing or reconciling the bridge.

## Responsibilities

1. Lazily start a loopback HTTP server.
2. Mint one-shot session tokens for `(language, project root)`.
3. Upgrade the matching request to a WebSocket.
4. Spawn the language server over stdio.
5. Proxy JSON-RPC frames in both directions.
6. Track server processes for the Dev Tools / LSP Inspector.
7. Stop duplicate servers for the same `(language, root)`.

## Data structures

```go
type lspSession struct {
    lang string
    root string
}

type lspBridge struct {
    mu       sync.Mutex
    listener net.Listener
    server   *http.Server
    sessions map[string]*lspSession    // token -> session
    running  map[string]*LSPServerInfo // token -> server info
    ctx      context.Context
}

type LSPServerInfo struct {
    ID        string
    Lang      string
    Root      string
    Command   string
    Pid       int
    StartedAt time.Time
    Status    string // running | stopped | crashed
    cancel    context.CancelFunc
}
```

`lspMaxMessageSize = 32 << 20` (32 MiB).

## Session creation

`CreateLSPSession(lang, root)`:

1. Starts the bridge if not running.
2. Generates a cryptographically random token (`randomToken`, 16 bytes → 32 hex
   characters).
3. Stores `sessions[token] = {lang, root}`.
4. Returns a WebSocket URL containing the token and the ephemeral listener port.

Tokens are intended to be single-use. The frontend stores the URL only long enough
to connect.

## WebSocket upgrade and server spawn

`handleLSPWebSocket`:

1. Validates/consumes the token.
2. Resolves the toolchain and command:
   - If `LSP.Resolve` is set, call it with context and project root.
   - Otherwise `findToolBinary(LSP.Command)` + configured args/env.
3. Upgrades the connection and sets the read limit.
4. Spawns the server process with stdin/stdout/stderr pipes.
5. Starts `wsToStdio` and `stdioToWS` proxies.
6. Drains stderr to the log stream (`drainLSPStderr`).
7. Emits `lsp:serverStarted`.
8. On process exit, sets `status` to `stopped` (intentional) or `crashed`
   (unexpected) and emits `lsp:serverStopped` with that status.

If resolution fails, the HTTP request fails with `424 Failed Dependency` and a
descriptive error. This is the normal outcome for Java/Kotlin today because their
toolchains are not registered.

## Framing

- WebSocket carries raw JSON-RPC payloads.
- stdio uses LSP `Content-Length` framing.
- `readLSPFrame` parses headers and reads the exact body length.
- `logJSONRPC` and `summarizeJSONRPCPayload` log direction, method, and truncated
  parameters/results so the Inspector and terminal remain readable.

## Duplicate-server control

`stopDuplicateLSPServersLocked(currentToken, lang, root)` stops any other running
session with the same language and root. This is important for JVM servers (once
enabled) whose workspace directories cannot be shared by multiple processes.

## Server registry and inspector

| Binding | Behavior |
| --- | --- |
| `ListLSPServers` | Returns current/recent server records. |
| `KillLSPServer(id)` | Cancels the process and marks it stopped. |
| `StopLSPBridge` | Shuts down the HTTP server and all sessions. |

The frontend Inspector also consumes LSP protocol traffic from its own in-memory
logger, not only the Go registry.

## Security properties

- Listener is bound to loopback only.
- A random token is required to upgrade.
- No origin check or additional authentication is performed.
- Any local process that learns the token URL during its brief lifetime could attach.
- The bridge executes whichever binary the toolchain resolves; tool resolution trusts
  `PATH`, which can be influenced by the launching environment.

## Failure modes

| Symptom | Likely cause |
| --- | --- |
| HTTP 424 on connect | Binary missing, or toolchain not registered (Java/Kotlin). |
| WebSocket connects but no features | Server did not advertise capabilities. |
| Immediate reconnect loop | Server exits during `initialize`; check stderr logs. |
| "duplicate server" churn | Multiple tabs/roots creating sessions; check registry. |
| Timeouts on hover | Slow JVM indexing; frontend uses 60 s for java/kotlin, 10 s otherwise. |

## Related

- Frontend client: [`../FRONTEND/LSP_CLIENT.md`](../FRONTEND/LSP_CLIENT.md)
- Legacy protocol notes: [`../LSP-Architecture.md`](../LSP-Architecture.md)
