# Testing

## Test inventory

### Go (main module)

| File | Coverage |
| --- | --- |
| `workspace_test.go` | Nearest-marker resolution, relative-workspace fallback, absolute-workspace fallback. Cache behavior is not tested. |
| `internal/logging/logging_test.go` | Secret redaction, size-based rotation with backup retention, level filtering, directory creation, protocol-tracing opt-in, safe behaviour with an unwritable log directory. |
| `logging_frontend_test.go` | `LogFrontend` bridge writes to `logs/frontend.log`, sanitises the component name, and redacts secrets. |
| `logging_lsp_test.go` | A language server whose binary cannot start is recorded in `logs/lsp.log`. |
| `logging_terminal_test.go` | A shell that cannot spawn is logged to `logs/terminal.log`; `logging.Close()` flushes the entry. |
| `lsp_bridge_test.go` | LSP stdio frame parsing (valid/missing/invalid/truncated/oversized `Content-Length`), `randomToken` uniqueness/length, log payload truncation, `CreateLSPSession` validation (unknown language, missing root, token URL minting), invalid-token rejection on the WebSocket upgrade, and duplicate-server suppression (`stopDuplicateLSPServersLocked`). |
| `kpm_lsp_test.go` | Intended KPM/JVM bridge-file generation tests. **Currently broken:** the call to `ensureKPMJVMProjectModel` is commented out, but `TestEnsureKPMJVMProjectModelGeneratesBridgeFiles` still reads `.classpath` and `build.gradle.kts`, which are never created. The test fails (or panics in `mustRead`) before reaching its assertions. The second test passes trivially because nothing is generated. |

No tests cover:

- File CRUD/search/git.
- Watcher events.
- LSP protocol behaviour against a real language server (only framing, URL minting, token rejection and duplicate suppression are tested).
- Toolchain resolution/installers.
- Terminal sessions.
- ADB parsing.
- Workspace state registry.
- Frontend integration.

### Go (KPM module)

| Package | Test file |
| --- | --- |
| `internal/cli` | `test_test.go` |
| `internal/compiler` | `compiler_test.go`, `manager_test.go` |
| `internal/project` | `project_test.go` |
| `internal/resolver` | `fetch_error_test.go` |
| `internal/run/executor` | `executor_test.go` |
| `internal/run/parser` | `parser_test.go` |

These are unit tests for error messages, parsing, project discovery, and task
execution. There is no network-backed resolution test suite.

### Frontend

**No test runner, no test files.** No Vitest/Jest/Playwright configuration.

## Commands

```sh
# Main Go module
go test ./...

# KPM (separate module)
cd KPM && go test ./...

# Frontend validation
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
```

## Verified results in this audit environment

| Command | Result | Details |
| --- | --- | --- |
| `go test ./...` | FAIL | ConPTY build constraints on Linux; Wails proxy download timeout; missing `frontend/dist`. |
| `go build ./...` | FAIL | Same root causes. |
| `cd KPM && go test ./...` | INCOMPLETE | Attempted to download Go 1.25.1; network-dependent. |
| Frontend typecheck | NOT RUN | `node_modules` missing. |
| Frontend lint | NOT RUN | `node_modules` missing. |

Exact Go failure excerpt:

```text
package merv-code
    imports github.com/UserExistsError/conpty: build constraints exclude all Go files
main.go:12:12: pattern all:frontend/dist/*: no matching files found
```

This is evidence, not a claim that the tests themselves are wrong. The Windows build
path could not be exercised here.

## What to test before calling a release “production ready”

### Backend

- Workspace resolution across nested projects, marker creation/removal, cache
  invalidation.
- Watcher: create/modify/delete/rename, ignored dirs, debounce, cleanup.
- File CRUD: permissions, symlinks, large files, non-UTF-8, conflicting renames.
- Search: limits, binary skip, symlink loops, Unicode/case behavior.
- Git: repo/non-repo/detached/submodule states.
- LSP bridge: token single-use, framing, 32 MiB limit, crash handling, duplicate
  server stop, stderr drain, shutdown.
- Toolchains: missing/present binaries, installer failures, progress events.
- Terminal: spawn, input, resize, exit, concurrent sessions, shutdown.
- ADB: no adb, no devices, unauthorized/offline, slow getprop.
- Workspace registry: concurrent writes, corrupt JSON, path normalization.

### Frontend

- Tab open/close/reorder/dirty state and persistence.
- Active-tab LSP attach/detach; no duplicate servers.
- LSP reconnect/backoff/disable and manual restart.
- Provider mapping for hover/completion/definition/references.
- Diagnostics and lint marker lifecycle.
- Settings deep-merge and every control's effect.
- Command palette and all shortcuts (including the missing `Ctrl+,`).
- Viewers (image/CSV) and error boundaries.
- Terminal UI events and cleanup.
- Persistence recovery from missing/corrupt state.

### Cross-platform

- Windows build/run with WebView2.
- Linux/macOS build once a PTY abstraction exists.
- High-DPI scaling and frameless window controls.

### Security

- Path traversal via workspace-relative operations.
- Command injection through file paths/tool args.
- LSP bridge token exposure.
- Installer command execution.
- Workspace registry content handling.

## Suggested test stack

- Go: standard `testing`, table-driven tests, `httptest` for the LSP bridge,
  `os/exec` fakes or test binaries for tools.
- Frontend: Vitest + React Testing Library; Playwright for Wails-level smoke tests
  where feasible.
- CI: matrix for Windows (required) and Linux (once buildable), with frontend
  install/typecheck/lint and Go test.

## Minimum acceptance gate

1. `pnpm --dir frontend run typecheck` passes.
2. `pnpm --dir frontend run lint` passes for touched files.
3. `go test ./...` passes on Windows.
4. `wails build` produces a launchable binary.
5. Manual smoke: open workspace, edit/save, LSP hover, format, lint, terminal, restart.
