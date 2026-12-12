# ADB / Android Backend

## What exists

The Android backend is a set of focused files:

| File | Responsibility |
| --- | --- |
| `android.go` | SDK/toolchain detection, user config, cached environment, guidance |
| `adb.go` | Central structured-argument ADB service |
| `android_monitor.go` | Long-lived `adb track-devices` → `android:devicesChanged` |
| `android_project.go` | Project detection, Gradle build, install + launch, cancel |
| `scrcpy.go` | External scrcpy detection, launch, session tracking, stop |
| `terminal.go` | Profile-aware PTY sessions incl. real `adb shell` |

`adb.go` is no longer read-only. It runs a single host adb server (the SDK one),
never a second server, and every command uses structured arguments with explicit
serial targeting.

## Core types

```go
type AdbDevice struct {
    Serial, State, Model, Manufacturer, Brand, Product, Device string
    Android, SDK, TransportID, Connection, DisplayName string
    IsEmulator, Authorized bool
}

type AdbResult struct { Output string; ExitCode int; OK bool }

type AdbDeviceDetails struct {
    Serial, Model, Manufacturer, Brand, Android, SDK string
    CPU, ABI string
    CPUCores int
    Resolution, Density string
    Battery AdbBattery
    Storage []AdbStorage
    MemoryTotalKB, MemoryAvailableKB int64
    Properties map[string]string
}
```

## Behavior

- `AdbDevices()` runs `adb devices -l`, parses transports, and enriches each
  authorized device with **one batched** `getprop` call (not one process per
  property).
- Validation: strict serial/package/host:port/service patterns; serials are
  resolved against current authorized devices before device-scoped actions.
- Timeouts bound every category (quick 15s, install/transfer 20m, build 30m).
- Pairing codes are redacted from logs by `summarizeAdbArgs`.
- `AdbDevices` is one of many bindings; see [`../ANDROID/ADB_INTEGRATION.md`](../ANDROID/ADB_INTEGRATION.md)
  for the full command matrix.

## Performance and failure behavior

- One `getprop` process per authorized device (batched properties).
- Individual property failures degrade to empty strings.
- `offline`/`unauthorized` devices are listed but not enriched.
- A hung adb command is canceled by its context timeout.

## Frontend

`frontend/src/components/editor/AndroidPanel.tsx` is a sectioned panel built from
`frontend/src/components/editor/android/`:

- `ToolsSection` — environment summary, config form, guidance.
- `DevicesSection` — device list, wireless connect/pair/disconnect, restart,
  reconnect, details, screenshot, bugreport, logcat, ADB shell dispatch.
- `AppsSection` — packages, install/uninstall, launch/force-stop/details.
- `FilesSection` — push/pull.
- `MirrorSection` — scrcpy options, low-resource preset, sessions.
- `BuildSection` — project scan, variant/module, build/install/run, cancel.

## Capability matrix

| Capability | Status |
| --- | --- |
| List/refresh connected devices | IMPLEMENTED |
| Device properties, battery, storage, CPU, memory, display | IMPLEMENTED |
| Live device monitor | IMPLEMENTED |
| Wireless connect / pair / disconnect | IMPLEMENTED |
| Start/kill adb server, reconnect, tcpip | IMPLEMENTED |
| Gradle build / assemble | IMPLEMENTED |
| Install / uninstall / launch / force-stop | IMPLEMENTED |
| Logcat (snapshot) | IMPLEMENTED |
| File push/pull/sync | IMPLEMENTED |
| On-device shell (real PTY) | IMPLEMENTED |
| Screen mirroring (scrcpy) | IMPLEMENTED (external tool) |
| Start/stop emulator / AVD creation | PLANNED |
| Live logcat streaming | PLANNED |
| Debugger (JDWP/LLDB) | NOT IMPLEMENTED |

## Implication for product positioning

MervCode has a real Android build/deploy loop (build → install → launch) and
first-class ADB tooling, but it is not Android Studio: there is no debugger, AVD
lifecycle, NDK, or release/AAB pipeline. See
[`../ANDROID/README.md`](../ANDROID/README.md) for the product-level assessment.
