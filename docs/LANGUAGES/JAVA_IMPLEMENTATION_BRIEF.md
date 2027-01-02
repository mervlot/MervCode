# Java Implementation Brief (MervCode)

Concise but complete technical summary of how Java support works in MervCode, for review/debugging.

## Goal

Provide real Java IDE features (syntax, IntelliSense, navigation, diagnostics, formatting, lint, build/run) in a Wails desktop app (Go backend + React/Monaco frontend), without VS Code/IntelliJ extensions.

## Tech / components

- **Editor/UI**: Monaco Editor (React/TS).
- **LSP transport**: custom WebSocket bridge in Go (`lsp_bridge.go`) — browser/Monaco cannot speak stdio. Bridge spawns language server process and converts JSON-RPC over stdio <-> WebSocket messages.
- **Java language server**: **Eclipse JDT LS (JDTLS)**, bundled at `runtime/java/jdtls/` (Equinox launcher + plugins + config). Official server; project import uses JDTLS embedded Buildship (Gradle Tooling API) and m2e (Maven).
- **JDK runtime**: system/discovered JDK (or configured). Used both to run JDTLS and as project runtime. JDK != JRE.
- **Build tool integration**: Gradle CLI integration in `gradle.go` (actions/output/errors). Gradle import for language intelligence is done by JDTLS (Buildship), not a custom Tooling API client.
- **Formatter**: google-java-format (bundled jar, `runtime/java/google-java-format/...jar`) run as `java -jar ... -` (stdin/stdout). `google_java_format.go`.
- **Linter**: Checkstyle (bundled jar) run against file on disk; XML parsed to diagnostics. `checkstyle.go`.
- **Project metadata bridge (KPM only)**: `kpm_lsp.go` generates marked `.project`/`.classpath` and (optionally) `build.gradle.kts`/`settings.gradle.kts` for KPM projects so JDTLS can see source roots/libs. Never overwrites hand-written Gradle/Maven build files.

## Key files

Backend (Go):
- `toolchain.go` — registers `java` toolchain (LSP/formatter/linter/markers/install hints). `GetLanguageProfile(lang, root)` returns markers, project-aware initialization options, and the Java workspace settings map to the frontend.
- `jdtls.go` — resolves JDTLS bundle/config/launcher; builds Java command; per-project `-data` workspace dir (`~/.cache/MervCode/jdtls-workspaces/<hash>`); `jdtlsJavaSettings(root)` (Gradle/Maven import, runtimes, completion, etc.) feeds both `initializationOptions.settings.java` and the `settings` map used for `workspace/didChangeConfiguration`.
- `jdk.go` — JDK discovery/validation (`JAVA_HOME`, PATH, common dirs, configured path), JDK ranking (`jdkRunRank`, prefers 17–25 for JDTLS), project JDK from `gradle.properties` `org.gradle.java.home`, env merge (`mergeEnv` replaces JAVA_HOME/PATH), persisted config `MervCode/jvm.json`.
- `lsp_bridge.go` — WebSocket server + session token; spawns LSP server (`Resolve` or command), pipes stdio <-> WS, tracks running servers.
- `workspace.go` — resolves nearest project root by markers.
- `gradle.go` — Gradle status/run/install/cancel/output/error classification (wrapper first).
- `google_java_format.go`, `checkstyle.go` — formatter/linter resolvers.
- `kpm_lsp.go` — KPM -> Eclipse/Gradle metadata for JDTLS/Kotlin LSP interop.

