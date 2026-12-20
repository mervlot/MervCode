# Gradle Integration

Gradle is MervCode's build system for JVM projects. There are two distinct
roles, and they are deliberately separate:

1. **Language intelligence** — JDTLS's embedded Buildship and the Kotlin LSP's
   own Gradle importer talk to Gradle through the official Tooling API. They
   decide source sets, dependencies and compile errors.
2. **Actions** — `gradle.go` runs build/test/clean/sync/tasks, streams output,
   supports cancellation and offline mode, installs a managed distribution, and
   turns failures into actionable messages.

MervCode does **not** implement a Tooling API client, does not replace the
project's Gradle, and never rewrites build scripts.

## Supported project features

| Feature | Status |
| --- | --- |
| `build.gradle`, `build.gradle.kts` | ✅ |
| `settings.gradle`, `settings.gradle.kts` | ✅ |
| `gradle.properties` (incl. `org.gradle.java.home`) | ✅ |
| `libs.versions.toml` (version catalog) | ✅ via Gradle import |
| Gradle wrapper (`gradlew`, `gradlew.bat`) | ✅ preferred |
| Multi-module builds | ✅ modules listed, tasks run per task name |
| `includeBuild` (composite builds) | ✅ via Gradle; module tree shows includes |
| Variants / source sets | ✅ via Gradle import (JDTLS/Kotlin LSP) |
| Task listing | ✅ parsed from `gradle tasks --all` |
| Dependency resolution | ✅ via Gradle import; failures surfaced |
| Refresh / re-import | ✅ **Sync** runs `gradle projects`; language servers re-import on restart |
| Offline mode | ✅ `--offline` when enabled |
| Build / test output | ✅ streamed as `gradle:output`, final `gradle:done` |
| Cancellation | ✅ single active run, `GradleCancel` |
| Managed install | ✅ verifies SHA-256 |

## Gradle selection order

`detectGradle` chooses, in order:

1. **Project wrapper** — `gradlew`/`gradlew.bat` in the project root. Always
   wins; MervCode never substitutes a different Gradle for a wrapper project.
2. **Configured `GradlePath`** in `MervCode/jvm.json` (only if it exists).
3. **MervCode-managed install** — newest version under
   `~/.local/share/MervCode/gradle/gradle-<version>`.
4. **`gradle` on PATH**.
5. If none apply, `Available=false` with a message telling the user to add a
   wrapper, configure Gradle, or install the managed distribution.

`GradleStatus.Source` is one of `wrapper | configured | managed | PATH`, shown
in the panel so the choice is never ambiguous.

## Managed installation

The **Java & Kotlin** panel's Gradle section exposes **Install managed Gradle**
with an optional version input (default `9.9.4`). It is usable without an open
project; after installation the panel refreshes the environment and Gradle status,
and progress messages render from `gradle:installProgress`. Running tasks still
requires an open project.

`GradleInstall(version)`:

1. Validates the version (`^[0-9]+\.[0-9]+(\.[0-9]+)?$`).
2. Downloads from `https://downloads.gradle.org/distributions/...` first, with
   `https://services.gradle.org/distributions/...` as fallback. (The direct CDN
   avoids a redirect that some proxies truncate.)
3. Fetches the published `.sha256` checksum and verifies the archive.
4. Extracts into `~/.local/share/MervCode/gradle/gradle-<version>` and clears
   the version cache.
5. Emits `gradle:installProgress` events (`downloading`, `verifying`,
   `extracting`, `done`).

It never installs over a project wrapper and never replaces a configured Gradle.

## Running tasks

`runGradle` enforces:

- **One run at a time.** A second request returns
  `"a Gradle task is already running"` instead of spawning a duplicate daemon.
- **Project root working directory.**
- **Computed environment** (`gradleEnvForProject`):
  - `JAVA_HOME` and `PATH` from the resolved/project JDK.
  - `GRADLE_USER_HOME` when configured.
  - `ANDROID_HOME`/`ANDROID_SDK_ROOT` for Android projects (without overriding
    explicit user values).
  - Existing `GRADLE_OPTS`/`JAVA_TOOL_OPTIONS` are preserved.
- **`--console=plain`** for parseable output.
- **`--offline`** when offline is enabled.
- **Streaming** to `gradle:output` and a final `gradle:done`.
- **Timeout** and **cancellation**.

Task names are validated against `^[A-Za-z0-9_:.-]+$` before being passed to
the process, and an empty task list falls back to `build` or `test`.

## Error classification

`classifyGradleOutput` maps common failure text to a `GradleError` with a hint:

| Kind | Trigger examples | Hint |
| --- | --- | --- |
| `gradle-version` | `Unsupported class file major version`, runtime too new/old | Update the wrapper or choose a compatible JDK |
| `jdk` | `No matching toolchains found`, `JDK '...' not found` | Install the JDK, set `JAVA_HOME`, pin `org.gradle.java.home` |
| `dependency` | `Could not resolve all files...` | Check repositories; enable offline/mirror |
| `network` | `Could not get ...`, timeouts, `UnknownHost`, SSL | Check connectivity/proxy; use offline |
| `build-script` | `Script compilation error`, `Unresolved reference` | Fix the build script |
| `task` | Any other failure with non-zero exit | Read the task output |
| `timeout` | Exceeded timeout | Network blocked? Retry offline |
| `cancelled` | User cancelled | — |

## Project model for the panel

`discoverGradleModules` parses `settings.gradle(.kts)` statically (no build
execution) and lists `include(":app", ":lib:core")` as `:app`, `:lib:core`.
The root project is always `:`. `GradleInfo` also reports the build and settings
files and the resolved Gradle version (cached per command path).

**Sync** is the action equivalent of "reload project": it runs
`gradle projects` and appends the statically discovered module list. The real
import is performed by the language server; Sync exists to surface sync failures
in the action UI.

## Android Gradle Plugin

AGP projects are detected through `ANDROID_HOME` and the Android panel. Plain
Gradle actions work (build/test/clean/tasks). AGP's variant model is complex and
is treated as experimental for language intelligence: JDTLS and the Kotlin LSP
may not expose every variant-specific source set or Compose feature. This is
documented rather than guessed at.

## Offline mode

The `Offline` flag is stored in `MervCode/jvm.json` and passed as `--offline`.
It is intended for environments where dependencies are already cached. It does
not affect KPM (which has its own `KPMOffline` flag).

## Verified behaviour (this environment)

- Managed Gradle 9.9.4 downloaded from `downloads.gradle.org`, SHA-256
  `b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b`
  matched, archive extracted, `gradle --version` reported 9.9.4.
- `testdata/jvm/java-app`: `gradle --no-daemon build` → `BUILD SUCCESSFUL`
  (compile, jar, JUnit test).
- `testdata/jvm/kotlin-app`: Kotlin 2.5.0 plugin resolved, `build` →
  `BUILD SUCCESSFUL` (compileKotlin, compileTestKotlin, test).
- `testdata/jvm/multi-module`: mixed Java/Kotlin multi-module build —
  `BUILD SUCCESSFUL` in 3m31s (`:lib:compileJava`, `:app:compileKotlin`,
  `:app:compileJava`, `:lib:test`, `:app:test`).

## Limits

- A project with no wrapper and no reachable distribution cannot build; the
  panel reports the exact reason.
- Sync does not force a language-server re-import in place; restarting the
  server (LSP Inspector → Restart) performs a full re-import.
- Gradle daemons are managed by Gradle, not MervCode. MervCode only prevents
  *its own* duplicate runs.
- Very old Gradle versions may not run on a modern JDK; the `gradle-version`
  classifier reports this.
