# ADB Shell

## Status

**IMPLEMENTED** — an ADB shell is a **real PTY session** running the adb client
(`adb -s <serial> shell`), not a simulated host shell. Live verification against a
physical device is **UNVERIFIED** (no device attached during audit); the PTY and
profile wiring are exercised by backend build/tests.

## What it is

The terminal is one of the selectable **profiles** in the terminal panel. An ADB
profile starts:

```text
adb -s <serial> shell
```

inside the backend PTY (`github.com/aymanbagabas/go-pty`). Because it is the real
adb client in a PTY:

- **Ctrl+C** sends SIGINT to the remote shell command as usual.
- **Ctrl+D** sends EOF and closes the remote shell.
- **ANSI colors/prompt** render through xterm like any local shell.
- **Resize** is forwarded to the PTY (`ResizeTerminal`), so `stty size` and
  full-screen TUIs reflow.
- Interactive programs (e.g. `top`, `vi` on-device) behave normally.

MervCode does not fake a device prompt or intercept commands.

## Profile model

Backend (`terminal.go`):

```go
type TerminalProfile struct {
    ID         string // "shell:<value>" or "adb:<serial>"
    Kind       string // "shell" | "adb"
    Label      string
    Detail     string
    Command    string
    Serial     string
    DeviceName string
    Available  bool
    IsDefault  bool
}
```

`ListTerminalProfiles` returns all shell profiles plus one ADB profile per
**authorized** device. Unavailable profiles are omitted. ADB profiles are only
created when `adb` is detected.

`StartTerminalProfile(id, profileID, serial)`:

- `adb` / `adb:<serial>` → validates the serial, confirms the device is
  authorized, builds `adb -s <serial> shell`, and starts a PTY session tagged
  `profile="adb:<serial>"`.
- `shell:<value>` → resolves the host shell exactly like the terminal setting.
- empty → system default shell.

## Opening an ADB shell from the UI

- **Terminal `+` dropdown** lists authorized devices under a "Device shells"
  group; selecting one opens a tab labelled with the device identity.
- **Android panel → Devices → ADB shell** dispatches a DOM event:

  ```ts
  window.dispatchEvent(new CustomEvent("mervcode:terminal:open", {
    detail: { profile: "adb", serial, label },
  }));
  ```

  `Home.tsx` opens the terminal panel; `TerminalPanel.tsx` opens (or focuses) the
  matching `adb:<serial>` tab.

## Tab labels and identity

ADB tabs use the device display name/model and serial so multiple devices are
distinguishable. The tab carries `kind: "adb"` and `serial`. Shell tabs carry
`kind: "shell"`.

## Multiple sessions

- Each tab is a separate PTY / separate `adb shell` process.
- Tabs are keyed by `adb:<serial>`; reopening the same device focuses the
  existing tab rather than spawning duplicates.
- Different devices run concurrently and independently.

## Disconnects and exit

When the process exits (device unplugged, device rebooted, shell `exit`), the
backend emits `terminal:exit:<id>` with the exit code. The frontend marks the tab
exited and offers **Reconnect**, which starts a fresh `adb shell` for the same
serial.

Post-exit input is ignored rather than treated as a crash; it can race with
normal adb shutdown.

## Device changes

The terminal dropdown refreshes profiles on open, on window focus, and on
`android:devicesChanged`. If a device disconnects, its profile disappears on the
next refresh; an already-open tab keeps its buffer and can be manually closed or
reconnected once the device returns.

## Keyboard shortcuts

Existing terminal shortcuts are unchanged: toggle terminal, new tab, close tab,
next tab. The ADB shell does not override app shortcuts; the shell receives input
only while focused.

## Security notes

- The serial is validated before launching; MervCode never runs
  `adb shell` against an unspecified or ambiguous device.
- No pairing code or credential is passed through the shell path.
- The PTY runs the host `adb` client, so the device must already be authorized
  (the USB debugging prompt accepted).

## Official references

- `adb shell`: <https://developer.android.com/tools/adb#shellcommands>
- adb wireless debugging: <https://developer.android.com/tools/adb#wireless-android11-command-line>

## Known limitations

- ADB shell requires an authorized device; unauthorized devices are filtered out.
- No in-panel recording of shell sessions.
- Reconnect uses the same serial; if the device's serial changes (e.g. wireless
  reconnect to a new port) a new profile/tab is required.

## Related

- [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md)
- [`../DEVELOPMENT/TERMINAL_PROFILES.md`](../DEVELOPMENT/TERMINAL_PROFILES.md)
- [`../DEVELOPMENT/LOGGING.md`](../DEVELOPMENT/LOGGING.md)
