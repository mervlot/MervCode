# Terminal Backend (go-pty)

## Scope

`terminal.go` implements integrated terminal sessions using
`github.com/aymanbagabas/go-pty v0.2.2`. This is **cross-platform**: on Unix it
wraps `github.com/creack/pty`, and on Windows it talks to the pseudo-console
API via `golang.org/x/sys/windows`. The old `github.com/UserExistsError/conpty`
dependency is gone, so the root package compiles on Linux/macOS as well.

## Session model

```go
type termSession struct {
    pty   pty.Pty
    cmd   *pty.Cmd
    shell string
}

var (
    terminalMu sync.Mutex
    terminals  = map[string]*termSession{}
)
```

Each terminal tab owns one session, keyed by a frontend-generated id. The shell is
fixed at creation time from the caller-supplied `shell` value; changing the
"Default Shell" setting later only affects new sessions.

## Shell resolution

- `defaultShellCommand()` picks the default command: `pwsh.exe` (Windows, when
  available), else `powershell.exe -NoLogo`, else `cmd.exe`; on Unix it uses
  `$SHELL`, falling back to `/bin/bash` then `/bin/sh`.
- `resolveShellCommand(setting)` maps a frontend shell selection to a command:
  - Windows: `cmd` → `cmd.exe`; `powershell`/empty → `powershell.exe -NoLogo`;
    anything else is split into name + args.
  - Unix: `""`/`"default"` → the system default; Windows-only values (`cmd`,
    `powershell`) fall back to the real shell; other values are split.
- `splitCommand(command)` splits a command string into name and args.

## Shell detection (`ListTerminalShells`)

`ListTerminalShells` is a Wails binding that returns only the shells that are
actually installed:

- The system default is returned as the entry with `value: ""`,
  `isDefault: true`, and `command` set to the real default command
  (only when that command is available).
- Other entries (`bash`, `zsh`, `fish`, `sh` on Unix; `pwsh`, `powershell`,
  `cmd` on Windows) are included only when `exec.LookPath` finds them.

The frontend uses this list to populate the terminal tab shell choices and the
"Default Shell" setting dropdown, so unavailable shells are never offered.

## Lifecycle

```mermaid
sequenceDiagram
    participant UI as TerminalPanel
    participant Go as terminal.go
    participant PTY as go-pty

    UI->>Go: StartTerminal(id, shell)
    Go->>PTY: pty.New + Command + Start
    Go->>Go: store session
    Go->>Go: go pipeTerminalOutput
    Go->>Go: go waitTerminalExit
    PTY-->>UI: terminal:output:<id> chunks
    UI->>Go: TerminalInput(id, data)
    UI->>Go: ResizeTerminal(id, cols, rows)
    PTY-->>Go: process exit
    Go-->>UI: terminal:exit:<id> {exitCode, ok}
```

### `StartTerminal(id, shell)`

- Idempotent: returns `nil` if the id already exists.
- Starts the shell at 120×30 and begins output/exit goroutines.
- The shell is fixed for the lifetime of the session.

### Output and exit

- `pipeTerminalOutput` reads 8 KiB chunks and emits `terminal:output:<id>`.
- `waitTerminalExit` owns session deletion and the single authoritative
  `terminal:exit:<id>` event with the real exit code.
- If the PTY output pipe closes during shutdown, the pipe goroutine returns without
  emitting an exit; the exit goroutine remains the only exit emitter.

### Input and resize

- `TerminalInput(id, input)` writes raw bytes to the PTY.
- `ResizeTerminal(id, cols, rows)` resizes the PTY.
- Both return errors for unknown ids or write failures.

### Stop

- `StopTerminal(id)` closes the session and removes it.
- `StopAllTerminals()` closes every session; called from Wails `OnShutdown`.

## Frontend coupling

- Terminal profiles (`StartTerminalProfile`) include local shells, ADB device
  shells, C/C++ toolchain profiles, and `rust:selected`. Profile sessions start
  the normal shell through `startTerminalSessionWithEnv` with `mergeEnv`, which
  replaces matching keys (Windows names are case-insensitive) rather than
  duplicating `PATH`/`CC`/`CXX`, and injects Rust's selected toolchain/Cargo
  environment (`PATH` prepended with tool bin dirs, `RUSTUP_TOOLCHAIN`,
  `CARGO_NET_OFFLINE` when configured).

`frontend/src/components/editor/TerminalPanel.tsx`:

- Creates an xterm terminal per tab.
- Uses `FitAddon`, `WebLinksAddon`, `Unicode11Addon`. `@xterm/addon-clipboard`,
  `@xterm/addon-search`, and `@xterm/addon-webgl` are declared dependencies but **not
  attached** in `TerminalPanel.tsx`.
- Subscribes to `terminal:output:<id>` and `terminal:exit:<id>`.
- Sends keystrokes through `TerminalInput`.
- Resizes on container changes.
- Loads available shells via the `ListTerminalShells` binding and resolves the
  "Default Shell" setting against that list; unknown or unavailable selections
  fall back to the system default.

## Events

| Event | Payload | Notes |
| --- | --- | --- |
| `terminal:output:<id>` | string | Raw terminal stream; may include ANSI escapes. |
| `terminal:exit:<id>` | `{exitCode, ok, error?}` | Emitted once by `waitTerminalExit`. |

## Known limitations

- No shell integration (cwd tracking, command detection).
- No session persistence across app restarts.
- No scrollback limit enforcement beyond xterm's setting.
- No explicit environment injection; inherits the app process environment.
- No per-terminal shell override in the UI beyond the global setting.
- The Rust/C/C++ "environment profiles" only inject environment into the normal
  host shell; they are not custom shells.
- Terminal output is emitted through Wails events, which is adequate for interactive
  use but not optimized for high-throughput output.

## Build requirements

- Windows: no extra tags; WebView2 is used by Wails.
- Linux: Wails links WebKitGTK. Use the `webkit2_41` tag for WebKitGTK 4.1
  (`wails dev -tags webkit2_41`); with WebKitGTK 4.0 the tag is not needed.
- macOS: WKWebView; no tag needed.
