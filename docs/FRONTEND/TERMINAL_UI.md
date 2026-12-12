# Terminal UI

## Overview

`frontend/src/components/editor/TerminalPanel.tsx` (398 lines) provides tabbed
integrated terminals using xterm.js. It is the UI half of the cross-platform (go-pty) backend
described in [`../BACKEND/TERMINAL.md`](../BACKEND/TERMINAL.md).

## Dependencies

- `@xterm/xterm`
- `@xterm/addon-fit`
- `@xterm/addon-web-links`
- `@xterm/addon-unicode11`
- Declared but **not attached** in `TerminalPanel.tsx`: `@xterm/addon-clipboard`,
  `@xterm/addon-search`, `@xterm/addon-webgl`

## Session model

- Each terminal tab has an id and a resolved shell command.
- `shellById` remembers the shell chosen at creation.
- Shell resolution from the `defaultShell` setting:

| Setting | Command |
| --- | --- |
| `powershell` | `powershell.exe -NoLogo` |
| `cmd` | `cmd.exe` |
| other/empty | `powershell.exe -NoLogo` |

`resolveShell` has no `pwsh` case; the settings schema exposes only System Default,
Windows PowerShell, and Command Prompt.

- A shell is fixed for the lifetime of a session; changing the setting affects only
  new terminals.

## Lifecycle

```mermaid
sequenceDiagram
    participant U as User
    participant P as TerminalPanel
    participant W as Wails bindings
    participant G as terminal.go

    U->>P: New terminal
    P->>P: resolveShell(defaultShell)
    P->>W: StartTerminal(id, shell)
    W->>G: StartTerminal(id, shell) -> go-pty PTY
    P->>P: create xterm instance + addons
    P->>W: ResizeTerminal(id, cols, rows)
    G-->>P: terminal:output:<id>
    P->>P: term.write(data)
    U->>P: keystroke
    P->>W: TerminalInput(id, data)
    G-->>P: terminal:exit:<id>
    P->>P: mark exited
```

## Events

- `EventsOn("terminal:output:" + id)` → write to xterm.
- `EventsOn("terminal:exit:" + id)` → handle process exit.
- Subscriptions are cleaned up on tab close/unmount.

## Resizing

- `FitAddon` computes cols/rows from the container.
- `ResizeTerminal` is called after fit and on layout changes.
- Terminal height is driven by the `terminalHeight` setting and panel drag.

## Rendering options

- Font family/size from terminal settings.
- Cursor blink from settings.
- Scrollback from settings.
- Theme colors come from the app's CSS variables/theme.

## Tabs

- Add, select, and close terminal tabs.
- Closing a tab calls `StopTerminal(id)` and disposes the xterm instance.
- Multiple tabs can run concurrently; each has an independent PTY session.

## Failure handling

- Backend `StartTerminal` fails if the shell cannot start; the UI logs the error.
- Post-exit input can race with shell shutdown by design; it should not be treated as
  a frontend crash.
- Missing shell binary produces a start error rather than a silent blank terminal.

## Known limitations

- Only installed shells are offered (detected via `ListTerminalShells`); the
  system default comes from `$SHELL` (Unix) or `pwsh`/`powershell` (Windows).
- No split terminals.
- No shell integration (cwd/command detection, prompt navigation).
- No persistent sessions across app restart.
- No explicit copy/paste keybinding wiring beyond xterm defaults; verify clipboard
  addon usage.
- No search UI wired unless the search addon is attached.
- No link handling beyond `WebLinksAddon` (URLs, not file paths).

## Validation checklist

1. Open a terminal; confirm the prompt appears.
2. Type a command; confirm output streams.
3. Resize the panel; confirm the PTY resizes (`stty size`/PowerShell equivalent).
4. Run a long output command; confirm no dropped chunks or UI freeze.
5. Exit the shell; confirm the exit event is observed exactly once.
6. Close the tab; confirm the process is stopped.
7. On Linux/macOS, confirm the UI surfaces a clear "not supported" error rather than
   hanging.
