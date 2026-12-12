# LSP Known Limitations

All items below are verified against the source.

## Backend

- The bridge is a dumb proxy: it does not inspect or route LSP messages.
  Methods, capabilities, and document sync are passed through.
- A server process is started only when a frontend WebSocket connects for
  `(lang, root)`. `CreateLSPSession` mints a one-shot token; the token is
  consumed on the first WebSocket upgrade.
- Server processes are killed (context cancel), not gracefully shut down
  (`shutdown`/`exit` handshake is not sent by the backend).
- Duplicate suppression kills the previous server for the same
  `(lang, root)` (kill, not graceful).
- Invalid JSON from the client terminates the bridge's forwarding loop for
  that connection.
- Stderr is drained into `lsp:serverLog` events only; it is not parsed.

## Frontend

- Supported feature requests: completion, hover, definition, references,
  codeAction, workspace/symbol.
- Not implemented: rename, semantic tokens, inlay hints, moniker requests,
  type definition, implementation requests, workspace/executeCommand (as
  exposed by the client), and `window/workDoneProgress` etc.
- Cancellation is client-side only (`$/cancelRequest` sent on supersede);
  no LSP `window/logMessage`/`workspace/logMessage` forwarding.
- The connection is idle-disposed after 120 s if no documents are open.

## Toolchains

- Java and Kotlin toolchain entries are commented out; JDTLS, Kotlin LSP,
  ktfmt, ktlint, and the KPM JVM project model are not reachable.
- The java/kotlin adapter files (checkstyle.go, google_java_format.go) are
  live code but unreachable.
- `kpm_lsp_test.go` is internally inconsistent (asserts generated files
  that the commented-out implementation never creates).

## Frontend duplication risks (latent)

- If `openLSPDocument` is called twice for the same model URI without the
  first cleanup running, `wireDocumentSync` can add a second
  `model.onDidChangeContent` subscription; `connection.openDocument` dedupes
  the `didOpen`, but edits could produce duplicate `didChange` notifications.
- Editor tab activation/deactivation re-attaches document sync for the
  active tab (cleanup on deactivate), causing document lifecycle churn but
  not duplicate server processes.

## Environment

- Linux Wails builds that link WebKitGTK 4.1 require the `-tags webkit2_41`
  tag (see `docs/DEVELOPMENT/BUILD_AND_RUN.md`).
