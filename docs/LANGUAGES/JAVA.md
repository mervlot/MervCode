# Java Support

MervCode uses the official **Eclipse JDT Language Server (JDTLS)** for Java
language intelligence. JDTLS is bundled under `runtime/java/jdtls`; no VS Code
extension, private protocol, or external `jdtls` wrapper is required.

## What is provided

| Feature | Implementation |
| --- | --- |
| Syntax highlighting | Monaco built-in Java grammar (`monaco/setup.ts`) |
| IntelliSense | JDTLS over the generic LSP bridge |
| Hover, completion + resolve | `frontend/src/editor/lsp/providers.ts` |
| Signature help | yes |
| Definition / declaration / type definition / implementation | yes |
| References, document highlights | yes |
| Document symbols, folding | yes |
| Code actions + resolve, rename + prepareRename | yes |
| Semantic tokens, inlay hints | yes |
| Range formatting | yes (LSP) |
| Full-document formatting | google-java-format via `google_java_format.go` |
| Lint | Checkstyle via `checkstyle.go` (last-saved file, XML output) |
| Build / test / clean / sync / tasks | Gradle integration (`gradle.go`) |
| Maven projects | JDTLS embedded m2e |
| KPM projects | generated Eclipse classpath (see `KPM_ARCHITECTURE.md`) |

JDTLS's own embedded **Buildship** importer talks to Gradle through the official
Gradle Tooling API. That is what makes completion resolve real dependencies,
source sets and compile errors. MervCode does not reimplement a Tooling API
client for language intelligence.

## JDK selection

The JDK that *runs* JDTLS is selected by `jdk.go`:

1. `org.gradle.java.home` from the project's `gradle.properties` (root project
   only, matching Gradle).
2. `JDKPath` in `MervCode/jvm.json` (Settings → Java & Kotlin).
3. `JAVA_HOME`.
4. `java` on PATH.
5. Discovered installations:
   - Linux: `/usr/lib/jvm`, `/usr/lib64/jvm`, `/usr/java`, `/opt/java`,
     `/opt/jdk`, `~/.jdks`, `~/.sdkman/candidates/java`, `~/java`,
     `~/.local/share/MervCode/jdks`.
   - macOS: `/Library/Java/JavaVirtualMachines`,
     `~/Library/Java/JavaVirtualMachines`, `~/.jdks`, `.jdk/Contents/Home`.
   - Windows: `Program Files` Java/Adoptium/Microsoft/Zulu/BellSoft/Corretto/
     Semeru, `%LOCALAPPDATA%\Programs\...`, `~/.jdks`.

Candidates are deduplicated by real path. `jdkRunRank` prefers majors 17–25
(the range bundled JDTLS is tested against), then 11, then newer majors, then
Java 8 and unknown. A JDK older than 17 is used only if nothing better exists,
and a warning is logged.

The **project** JDK is separate: Gradle resolves it from the project's own
configuration. MervCode passes the resolved `JAVA_HOME` to child processes but
does not rewrite `org.gradle.java.home` or toolchain blocks.

`mergeEnv` replaces `JAVA_HOME`/`PATH` keys instead of appending duplicates,
because POSIX `getenv` returns the first match and the UI process environment may
already contain an unrelated `JAVA_HOME`.

## Launch

`ResolveJDTLS` starts the Equinox launcher directly:

```
<jdk>/bin/java \
  -Declipse.application=org.eclipse.jdt.ls.core.id1 \
  -Dosgi.bundles.defaultStartLevel=4 \
  -Declipse.product=org.eclipse.jdt.ls.core.product \
  -Dlog.level=WARNING -Xmx1G --add-modules=ALL-SYSTEM \
  --add-opens java.base/java.util=ALL-UNNAMED \
  --add-opens java.base/java.lang=ALL-UNNAMED \
  -jar <plugins>/org.eclipse.equinox.launcher_*.jar \
  -configuration <jdtls>/config_<platform> \
  -data <cache>/MervCode/jdtls-workspaces/<project hash>
```

- The per-project `-data` workspace is stable across restarts, so the index is
  reused instead of rebuilt.
- If the bundled runtime is missing, a `jdtls` launcher on PATH is used.
- `jdtlsJavaSettings(root)` enables Gradle import (with the project
  wrapper) and Maven import, and sets
  `java.configuration.updateBuildConfiguration = "interactive"` so MervCode
  never silently rewrites a user's build file. The same map is sent during
  `initialize` (nested under `initializationOptions.settings.java`) and via
  `workspace/didChangeConfiguration` (`{settings: {java: ...}}`).

## Formatting and linting

- **google-java-format** is launched as
  `java -jar <bundled google-java-format jar>` with stdin. Full-document
  formatting is owned by the language module; LSP full-document formatting is
  deliberately not registered (see `LANGUAGE_ARCHITECTURE.md`).
- **Checkstyle** has no stdin mode, so it lints the file's last-saved contents.
  It uses a bundled Checkstyle jar/classpath and reports XML findings as Monaco
  markers. Because every run starts a JVM (3-7 s), Java registers its linter
  with `onSaveOnly`: markers refresh once on attach and after each save, not on
  every edit against stale disk content. It is best-effort: a missing Checkstyle
  installation disables lint without breaking the editor.

## Creating and opening a Java project

1. Create a Gradle project (`settings.gradle.kts`, `build.gradle.kts`,
   `src/main/java/...`, `src/test/java/...`). A checked-in fixture is
   `testdata/jvm/java-app`.
2. Open the folder in MervCode (`File → Open Folder`).
3. Open a `.java` file. JDTLS starts on first use; the first import can take
   tens of seconds on a cold Gradle cache.
4. Check **Java & Kotlin** in the activity bar:
   - JDK section shows the resolved JDK, detected JDKs, and JDTLS/Kotlin LSP
     availability. The preferred JDK dropdown persists `JDKPath`.
   - Kotlin section reports component status and accepts a Kotlin LSP override.
   - Gradle section shows the command (`wrapper` preferred), modules and tasks,
     and offers **Install managed Gradle** even before a folder is open.
   - KPM section shows project manifest/tasks and actions.
5. Use **Build**, **Test**, **Sync**, **Clean**, or a task from the list.
6. No JDK? Install one (Adoptium or your package manager), pick it in the JDK
   section, or use the prompt's hint. JDTLS needs Java 17+.

MervCode does not auto-download a JDK. If the JDK is missing, `ToolchainPrompt`
reports the language runtime as missing with the Adoptium URL and points at the
Java & Kotlin panel; bundled JDTLS/google-java-format/Checkstyle states are
reported with manual hints. Changing the JDK or Kotlin LSP override invalidates
the Kotlin environment cache and refreshes the panel.

## Known limits

- JDTLS is a large process; first import on a cold cache can exceed 60 s. JVM
  requests use a 60 s timeout (`SLOW_SERVER_LANGS`).
- Annotation processing and some advanced JDT features are not surfaced as
  dedicated UI, but diagnostics/code actions work through LSP.
- Checkstyle is disabled unless a bundle/installation is available.
- Android Gradle Plugin projects work for plain Java intelligence but AGP's
  variant model is experimental; see `KOTLIN.md` and `GRADLE.md`.