Frontend (TS/React):
- `frontend/src/editor/lsp/transport.ts` — WebSocket JSON-RPC transport.
- `frontend/src/editor/lsp/connection.ts` — LSP client: initialize/initialized, request routing, capabilities, diagnostics, server requests, cancellation.
- `frontend/src/editor/lsp/connectionRegistry.ts` — one `LSPConnection` per `(language, resolved project root)`; idle dispose.
- `frontend/src/editor/lsp/providers.ts` — Monaco providers (hover, completion+resolve, signature help, definition/declaration/typeDef/impl, references, highlights, symbols, code actions+resolve, rename, format range, folding, semantic tokens, inlay hints). Routes by owning document connection.
- `frontend/src/editor/lsp/documentSync.ts` — open/change/close sync.
- `frontend/src/editor/monaco/languages/java.ts` — Java language module; opens LSP for active model, registers formatter/linter hooks.
- `frontend/src/editor/detectLang.ts` — `.java` -> `java`.
- `frontend/src/components/editor/JvmPanel.tsx` — JDK/Gradle/KPM status and actions.

## Runtime flow (Java file open)

1. User opens `.java` file (`detectLang.ts` => Monaco language `java`).
2. `Editor.tsx` mounts active model and language module (`java.ts`) calls `openLSPDocument(...)`.
3. `connectionRegistry` resolves project root via backend `ResolveProjectRoot` (markers: `pom.xml`, `build.gradle*`, `settings.gradle*`, `kpm.json`, etc.). Gets/creates connection for `java::<root>`.
4. Frontend fetches `GetLanguageProfile("java", root)` (markers + dynamic JDTLS initialization options and the Java workspace settings map).
5. Backend `CreateLSPSession` creates one-shot WS session token. Frontend connects WS.
6. `lsp_bridge.go` resolves toolchain `java` -> `ResolveJDTLS(ctx, root)`.
7. `ResolveJDTLS` selects JDK (`resolveJDKForProject`), finds bundled JDTLS launcher jar + config dir, creates per-project workspace `-data` dir, returns:
   - command: `<jdk>/bin/java`
   - args: `-Declipse.application=org.eclipse.jdt.ls.core.id1 -Dosgi.bundles.defaultStartLevel=4 -Declipse.product=org.eclipse.jdt.ls.core.product -Dlog.level=WARNING -Xmx1G --add-modules=ALL-SYSTEM --add-opens ... -jar <plugins>/org.eclipse.equinox.launcher_*.jar -configuration <config_*> -data <workspace>`
   - env: `JAVA_HOME`, PATH prefixed with JDK bin, optional `GRADLE_OPTS -Dorg.gradle.java.home=...`
8. Bridge spawns JDTLS stdio process; frontend sends LSP `initialize` (rootUri/workspaceFolders/capabilities + `initializationOptions.settings.java`) then `initialized` and `workspace/didChangeConfiguration` with `{settings: {java: ...}}`.
9. `documentSync` sends `didOpen` with Java text; JDTLS imports project (Gradle Buildship / Maven / Eclipse metadata).
10. Diagnostics come via `publishDiagnostics` -> Monaco markers. Hover/completion/definition/etc. requests are routed through providers to the document’s connection.

## JDK selection (important)

`jdk.go`:
- Candidate sources: configured `JDKPath`, project `org.gradle.java.home` (from `gradle.properties`), `JAVA_HOME`, `java` on PATH, common install dirs (`/usr/lib/jvm`, `~/.jdks`, SDKMAN, macOS/Windows locations), MervCode-managed dirs.
- Valid JDK must have `bin/java` and (`javac` or `jmods`/`release`).
- `detectJavaMajor()` reads `release` file or parses `java -version`.
- `jdkRunRank()` prefers majors 17-25 for JDTLS, then 11, then newer, then 8. (Prevents picking too-old JDK.)
- Selection: project `org.gradle.java.home` > config JDKPath > JAVA_HOME > PATH > discovered best.
- `mergeEnv()` replaces existing `JAVA_HOME`/`PATH` entries (avoids duplicate env key issues).

## Launching JDTLS

`ResolveJDTLS` (`jdtls.go`) mirrors the official `jdtls` launcher
(`org.eclipse.jdt.ls.product/scripts/jdtls.py`):

