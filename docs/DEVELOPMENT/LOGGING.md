# Logging

MervCode writes all application logs to a single `logs/` directory at the
repository root (or a per-user fallback when that location is not writable).
The directory is git-ignored and never committed.

## Directory structure

Files are created lazily — only categories that actually emit a line get a
file, so no empty directories are generated.

```text
logs/
├── application.log   App startup/shutdown lifecycle
├── backend.log       Standard log.Printf output from the Go backend + Wails bindings
├── frontend.log      Uncaught errors / unhandled promise rejections from React
├── lsp.log           Language-server start, stop, crash, transport failures
├── terminal.log      PTY session start/stop/exit and spawn failures
└── crash.log         Panics (with stack traces) — created only on a crash
```

Rotated files are siblings: `backend.log.1`, `backend.log.2`, …

The directory is created `0700` and log files `0600` on Unix so logs (which
can include file paths and truncated editor content) are not world-readable.

## Log levels

`debug`, `info`, `warn`, `error` (default `info`).

- Structured lines look like:
  `2026-12-10T12:51:24.112+01:00 INFO  [terminal] session term-1 started (shell="/bin/bash" pid=374280)`
- Legacy `log.Printf` lines are captured in `backend.log` with the standard
  Go timestamp and no level tag. New code should use `logging.For(...)`.
- Some LSP/terminal paths emit both a structured component line and the
  pre-existing `log.Printf` line, so an event can appear in `lsp.log` and
  `backend.log`. This keeps console output unchanged during the migration; new
  code should log only through `logging.For(...)`.

## Configuration

Environment variables, read once at startup:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MERVCODE_LOG_DIR` | `<cwd>/logs` | Explicit log directory. |
| `MERVCODE_LOG_LEVEL` | `info` | Minimum level (`debug`, `info`, `warn`, `error`). |
| `MERVCODE_LOG_MAX_MB` | `5` | Max size of one file before rotation (MiB). |
| `MERVCODE_LOG_BACKUPS` | `3` | Rotated backups kept per file (`0` = truncate instead of keeping). |
| `MERVCODE_LOG_CONSOLE` | `1` | Mirror warn/error lines (and all stdlib log lines) to stderr. |
| `MERVCODE_LOG_PROTOCOL` | `0` | Verbose LSP JSON-RPC message tracing — opt-in only. |

Examples:

```sh
MERVCODE_LOG_LEVEL=debug MERVCODE_LOG_PROTOCOL=1 ./dev.sh
MERVCODE_LOG_MAX_MB=20 MERVCODE_LOG_BACKUPS=5 ./merv-code
```

## Rotation and retention

- Each category is an append-only file that rotates when the next write would
  exceed `MERVCODE_LOG_MAX_MB`.
- On rotation `file.log` → `file.log.1`, older backups shift up, and only
  `MERVCODE_LOG_BACKUPS` files are retained (oldest deleted).
- Write failures (disk full, permissions) drop the line instead of blocking or
  crashing the app.
- Lines are capped at 8 KiB and secrets are redacted before writing.

## Secret protection

The logger scrubs, on every write:

- `token=…` (including the one-shot LSP WebSocket token),
- `Authorization: Bearer …`,
- `password`, `passwd`, `secret`, `api_key`, `access_token`, `refresh_token`
  values.

Frontend reports are additionally redacted and truncated (2 KiB) before they
cross the Wails bridge. Never log credentials deliberately; redaction is a
safety net, not a licence to pass secrets through.

## Developer usage

### Go

```go
import "merv-code/internal/logging"

logging.For("lsp").Infof("server started (pid=%d)", pid)
logging.For("terminal").Warnf("shell %q exited with code %d", shell, code)

defer logging.Recover("my-goroutine") // logs panics to crash.log
```

`logging.Init()` is called once in `main.go`; `logging.Close()` flushes and
closes files on shutdown. If `Init` fails (unwritable directory) the app runs
with console logging only — it never aborts.

### Frontend

```ts
import { reportFrontend } from "../lib/logging";

reportFrontend("warn", "lsp", "reconnecting", `${lang} @ ${root}`);
```

`installFrontendLogging()` (called from `main.tsx`) automatically forwards
`window.error` and `unhandledrejection` events. This is the approved path; do
not add `console.log` for diagnostics that belong in a log file.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No `logs/` directory | Working directory is not writable; look in `<user config>/MervCode/logs` or the temp fallback. |
| `backend.log` empty | `MERVCODE_LOG_LEVEL` may be `error`; legacy `log` lines are info-level. |
| No LSP traffic lines | Protocol tracing is off by default; set `MERVCODE_LOG_PROTOCOL=1`. |
| Log file stops growing | Rotation happened: check `*.log.1`, or the file hit the size cap. |
| Secret appears in a log | Report it — the scrubber missed a shape; add a pattern in `internal/logging`. |
| Frontend errors missing | The renderer may have been opened outside Wails (bindings unavailable). |

## Tests

`internal/logging/logging_test.go` covers redaction, size rotation/backup
retention, level filtering, directory creation, protocol-tracing opt-in, and
safe behaviour when the directory is unwritable.

Bridge tests write to a temporary `MERVCODE_LOG_DIR`:

- `logging_frontend_test.go` — `LogFrontend` sanitises component names and
  secrets, and writes to `frontend.log`.
- `logging_lsp_test.go` — a language server that cannot start is recorded in
  `lsp.log`.
- `logging_terminal_test.go` — a shell that cannot spawn is recorded in
  `terminal.log`, and `Close()` flushes the entry to disk.
