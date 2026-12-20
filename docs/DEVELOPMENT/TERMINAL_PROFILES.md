# Terminal Profiles

## Status

**IMPLEMENTED** — the terminal panel exposes a `+` button and a profile dropdown
grouped into **Local shells** and **Device shells**. ADB device profiles appear
only when `adb` is detected and a device is authorized. Backed by
`ListTerminalProfiles` / `StartTerminalProfile` in `terminal.go` and rendered by
`frontend/src/components/editor/TerminalPanel.tsx`.

## UI

The terminal tab bar has two controls at the top-right:

- **`+`** — opens a new tab using the configured default shell (or the system
  default when unset).
- **Chevron (`▾`)** — opens the profile menu.

Profiles also include `shell+cpp-env` (`cpp:<id>`) and `shell+rust-env`
(`rust:selected`) host-shell profiles that start the normal shell with the
selected toolchain environment injected. `rust:selected` appears when a
functional Rust installation is detected; its detail shows version/toolchain/
offline state.

The menu groups profiles:

```text
Local shells
  System Default
  Bash
  Zsh
  Fish
  sh
Device shells
  ADB Shell — Pixel 8   (serial · Android 15)
Refresh devices
```

- A group is omitted entirely when it has no available entries.
- Profiles are listed **only when available**; unavailable shells/devices never
  appear.
- Choosing a device profile opens (or focuses) an ADB shell tab.
- **Refresh devices** re-queries profiles and devices.

The menu opens **upward** (`bottom-full`) so it is not clipped by the panel
bottom. It refreshes profiles when opened, on window focus, and on
`android:devicesChanged`.

## Backend model

```go
type TerminalProfile struct {
    ID, Kind, Label, Detail, Command, Serial, DeviceName string
    Available, IsDefault bool
}
```

Profile IDs:

- `shell:<value>` — e.g. `shell:bash`, `shell:` (system default).
- `adb:<serial>` — one per authorized device.

`ListTerminalShells` returns only shells that actually exist on the host:

- **Windows**: `pwsh`, `powershell`, `cmd` (when present).
- **Unix**: system default, `bash`, `zsh`, `fish`, `sh`, plus `$SHELL` if it is
  something else (e.g. nushell).

The system default entry has value `""` and `IsDefault: true` and only appears
when the default shell binary exists.

- `toolchain:installProgress` / `rust:installProgress` | Rust component install
  progress | `rust_toolchain.go`
- `rust:started` / `rust:output` / `rust:done` | Cargo action streaming +
  diagnostics | `rust_project.go`

## Starting a session

`StartTerminalProfile(id, profileID, serial)`:

| profileID | Effect |
| --- | --- |
| `adb` or `adb:<serial>` | validates serial + authorization, runs `adb -s <serial> shell` in a PTY |
| `shell:<value>` | resolves and runs the host shell |
| `""` | system default shell |

Tab state tracks `kind`, `serial`, and `profileId` so sessions can be recreated.

## Tab labels

- Shell tabs show the profile label (`Bash`, `System Default`, …).
- ADB tabs show `ADB: <device name>` and a phone icon; the tooltip/details carry
  the serial.
- Exited ADB tabs show `(<exit code>)` and a hover **reconnect** button.

## Reconnect and exit

- Backend emits `terminal:exit:<id>` with the exit code on process exit.
- The tab is marked `exited` (buffer preserved).
- ADB tabs offer **Reconnect**, which calls `StartTerminalProfile` again with the
  stored `profileId`/`serial` and clears the exited state on success.
- Post-exit input is ignored rather than treated as a crash.

## Events

| Event | Direction | Purpose |
| --- | --- | --- |
| `terminal:exit:<id>` | backend → frontend | process exit + code |
| `android:devicesChanged` | backend → frontend | refresh device profiles |
| `mervcode:terminal:open` | DOM (frontend) | Android panel asks the terminal to open an ADB tab |

`mervcode:terminal:open` detail: `{ profile: "adb", serial, label }`. `Home.tsx`
opens the terminal panel and `TerminalPanel.tsx` opens/focuses the matching tab.

## Preserved behavior

Adding profiles did not change:

- Existing terminal shortcuts (toggle, new tab, close tab, next tab).
- The existing `StartTerminal(id, shell)` binding and shell resolution.
- Editor settings isolation — terminal font/size/cursor are separate settings.
- Drag-to-resize and show/hide animation.

## Configuration

Shell availability comes from the host; there is no fixed list to configure.
The default shell for the `+` button follows the terminal "default shell" setting
(`resolveShellCommand`). ADB profiles are derived from `AdbDevices`, not from a
separate config. A custom `adb` location is taken from **SDK & tools** / the
Android config file.

## Official references

- `adb shell`: <https://developer.android.com/tools/adb#shellcommands>
- xterm.js: <https://xtermjs.org/>
- go-pty: <https://github.com/aymanbagabas/go-pty>

## Known limitations

- ADB profiles require an authorized device and detected `adb`; otherwise the
  Device shells group is absent.
- The profile menu has no free-form "custom command" entry; only detected shells
  and devices are listed.
- Reconnect uses the stored serial; a wireless device that reconnects on a new
  port appears as a new profile.
- No per-profile persistence of open tabs across app restarts.

## Related

- [`../ANDROID/ADB_SHELL.md`](../ANDROID/ADB_SHELL.md)
- [`../ANDROID/DEVICE_MANAGEMENT.md`](../ANDROID/DEVICE_MANAGEMENT.md)
- [`LOGGING.md`](LOGGING.md)
- [`README.md`](README.md)