- `-Declipse.application=org.eclipse.jdt.ls.core.id1`, `-Dosgi.bundles.defaultStartLevel=4`,
  `-Declipse.product=org.eclipse.jdt.ls.core.product`, `-Dlog.level=WARNING`
- `-Dosgi.checkConfiguration=true`, `-Dosgi.sharedConfiguration.area=<bundled config_<platform>>`,
  `-Dosgi.sharedConfiguration.area.readOnly=true`, `-Dosgi.configuration.cascaded=true`
- `-Xms1G -Xmx1G`, `--add-modules=ALL-SYSTEM`, `--add-opens java.base/java.util=ALL-UNNAMED`,
  `--add-opens java.base/java.lang=ALL-UNNAMED` - all before `-jar`
- `-Djdk.xml.maxGeneralEntitySizeLimit=0 -Djdk.xml.totalEntitySizeLimit=0` when the
  server runs on JDK 24+ (otherwise large Maven POMs fail with "DOCTYPE is disallowed")
- `-jar <plugins>/org.eclipse.equinox.launcher_*.jar`, `-data <per-project workspace>`

The bundled `config_<platform>` is passed as a **read-only shared configuration
area**, never as `-configuration`: with `-configuration` JDTLS writes its own
state into that directory, which fails on a read-only install (an installed app
bundle) and can leave a half-written `config.ini` for the next launch.

**The server JDK is not the project JDK.** JDTLS 1.44+ needs Java 21 to run, and
recent bundles declare `JavaSE-25` in their manifests (the failure is
`Application org.eclipse.jdt.ls.core.id1 could not be found in the registry`,
exit 13, during OSGi resolution). `jdtlsMinJava` reads the highest
`Bundle-RequiredExecutionEnvironment` / `osgi.ee` requirement out of
`plugins/*.jar` (cached per runtime dir), and `resolveJDTLSRunJDK` picks the
first installed JDK that satisfies it, in `jdkCandidates` order (configured,
`JAVA_HOME`, `PATH`, then discovered). A project can still compile against 17;
the server just needs its own JDK. When nothing qualifies the error names the
requirement and the JDKs that were found, instead of "java is not installed".

## Eclipse project model for folders without a build file

JDTLS understands Maven, Gradle and Eclipse metadata. A folder with none of
them becomes an *invisible project*: no source folders, no output folder, no
classpath beyond the default project - which reads as "the language server is
half broken". MervCode's Java/Kotlin demos ship without a build file on purpose
(no network round trip before the first completion), so `lsp_bridge.go` calls
`ensureJVMEclipseProjectModel` (`jvm_project_model.go`) before starting the
server: for a registered MervCode Java/Kotlin project with no `pom.xml` /
`build.gradle*` / `.project`, it writes `.project` (java nature + `javabuilder`)
and `.classpath` (`src/main/java`, `src/main/kotlin`, ... or `.` for the
default-package demos, the JRE container, and `build/classes/java/main` as
output). Generated files carry a header, are never rewritten when unchanged, and
a hand-written `.project` or an authoritative build file is never touched.

## JDTLS Java settings (current)

`jdtlsJavaSettings(projectRoot)` builds one map, returned to the frontend both
nested as `initializationOptions.settings.java` (for `initialize`) and bare as
`settings` (for `workspace/didChangeConfiguration` as `{settings: {java: ...}}`
and for `workspace/configuration` answers):

- `import.gradle.enabled=true`, `import.gradle.wrapper.enabled=true`
- `import.maven.enabled=true`
- `configuration.updateBuildConfiguration="interactive"` (do not silently rewrite build files)
- `autobuild.enabled=true`
- `errors.incompleteClasspath.severity="ignore"`: a folder with no `pom.xml` /
  `build.gradle` has no classpath by definition, and JDTLS otherwise marks the
  file "Classpath is incomplete. Only syntax errors will be reported" - a
  warning about the project model, not about the code. The default is `warning`
  (a yellow line with nothing to act on), so it is muted.
