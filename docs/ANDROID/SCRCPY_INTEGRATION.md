# scrcpy Integration

## Status

**IMPLEMENTED** (external tool orchestration) / **UNVERIFIED** runtime — detection,
structured launch, per-device session tracking, duplicate guard, options and stop
are implemented in `scrcpy.go` and `MirrorSection.tsx`. scrcpy was **not
installed** in the audit environment, so a live mirror was not exercised.

## Design

scrcpy stays an **external, official** tool. MervCode only:

1. detects the `scrcpy` executable,
2. launches it with structured arguments,
3. tracks the process per device,
4. prevents duplicate sessions for the same device,
5. stops sessions on request or app shutdown.

The mirror window is owned by **scrcpy itself**. MervCode does **not** embed the
mirror; there is no portable, supported way to embed scrcpy's native window across
Windows/macOS/Linux, so MervCode deliberately does not attempt a workaround and
presents it as a managed external window.

Reference: <https://github.com/Genymobile/scrcpy>

## Detection

`scrcpyExecutable()`:

1. configured `ScrcpyPath` in `~/.config/MervCode/android.json` if it exists,
2. otherwise `scrcpy` on `PATH`.

`ScrcpyAvailable()` reports detection without launching. The path is editable in
the Android panel → **SDK & tools**.

`scrcpyEnv()` prepends the SDK `platform-tools` directory so scrcpy uses the same
`adb` server as MervCode (no second adb server).

## Launch

`StartScrcpy(serial, options)`:

1. validates the serial and confirms the device is authorized,
2. rejects a second session for the same serial,
3. builds arguments via `scrcpyArgs`,
4. starts the process with `exec.CommandContext`,
5. captures a locked output buffer for error reporting,
6. emits `android:scrcpyChanged` and, on exit, `android:scrcpyExit`.

If the process exits non-zero, the panel surfaces the exit code and captured
output.

## Options

`ScrcpyOptions` (all zero/false = scrcpy defaults):

| Field | Flag | Notes |
| --- | --- | --- |
| `maxSize` | `--max-size` | longest edge in px; validated range |
| `maxFps` | `--max-fps` | validated range |
| `bitRateMbps` | `--video-bit-rate=<n>M` | validated range |
| `noAudio` | `--no-audio` | |
| `record` | `--record <file>` | records to a user path |
| `noClipboard` | `--no-clipboard-autosync` | |
| `fullscreen` | `--fullscreen` | |
| `turnScreenOff` | `--turn-screen-off` | |
| `camera` | `--video-source=camera` | camera capture |
| `wireless` | `--tcpip[=<addr>]` | for wireless devices |

`scrcpyArgs` validates numeric ranges and rejects out-of-range values before
launch. Recording paths are passed as structured args.

## Wireless

- For a serial containing `:` (already-`tcpip` device), MervCode passes
  `--tcpip=<serial>`.
- For a USB device with **Wireless** enabled, MervCode passes `--tcpip` and lets
  scrcpy switch the device to TCP/IP.
- USB devices with wireless enabled also keep `-s <serial>`.

## Low-resource preset

The UI exposes a one-click **Low-resource preset** that sets:

- `--max-size=1024`
- `--max-fps=30`
- `--video-bit-rate=4M`
- `--no-audio`

It is a convenience combination of the options above; it does not change code
paths.

## Sessions

- `ListScrcpySessions()` returns tracked sessions (serial, device, pid, command,
  recording path, start time).
- `StopScrcpy(serial)` cancels/stops one session.
- `StopAllScrcpy()` is called on app shutdown; `main.go` stops all sessions along
  with terminals, LSP servers and the device monitor.
- Events: `android:scrcpyChanged` (session list changed) and `android:scrcpyExit`
  (per-session exit with code/output).

## Install guidance

Because scrcpy is external and not bundled, the UI shows install guidance when it
is missing:

- **Windows** — official release archive (`scrcpy-win64-*.zip`) or a package
  manager such as `winget`/`scoop` if available.
- **macOS** — `brew install scrcpy`.
- **Linux** — the distribution package (e.g. `apt install scrcpy`, `pacman -S
  scrcpy`) or the official release.

Users can always point MervCode at a specific binary via **SDK & tools →
scrcpy executable**.

## Official references

- scrcpy: <https://github.com/Genymobile/scrcpy>
- scrcpy documentation: <https://github.com/Genymobile/scrcpy/blob/master/doc/>
- adb (used under the hood): <https://developer.android.com/tools/adb>

## Known limitations

- The mirror is a separate OS window; MervCode does not embed or dock it.
- Duplicate-session prevention is per device; different devices can run
  simultaneously.
- Audio support depends on the installed scrcpy version; older versions ignore
  `--no-audio`.
- Only one scrcpy process per device is allowed at a time.
- Recording requires a writable destination chosen by the user.

## Related

- [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md)
- [`ANDROID_TOOLING.md`](ANDROID_TOOLING.md)
- [`ADB_INTEGRATION.md`](ADB_INTEGRATION.md)
