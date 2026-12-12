# Device Management

## Status

**IMPLEMENTED** — discovery, multi-device selection, connection state,
wireless connect/pair/disconnect, server restart, reconnect and an event-driven
device monitor are implemented. Live validation with physical devices is
**UNVERIFIED** because no device was attached in the audit environment.

## Discovery

`AdbDevices()` runs `adb devices -l`, parses the transport lines, and enriches
each **authorized** device with one batched `getprop` call.

`AdbDevice` fields (`adb.go`):

| Field | Meaning |
| --- | --- |
| `serial` | transport serial (USB serial, `IP:port`, `emulator-5554`, mDNS name) |
| `state` | `device`, `unauthorized`, `offline`, `no permissions`, … |
| `model`, `manufacturer`, `brand`, `product`, `device` | `getprop` values |
| `android`, `sdk` | Android release and API level |
| `connection` | `usb` \| `tcpip` \| `emulator` \| `unknown` |
| `displayName` | model, falling back to serial |
| `isEmulator` | serial starts with `emulator-` |
| `authorized` | `state == "device"` |

Classification:

- `emulator-*` → `emulator`
- contains `:` → `tcpip`
- otherwise → `usb`

## Multi-device policy

MervCode never assumes a single device. The panel keeps an explicit selected
serial. Device-scoped actions (shell, install, mirror, files, apps) are disabled
unless the selection is an authorized `device`. If the selection disappears it
falls back to the first authorized device, then the first visible device.

## Connection states

The UI (`DevicesSection.tsx`) surfaces:

- **device** — authorized and usable.
- **unauthorized** — shows an "accept the USB debugging prompt" hint and a
  reconnect action.
- **offline / other** — device is visible but not usable; reconnect is offered.
- **disconnect** — device vanishes; selection falls back automatically.

## Live monitor

`android_monitor.go` runs a single long-lived `adb track-devices` process:

1. `StartAndroidMonitor` is called at app startup (`main.go`).
2. `monitorAdbLoop` keeps the reader alive, restarting on failure with a delay.
3. Each device-list frame triggers `refreshDevicesFromMonitor`, which emits
   `android:devicesChanged` with the current `devices` array.
4. `StopAndroidMonitor` cancels the loop at shutdown.

This is event-driven, not polling. There is **one** monitor per app, and it
reuses the same host adb server. The frontend subscribes and updates device
lists without manual refresh (manual refresh still exists).

Event payload: `{ "devices": AdbDevice[] }`.

## Wireless debugging

Implemented in `adb.go` and `DevicesSection.tsx`:

| Action | Binding | Notes |
| --- | --- | --- |
| Connect | `AdbConnect(host:port)` | `adb connect`; requires a valid host:port or mDNS name |
| Pair | `AdbPair(host:port, code)` | `adb pair`; code must be 6 digits, never stored/logged |
| Disconnect | `AdbDisconnect(host:port)` | `adb disconnect` |
| TCP/IP mode | `AdbTcpip(serial, 5555)` | `adb tcpip`; reconnect using the device IP afterwards |

Pairing flow: enable Wireless debugging on the device → pair with the on-screen
pairing code/port → connect using the debugging port. The pairing code is
redacted by `summarizeAdbArgs` and never written to disk.

## Server management

- **Restart ADB** runs `adb kill-server` then `adb start-server`.
- **Reconnect** runs `adb reconnect <serial>` for a specific device.

These are safe to retry and do not spawn a second server; they operate on the
same local server.

## Device information

`AdbDeviceDetails` gathers, on demand:

- **Battery** — `dumpsys battery` (level, status, health, temperature, voltage).
- **Storage** — `df` per mount (`/data`, `/storage/emulated`, …).
- **CPU** — `/proc/cpuinfo` model and core count, plus `ro.product.cpu.abi`.
- **Memory** — `/proc/meminfo` total/available.
- **Display** — `wm size` and `wm density` (Override wins over Physical).

## Screenshot, bugreport, logcat

- **Screenshot** — `AdbScreencap` writes a PNG to a user-chosen path via the save
  dialog.
- **Bugreport** — `AdbBugreport` writes to the app log directory and returns the
  path.
- **Logcat** — `AdbLogcat` fetches a bounded dump (line count + optional tag
  filter), capped at 2 MiB. `AdbLogcatClear` clears the buffer.

## Official references

- adb device management: <https://developer.android.com/tools/adb#devicestatus>
- Wireless debugging: <https://developer.android.com/tools/adb#wireless-android11-command-line>
- `dumpsys`: <https://developer.android.com/tools/dumpsys>

## Known limitations

- No "connect to all devices" batch mode; each action targets one serial.
- Unauth/offline quick-fix actions are limited to reconnect.
- Emulator start/stop and AVD creation are **PLANNED**.
- Live ssh-style logcat streaming is **PLANNED**; the current view is a snapshot.

## Related

- [`ADB_INTEGRATION.md`](ADB_INTEGRATION.md)
- [`ADB_SHELL.md`](ADB_SHELL.md)
- [`SCRCPY_INTEGRATION.md`](SCRCPY_INTEGRATION.md)
