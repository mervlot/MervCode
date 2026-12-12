# ADB Integration

## Status

**IMPLEMENTED** — `adb.go` is the single backend ADB service. Every command is
built as structured arguments (never a shell string), targets an explicit serial
where required, and is validated before execution.

## Design rules

1. **One adb client, one server.** MervCode reuses the host-side adb server that
   the SDK already runs. It does not start a second server or bundle an adb
   binary; `adbExecutable()` resolves SDK `platform-tools/adb` first, then `adb`
   on `PATH`.
2. **No shell strings.** Commands are `exec.CommandContext` argument slices.
   Remote shell commands are split explicitly and passed as separate args to
   `adb -s <serial> shell …`.
3. **Explicit device targeting.** Commands that act on a device require a serial
   and pass `-s <serial>`. MervCode never assumes a single connected device; a
   missing/ambiguous target is an error, not a guess.
4. **Validation.** Serials, package names, host:port addresses and dumpsys
   service names are matched against strict patterns before use.
5. **Timeouts.** Each category has a bounded context so the UI never blocks
   forever.
6. **No secrets in logs.** `summarizeAdbArgs` redacts 6-digit pairing codes.

## Validation

| Input | Pattern / rule | File |
| --- | --- | --- |
| Serial | `^[A-Za-z0-9_\[\]][A-Za-z0-9._:\[\]%-]{0,127}$` | `serialPattern` |
| Package | `^[A-Za-z0-9_][A-Za-z0-9_.]*$` | `packagePattern` |
| Host:port | charset check + numeric port 1–65535; mDNS `._tcp`/`._udp` names allowed | `validateHostPort` |
| Dumpsys service | `^[A-Za-z0-9_.:-]+$` | `servicePattern` |

`resolveAdbSerial` additionally confirms the serial is a currently authorized
device before starting a shell, installing, or mirroring.

## Timeouts

| Constant | Value | Used for |
| --- | --- | --- |
| `adbQuickTimeout` | 15s | device lists, getprop, dumpsys, forward/reverse, start/stop |
| `adbInstallTimeout` | 20m | `adb install` / `install-multiple` |
| `adbTransferTimeout` | 20m | push / pull / sync |
| `adbBuildTimeout` | 30m | Gradle build context |

## Command categories

All are methods on `*App` and exposed as Wails bindings.

### Device management

| Binding | adb command |
| --- | --- |
| `AdbDevices` | `adb devices -l` (+ batched `getprop` per authorized device) |
| `AdbDeviceDetails` | battery, `df`, `/proc/cpuinfo`, `/proc/meminfo`, `wm size`, `wm density` |
| `AdbReconnect` | `adb reconnect <serial>` |
| `AdbStartServer` / `AdbKillServer` | `adb start-server` / `adb kill-server` |

### Wireless debugging

| Binding | adb command |
| --- | --- |
| `AdbConnect` | `adb connect <host:port>` |
| `AdbPair` | `adb pair <host:port> <code>` |
| `AdbDisconnect` | `adb disconnect <host:port>` |
| `AdbTcpip` | `adb -s <serial> tcpip <port>` |

Pairing codes are validated as 6 digits, passed as an argument, and redacted from
logs. They are never persisted.

### Shell and app management

| Binding | adb command |
| --- | --- |
| `AdbShellCommand` | `adb -s <serial> shell <args...>` |
| `AdbListPackages` | `adb shell pm list packages [-s|-3] [-e]` |
| `AdbPackagePath` | `adb shell pm path <pkg>` |
| `AdbStartApp` | `adb shell monkey -p <pkg> -c android.intent.category.LAUNCHER 1` |
| `AdbForceStop` | `adb shell am force-stop <pkg>` |
| `AdbDumpsysPackage` | `adb shell dumpsys package <pkg>` |
| `AdbUninstall` | `adb uninstall <pkg>` |
| `AdbInstall` | `adb install [-r] [-g] <apk>` |
| `AdbInstallMultiple` | `adb install-multiple [-r] <apk...>` |

The UI requires a two-step confirmation for uninstall (`AppsSection.tsx`).

### File sync

| Binding | adb command |
| --- | --- |
| `AdbPush` | `adb -s <serial> push <local> <remote>` |
| `AdbPull` | `adb -s <serial> pull <remote> <local>` |
| `AdbSync` | `adb -s <serial> sync <hostDirectory>` |

`AdbSync` only uses the official `adb sync` semantics (host directory argument).
It does not implement a custom diff/merge protocol.

### Debugging and diagnostics

| Binding | adb command |
| --- | --- |
| `AdbLogcat` | `adb logcat -d -t <lines> [filter]`, capped at 2 MiB |
| `AdbLogcatClear` | `adb logcat -c` |
| `AdbDumpsys` | `adb shell dumpsys <service>` |
| `AdbGetProp` | `adb shell getprop` |
| `AdbBugreport` | `adb bugreport <dest>` |
| `AdbScreencap` | `adb exec-out screencap -p` → file |
| `AdbScreenRecord` | `adb shell screenrecord --time-limit <n> <remote>` → pull |

### Networking

| Binding | adb command |
| --- | --- |
| `AdbForward` | `adb forward tcp:<local> tcp:<remote>` |
| `AdbForwardRemove` | `adb forward --remove tcp:<local>` |
| `AdbReverse` | `adb reverse tcp:<remote> tcp:<local>` |
| `AdbReverseRemove` | `adb reverse --remove tcp:<remote>` |

## Logging

ADB activity is logged through `internal/logging` under the `adb` component.
Failures and timeouts are logged with the redacted argument summary; successful
commands are not spammed. See [`../DEVELOPMENT/LOGGING.md`](../DEVELOPMENT/LOGGING.md).

## Official references

- adb: <https://developer.android.com/tools/adb>
- adb wireless debugging: <https://developer.android.com/tools/adb#wireless-android11-command-line>
- Logcat: <https://developer.android.com/tools/logcat>
- `adb sync`: <https://developer.android.com/tools/adb#copyfiles>

## Known limitations

- `AdbScreenRecord` records a fixed duration then pulls; there is no live
  streaming player.
- Live logcat streaming is not implemented; logcat is fetched on demand (bounded).
- No NDK/`run-as`/JDWP integration is claimed.
- Multi-device operations always require an explicit selection; there is no
  "all devices" batch mode.

## Related

- [`ANDROID_TOOLING.md`](ANDROID_TOOLING.md)
- [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md)
- [`ADB_SHELL.md`](ADB_SHELL.md)
- [`DEPLOYMENT.md`](DEPLOYMENT.md)
