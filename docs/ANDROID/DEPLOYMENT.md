# Deployment (Build · Install · Launch)

## Status

**IMPLEMENTED** (build/install/launch pipeline) / **UNVERIFIED** runtime — project
detection, Gradle invocation, APK discovery and the Run workflow are implemented
in `android_project.go` and `BuildSection.tsx`. A real Gradle build was **not**
exercised in the audit environment because Gradle was not installed and no sample
project was built.

> MervCode does **not** implement a debugger. "Run" means **build → install →
> launch**. There is no JDWP/LLDB attach, no breakpoints, no step debugging. Do not
> describe Run as debugging.

## Project detection

`AndroidProject(root)` inspects a workspace without modifying it:

- Finds Gradle modules (`build.gradle` / `build.gradle.kts`) and
  `src/main/AndroidManifest.xml`.
- Prefers a project `gradlew`/`gradlew.bat` wrapper; otherwise a system Gradle
  from config/`PATH`.
- Extracts `applicationId` from Gradle (`applicationId = "…"`), falling back to
  the manifest `package`, and finally to aapt badging of a built APK.
- Lists variants (`debug`, `release`, or detected flavors) and modules.
- Lists APKs found only under `build/outputs/…` (never arbitrary APKs such as
  bundled asset files).
- Reports `notes` for anything ambiguous (multiple modules, missing wrapper,
  missing applicationId, …).

`AndroidProjectInfo` is exposed to the panel; the panel re-scans on demand and
when the workspace root changes.

## Gradle invocation

`gradleInvocation(projectRoot)`:

1. If `gradlew` exists → `<project>/gradlew`.
2. Else the configured `GradlePath`.
3. Else `gradle` on `PATH`.

Builds run with the project root as working directory and the workspace/parent
context preserved. The command is assembled as structured arguments; it is not a
shell string.

## Build

`AndroidBuild(AndroidBuildRequest)`:

- request: `{ root, variant, module }`.
- Runs the variant's assemble task (e.g. `assembleDebug`) with output streamed.
- Emits `android:buildOutput` chunks (`{ runId, chunk }`) for live progress.
- Captures combined stdout/stderr, exit code, duration and discovered APKs.
- Returns `AndroidBuildResult` `{ ok, command, output, exitCode, apks, durationMs,
  runId }`.
- Has a 30-minute context timeout (`adbBuildTimeout`).

Only one build may run at a time. A concurrent request returns
`a Gradle build is already running`.

### Cancellation

`CancelAndroidBuild()` cancels the running Gradle context, if any; it returns an
error when no build is running. The panel shows a **Cancel** button while a build
is in flight. Install/launch phases after a successful build are separate commands
and are not affected by build cancellation.

## Install

`AdbInstall(serial, apk, reinstall, grantPermissions)`:

```text
adb -s <serial> install [-r] [-g] <apk>
```

- `-r` — reinstall/replace.
- `-g` — grant all runtime permissions on install.
- Serial and APK path are validated; the APK must exist.

`AdbInstallMultiple` handles split APKs (`install-multiple`).

## Launch

`AdbStartApp(serial, pkg)` resolves the launcher activity and starts it:

```text
adb -s <serial> shell monkey -p <pkg> -c android.intent.category.LAUNCHER 1
```

`AdbForceStop(serial, pkg)` runs `am force-stop <pkg>`.

## The Run workflow

`AndroidRun(AndroidBuildRequest, serial)` performs the full loop and returns
`AndroidRunResult { ok, steps[], apk, package, serial }`:

1. **Build** the selected variant/module.
2. Pick the built APK (or the one the user selected).
3. **Install** it with `-r`.
4. **Launch** the resolved `applicationId`.
5. Record each step (`name`, `ok`, `output`) for the UI.

From the panel a single **Run** button does build → install → launch for the
selected device and variant. Separate **Build**, **Install APK** and **Launch app**
buttons are available for finer control.

## Repeat loop

The intended loop while developing:

```text
edit → Run (build + install + launch) → inspect logcat / screenshot → repeat
```

- Open device logcat from **Devices → Logcat**.
- Capture screenshots/bugreports from **Devices**.
- Mirror the screen with scrcpy from **Screen mirroring**.
- Open an on-device shell from **Devices → ADB shell**.

## Required tools

| Tool | Role | If missing |
| --- | --- | --- |
| JDK | Gradle runtime | detected from `JAVA_HOME`/`PATH`; guidance shown |
| Android SDK + platform | compile target | configure SDK in **SDK & tools** |
| build-tools | aapt/dx/d8 | installed via SDK Manager |
| Gradle | build | project wrapper preferred; else install Gradle |
| adb | install/launch | SDK `platform-tools` or `PATH` |
| device | install/launch | connect + authorize |

There is no Android Studio dependency; **SDK & tools** reports exactly what is
missing.

## Official references

- Build and run your app: <https://developer.android.com/studio/run>
- Gradle Android plugin: <https://developer.android.com/build>
- `adb install`: <https://developer.android.com/tools/adb#instapp>
- Android applicationId: <https://developer.android.com/studio/build/application-id>

## Known limitations

- **No debugger** (JDWP/LLDB), breakpoints, or hot reload.
- Flavor/variant detection is heuristic; a variant that the parser misses can be
  built manually via a project task in the terminal.
- Only APKs under `build/outputs` are offered; AAB/AAB-based delivery is
  **PLANNED**.
- No automatic signing/release pipeline; release builds require the project's own
  signing config.
- Gradle daemon/resource tuning is left to the project.

## Related

- [`ANDROID_TOOLING.md`](ANDROID_TOOLING.md)
- [`ADB_INTEGRATION.md`](ADB_INTEGRATION.md)
- [`DEVICE_MANAGEMENT.md`](DEVICE_MANAGEMENT.md)
