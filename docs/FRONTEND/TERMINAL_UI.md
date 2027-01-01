# Terminal UI

## Overview

`frontend/src/components/editor/TerminalPanel.tsx` provides tabbed integrated
terminals using xterm.js. It is the UI half of the cross-platform (go-pty) backend
described in [`../BACKEND/TERMINAL.md`](../BACKEND/TERMINAL.md). The panel is always
mounted by `Home` inside a `vscode-workbench` `ResizablePane`; hiding/maximizing uses
CSS classes so live PTYs and xterm instances survive.

## Dependencies

- `@xterm/xterm`
- `@xterm/addon-fit`
- `@xterm/addon-web-links`
- `@xterm/addon-unicode11`
- Declared but **not attached** in `TerminalPanel.tsx`: `@xterm/addon-clipboard`,
  `@xterm/addon-search`, `@xterm/addon-webgl`

## Session model

- Each terminal tab has an id, label, kind (`shell` or `adb`), profile id, and serial.
- Profiles come from backend `ListTerminalProfiles` (with a Windows fallback list when
  unavailable): local shells plus ADB device shells. The profile dropdown always opens
  downward as a portaled Radix `DropdownMenu` (`side="bottom"`, `align="end"`,
  `avoidCollisions={false}`), with a trigger-rect-measured scrolling max-height.
- New tabs resolve `defaultShell` (System Default, bash, zsh, sh, Windows PowerShell,
  or Command Prompt) against detected profiles; unknown/unavailable values fall back to
  the default shell profile.
- A profile/shell is fixed for the lifetime of a session; changing the setting affects
  only new terminals.
- Session metadata (`profileId`/`serial`) is remembered for reconnecting exited ADB
  shells and for PTY replay/fit.

## Lifecycle

```mermaid
sequenceDiagram
    participant U as User
    participant P as TerminalPanel
    participant W as Wails bindings
    participant G as terminal.go

    U->>P: New terminal
    P->>P: resolveShell(defaultShell) or chosen profile
    P->>W: StartTerminalProfile(id, profileId, serial)
    W->>G: StartTerminalProfile -> go-pty PTY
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
- Terminal height is driven by the `terminalHeight` setting and the bottom
  `ResizablePane` sash; double-clicking the sash resets height to 260 px.
- Maximize hides the editor column via CSS while keeping Monaco and xterm mounted.

## Rendering options

- Font family/size/line-height/letter-spacing/minimum-contrast from terminal settings.
  The System Default stack starts with real monospace families plus Nerd Font fallbacks;
  saved legacy/`ui-monospace` fonts migrate to it, and legacy `terminalLetterSpacing: 4`
  migrates to `0`.
- Cursor style/width/blink and smooth scroll from settings.
- Scrollback from settings.
- `XTERM_DARK_THEME` and `XTERM_LIGHT_THEME` are built by `xtermTheme(mode)` from
  `lib/tokens.ts` (`terminal.bg/fg/cursor/selection` plus the ANSI ramp), so the
  terminal follows the active palette instead of carrying its own hexes; the
  `.xterm` viewport has 6px/10px padding and MervCode-styled scrollbar chrome.

## Header and tabs

- Single compact shadcn header with session tabs, new-terminal, profile dropdown,
  clear, maximize/restore, and close-panel controls; an empty state offers
  "New Terminal" when there are no sessions.
- Add, select, and close terminal tabs; exited ADB tabs show a reconnect action.
- Closing a tab calls `StopTerminal(id)` and disposes the xterm instance.
- Multiple tabs can run concurrently; each has an independent PTY session.
- Hiding the panel toggles `.merv-panel-hidden` rather than unmounting the panel, so
  PTY sessions keep running and scrollback is preserved.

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