- completion/signatureHelp/references/contentProvider settings
- selected JDK runtime injected as `configuration.runtimes=[{name:"JavaSE-<major>", path:<home>, default:true}]`
- `import.gradle.java.home=<selected jdk>` when known

The JDK comes from `resolveJDKForProject(projectRoot)`, the same function
`ResolveJDTLS` uses to launch the server, so the runtime JDTLS compiles against
matches the JDK it runs on. This avoids wrong default compliance (e.g. Java
1.5/1.8 causing false `var` diagnostics) and makes Gradle import use the
intended JDK.

## Formatting / linting / build

- Format: Monaco format request -> language module -> `FormatDocument("java", path, content)` -> `google-java-format` jar via selected Java. Full-doc formatting is owned by formatter, not LSP full-doc provider.
- Lint: Checkstyle on the saved file (`LintDocument` -> `checkstyle.go`), markers
  mapped to Monaco. It runs MervCode's own rule set
  (`mervcodeCheckstyleConfig`, written to
  `<user cache>/MervCode/checkstyle/mervcode_checks.xml` and passed with `-c`),
  not Google's `google_checks.xml`: correctness checks only (unused imports,
  missing `break`/`default`, `equals`/`hashCode`, empty statements, `==` on
  strings, ...). Javadoc, indentation, whitespace, naming and line length are
  left to `google-java-format`, so a fresh file is not yellow for reasons the
  author cannot act on.
- Build/test: `JvmPanel` calls `GradleInfo/GradleRun/GradleTaskList/GradleInstall/GradleCancel` in `gradle.go`; prefers project wrapper; streams output.

## KPM Java projects (no Gradle/Maven)

If project has `kpm.json`/`kpm.lock` and no authoritative Gradle/Maven build:
- `ensureKPMJVMProjectModel()` (`kpm_lsp.go`) generates:
  - `.project` (Eclipse nature)
  - `.classpath` (src/main/java, src/main/kotlin, resources, test roots, JRE container, every `libs/**/*.jar`, output `build/classes/java/main`)
  - `build.gradle.kts` / `settings.gradle.kts` marked generated (for Kotlin LSP / Gradle-aware tools)
- Files are marked “Generated by MervCode for KPM LSP interoperability…” and regenerated only when marked.
- This gives JDTLS classpath/source roots for KPM dependencies.

## Known issues / debug points

- **Wrong compliance / yellow `var` warnings**: usually JDTLS project config missing/defaulted; check init options include runtime, and project was imported with correct JDK.
- **"Classpath is incomplete" warning**: muted by `errors.incompleteClasspath.severity="ignore"`; it only means the folder has no build file, so there is nothing to fix. Adding a `pom.xml`/`build.gradle` gives JDTLS a real project model.
- **No hover/completion**: server still importing, wrong root, classpath missing, or request timeout/cancel. Check `logs/lsp.log`, LSP Inspector, and JDTLS `-data` workspace.
- **Stale JDTLS state**: delete `~/.cache/MervCode/jdtls-workspaces/<project-hash>`.
- **KPM projects**: ensure `.classpath` contains jars and source roots; JDTLS may import as Eclipse project; Buildship may also see generated build.gradle.kts.
- **Standalone `.java` (no build file)**: limited project model; JDTLS default project behavior depends on settings/runtime.
- **Gradle/JDK mismatch**: shown by Gradle error classifier (`jdk`, `gradle-version`, `dependency`, `network`).

## Useful validation

```sh
GOTOOLCHAIN=local go build ./...
GOTOOLCHAIN=local go test ./...
MERVCODE_JVM_LSP_INTEGRATION=1 GOTOOLCHAIN=local go test -run TestJVM_LSPHandshake_JDTLS -v .
pnpm --dir frontend run typecheck
```

Logs: `logs/lsp.log`, `logs/frontend.log`, `logs/backend.log`.
