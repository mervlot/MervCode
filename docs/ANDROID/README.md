# Android

## Verdict

MervCode now has a **real Android development workflow**: SDK/toolchain
detection, first-class ADB device management, real ADB shell terminals, scrcpy
mirroring, and a build → install → launch pipeline. It is **not** a full Android
Studio replacement: there is no debugger (JDWP/LLDB), no AVD creation/boot
control, and no NDK integration.

Runtime status: backend builds and unit tests for ADB parsing/validation and
project detection pass. Live device/scrcpy/Gradle behavior is **UNVERIFIED** in
this environment (no device attached, scrcpy and Gradle not installed).

## Feature status

| Area | Status | Evidence |
| --- | --- | --- |
| SDK / toolchain detection + config | IMPLEMENTED | `android.go`, `ToolsSection.tsx` |
| ADB device enumeration + details | IMPLEMENTED | `adb.go`, `DevicesSection.tsx` |
| Live device monitor (`track-devices`) | IMPLEMENTED | `android_monitor.go` |
| Wireless connect / pair / disconnect | IMPLEMENTED | `adb.go`, `DevicesSection.tsx` |
| Restart ADB / reconnect | IMPLEMENTED | `AdbKillServer`, `AdbStartServer`, `AdbReconnect` |
| App management (list/install/uninstall/launch/stop/dump) | IMPLEMENTED | `adb.go`, `AppsSection.tsx` |
| File sync (push/pull/`adb sync`) | IMPLEMENTED | `adb.go`, `FilesSection.tsx` |
| Logcat / dumpsys / getprop / bugreport / screencap / screenrecord | IMPLEMENTED | `adb.go` |
| Forward / reverse / tcpip | IMPLEMENTED | `adb.go` |
| ADB shell as a real PTY | IMPLEMENTED | `terminal.go`, `ADB_SHELL.md` |
| Terminal profile dropdown (shells + devices) | IMPLEMENTED | `TerminalPanel.tsx`, `TERMINAL_PROFILES.md` |
| scrcpy detection / launch / sessions / options | IMPLEMENTED | `scrcpy.go`, `MirrorSection.tsx` |
| Project detection + Gradle build | IMPLEMENTED | `android_project.go`, `BuildSection.tsx` |
| Build → install → launch ("Run") | IMPLEMENTED | `AndroidRun`, `BuildSection.tsx` |
| Build cancellation | IMPLEMENTED | `CancelAndroidBuild` |
| Debugger (JDWP/LLDB) | NOT IMPLEMENTED | by design; not claimed |
| AVD create/boot/emulator lifecycle | PLANNED | only AVD names listed |
| Live logcat streaming | PLANNED | snapshot logcat only |
| Signing/release/AAB pipeline | PLANNED | not implemented |
| NDK | PLANNED | not detected |

## Documentation

| Topic | Document |
| --- | --- |
| SDK/toolchain detection & config | [`ANDROID_TOOLING.md`](ANDROID_TOOLING.md) |
| Central ADB service & commands | [`ADB_INTEGRATION.md`](ADB_INTEGRATION.md) |
| Devices, wireless, monitor, details | [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md) |
| Real ADB shell PTY & profiles | [`ADB_SHELL.md`](ADB_SHELL.md) |
| scrcpy mirroring | [`SCRCPY_INTEGRATION.md`](SCRCPY_INTEGRATION.md) |
| Build / install / launch workflow | [`DEPLOYMENT.md`](DEPLOYMENT.md) |
| Terminal profile UI | [`../DEVELOPMENT/TERMINAL_PROFILES.md`](../DEVELOPMENT/TERMINAL_PROFILES.md) |

## Architecture

```text
main.go                         starts monitor, stops monitor + scrcpy + terminals on exit
android.go                      SDK/tool detection, config, environment cache
adb.go                           central structured-arg ADB service
android_monitor.go               long-lived `adb track-devices` -> android:devicesChanged
android_project.go               project detection, Gradle build, install+launch, cancel
scrcpy.go                        external scrcpy launch/track/stop
terminal.go                      profile-aware PTY sessions incl. `adb shell`
frontend .../editor/AndroidPanel.tsx  sectioned panel
frontend .../editor/android/*        Tools / Devices / Apps / Files / Mirror / Build sections
frontend .../editor/TerminalPanel.tsx  profile dropdown + ADB tabs
```

Backend owns all processes; React presents state and calls Wails bindings. Device
changes are event-driven (one `adb track-devices` monitor), not polled.

## Configuration

- MervCode Android config: `os.UserConfigDir()/MervCode/android.json` (0600),
  written atomically. Contains optional `sdkPath`, `scrcpyPath`, `gradlePath`,
  `javaHome`.
- Precedence: MervCode config → `ANDROID_HOME` → `ANDROID_SDK_ROOT` → common
  paths → `PATH`. Environment variables are never modified.
- No Android Studio requirement.

## Events

| Event | Payload |
| --- | --- |
| `android:devicesChanged` | `{ devices: AdbDevice[] }` |
| `android:buildOutput` | `{ runId, chunk }` |
| `android:scrcpyChanged` | `{ sessions: ScrcpySession[] }` |
| `android:scrcpyExit` | `{ serial, exitCode, ok, output }` |

## Known limitations

- No debugger; Run = build → install → launch.
- AVD lifecycle and emulator boot are not controlled.
- scrcpy is an external window; not embedded.
- Live logcat streaming and release/AAB pipelines are not implemented.
- Windows/WebView2 runtime behavior is unverified here (Linux audit host).
- macOS is not a supported desktop target for this project today.

## Official references

- adb: <https://developer.android.com/tools/adb>
- platform-tools: <https://developer.android.com/tools/releases/platform-tools>
- Build & run: <https://developer.android.com/studio/run>
- scrcpy: <https://github.com/Genymobile/scrcpy>
