# Android Tooling

## Status

**IMPLEMENTED** — SDK/toolchain detection, user overrides, platform/build-tool
inventory and missing-tool guidance are implemented in `android.go` and surfaced
by `frontend/src/components/editor/android/ToolsSection.tsx`.

> Environment note: this document describes the code. Runtime verification of a
> full SDK install was done against `~/Android/Sdk` (platform-tools 37.0.3,
> build-tools 36.0.0, platform android-36, cmdline-tools latest, emulator
> 37.3.10). scrcpy and Gradle were **not installed** in that environment, so their
> "not detected" paths are verified while a real mirror/build is **UNVERIFIED**.

## What is detected

`AndroidEnvironment` (`android.go`) reports, when present:

| Field | Source |
| --- | --- |
| `sdkPath`, `sdkSource` | resolved SDK root and how it was found |
| `adbPath`, `adbVersion` | SDK `platform-tools/adb` or `adb` on `PATH` |
| `fastbootPath`, `fastbootVersion` | SDK `platform-tools/fastboot` or `PATH` |
| `emulatorPath`, `emulatorVersion` | SDK `emulator/emulator` or `PATH` |
| `gradlePath`, `gradleVersion` | configured override or `gradle` on `PATH` |
| `javaPath`, `javaVersion` | configured `JAVA_HOME` or `java` on `PATH` |
| `kotlinPath`, `kotlinVersion` | `kotlinc` on `PATH` |
| `scrcpyPath`, `scrcpyVersion` | configured override or `scrcpy` on `PATH` |
| `platforms` | `sdk/platforms/android-*` (`source.properties` API level) |
| `buildTools` | `sdk/build-tools/*` version directories, newest first |
| `cmdlineTools` | `sdk/cmdline-tools/*` |
| `systemImages` | `sdk/system-images/<api>/<tag>/<abi>` |
| `avds` | `~/.android/avd/*.avd` (name only) |
| `tools` | per-tool availability, version, required flag |
| `missing`, `guidance` | actionable install hints |

`AndroidEnvironment` is cached in memory and invalidated by
`RefreshAndroidEnvironment` / `SetAndroidConfig` / `ResetAndroidConfig`.

## SDK resolution policy

Resolution never silently rewrites an existing configuration. The order is:

1. **MervCode config** — `SDKPath` override in `~/.config/MervCode/android.json`.
2. **`ANDROID_HOME`** environment variable.
3. **`ANDROID_SDK_ROOT`** environment variable.
4. **Common install locations** per platform:
   - Linux: `~/Android/Sdk`, `~/android-sdk`, `~/Android/sdk`
   - macOS: `~/Library/Android/sdk`
   - Windows: `%LOCALAPPDATA%\Android\Sdk`
5. **Tools on `PATH`** — `adb`, `sdkmanager` locations are probed as a fallback.

The first candidate that contains a `platform-tools` directory is accepted and
its `Source` string (`config`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `common`,
`PATH`) is reported so the UI can explain the choice.

Environment variables are read only. MervCode **never** edits `ANDROID_HOME`,
`ANDROID_SDK_ROOT`, or the SDK itself. No Android Studio installation is
required.

## User configuration

`SetAndroidConfig` validates and persists a small override file:

```json
{
  "sdkPath": "/home/you/Android/Sdk",
  "scrcpyPath": "/usr/local/bin/scrcpy",
  "gradlePath": "",
  "javaHome": ""
}
```

- Location: `os.UserConfigDir()/MervCode/android.json`
  (e.g. `~/.config/MervCode/android.json` on Linux).
- Permissions: directory `0700`, file `0600`, written atomically via a temp file
  and rename.
- Empty fields clear the override. `ResetAndroidConfig` deletes the file and
  re-detects.
- Paths must exist; `SetAndroidConfig` rejects paths that do not point at an
  existing file/directory.

Bindings (Wails): `AndroidConfig`, `SetAndroidConfig`, `ResetAndroidConfig`,
`AndroidEnvironment`, `RefreshAndroidEnvironment`.

## Guidance

When tools are missing, `guidance` lists install hints rather than failing
silently. Examples:

- **platform-tools** — install via Android Studio SDK Manager or the
  `cmdline-tools` `sdkmanager "platform-tools"`.
- **Gradle** — use a project `gradlew` wrapper, or install Gradle and set its
  path in the panel.
- **scrcpy** — install from the official project releases/package manager.

## Official references

- Android SDK command-line tools: <https://developer.android.com/studio#command-line-tools-only>
- `sdkmanager`: <https://developer.android.com/tools/sdkmanager>
- Platform tools (adb/fastboot): <https://developer.android.com/tools/releases/platform-tools>
- Environment variables: <https://developer.android.com/tools/variables>
- scrcpy: <https://github.com/Genymobile/scrcpy>

## Known limitations

- AVD **creation/boot** is not implemented; only existing AVD directory names
  are listed. Emulator lifecycle is **PLANNED**.
- NDK detection is not implemented.
- Version probes run with short timeouts and are skipped when a binary is
  missing; a hung binary is bounded by `androidProbeTimeout` / `androidVersionTimeout`.

## Related

- [`ADB_INTEGRATION.md`](ADB_INTEGRATION.md)
- [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md)
- [`../DEVELOPMENT/TERMINAL_PROFILES.md`](../DEVELOPMENT/TERMINAL_PROFILES.md)
