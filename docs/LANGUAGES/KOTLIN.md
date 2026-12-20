# Kotlin Support

MervCode uses the official **JetBrains Kotlin language server**
(`Kotlin/kotlin-lsp`, built from IntelliJ IDEA's Kotlin plugin) for Kotlin
language intelligence. The distribution is bundled under
`runtime/kotlin/kotlin-lsp-<platform>`.

## What is provided

| Feature | Implementation |
| --- | --- |
| Syntax highlighting (`.kt`, `.kts`) | Monaco Kotlin grammar (`monaco/setup.ts`) |
| IntelliSense | JetBrains Kotlin LSP over the generic LSP bridge |
| Hover, completion + resolve, signature help | yes |
| Definition / declaration / type definition / implementation | yes |
| References, document highlights, symbols, folding | yes |
| Code actions + resolve, rename + prepareRename | yes |
| Semantic tokens, inlay hints | yes |
| Range formatting | yes (LSP) |
| Full-document formatting | ktfmt via `ktfmt.go` |
| Lint | ktlint via `ktlint.go` (JSON output) |
| Build / test / clean / sync / tasks | Gradle integration (`gradle.go`) |
| Mixed Java/Kotlin | Kotlin LSP + JDTLS; Gradle compiles both directions |
| KMP | Gradle import is handled by the Kotlin LSP; see limits |
| Android Gradle Plugin | experimental; see limits |

## Distribution and runtime

`kotlin.go` locates the distribution in this order:

1. `KotlinLSPPath` in `MervCode/jvm.json`.
2. Bundled `runtime/kotlin/kotlin-lsp-<os>-<arch>` (with legacy name
   fallbacks).

Platform directory names are derived from `runtime.GOOS`/`GOARCH`
(`linux-x64`, `macos-x64`, `macos-arm64`, `windows-x64`, …).

`ResolveKotlinLS` launches:

```
<distribution>/bin/intellij-server --stdio --system-path <per-project cache>
```

- The `.sh`/`.cmd` wrapper is run through `sh`/`cmd.exe` when present.
- `--system-path` is a stable per-project cache directory
  (`<user cache>/MervCode/kotlin-lsp-workspaces/<project hash>`), so indexes
  survive restarts and do not collide between projects.
- The server uses its **bundled JBR** when present (`kotlinLSEnv`), otherwise a
  resolved JDK. The shipped build requires Java 25; the bundled JBR matches.
- ktfmt and ktlint also run on the bundled JBR first.

The official server distribution is used as published; MervCode does not patch
it. EULA acceptance is not required for the server tarball (`eulaHash=null` in
the generated workspace settings).

## Gradle project model

The Kotlin LSP imports the Gradle project itself (Gradle Tooling API inside the
server). It understands:

- `build.gradle` / `build.gradle.kts`, `settings.gradle(.kts)`,
  `gradle.properties`, `libs.versions.toml`.
- Multi-module builds and `includeBuild` (composite builds).
- Mixed Java/Kotlin source sets: Kotlin sees Java classes and vice versa.
- Real external dependencies resolved by Gradle.

MervCode's `gradle.go` handles the action side (build/test/clean/sync/tasks,
output, cancellation, error classification) and always prefers the project's
`./gradlew`.

## Side panel and tool status

The **Java & Kotlin** side panel (`JvmPanel.tsx`) includes a Kotlin section driven
by `KotlinEnvironment()`:

- Shows compiler (`kotlinc`), launcher (`kotlin`), stdlib, language server, and
  Java runtime independently with version/path/error/hint.
- Accepts a Kotlin LSP directory override (`KotlinLSPPath` in `MervCode/jvm.json`);
  saving invalidates the Kotlin environment cache.
- Component versions are read from distribution `build.txt` files where
  available, so refreshes do not launch a JVM solely to detect status.

`CheckLanguageTools("kotlin")` treats Kotlin as installed when `kotlinc` or the
bundled Kotlin LSP is available. Missing compiler with an available LSP is shown
as a component warning in the panel, not a blocking language-missing prompt.
MervCode does not auto-download Kotlin components; missing components include
manual install hints in the panel and prompt.

## Formatting and linting

- **ktfmt** is launched as `java -jar <bundled ktfmt jar>` with stdin. Like
  Java, full-document formatting is owned by the language module, not by a
  registered LSP formatting provider.
- **ktlint** runs with JSON output (`--reporter=json`) and is parsed into Monaco
  markers. It is best-effort and disabled if unavailable.

## Constraints and limits

- **Startup cost.** The Kotlin LSP is a large IntelliJ-based process. First
  start and first Gradle import are slow; the frontend uses a 60 s LSP request
  timeout for `kotlin` (`SLOW_SERVER_LANGS`).
- **Gradle sync.** The server imports through Gradle. If Gradle cannot resolve
  dependencies or the JDK, the server reports limited intelligence; the
  **Java & Kotlin → Gradle** panel surfaces the same failure with a hint.
- **Android Gradle Plugin.** AGP has a complex variant model. Basic Kotlin
  intelligence works when Gradle sync succeeds, but AGP-specific features
  (variant-specific source sets, Compose previews, resource linking) are not
  guaranteed. Treat AGP support as experimental.
- **KMP.** Standard JVM targets work through Gradle. Platform-specific source
  sets and expect/actual navigation depend on the server's KMP support and may
  be incomplete. No custom KMP model is implemented by MervCode.
- **Kotlin scripts (`.kts`).** Highlighting and the language server apply, but
  build-script editor features depend on the server's script support.

## Creating and opening a Kotlin project

1. Create a Gradle Kotlin/JVM project, or copy `testdata/jvm/kotlin-app`:

   ```kotlin
   plugins {
       kotlin("jvm") version "2.5.0"
       application
   }
   repositories { mavenCentral() }
   dependencies { testImplementation(kotlin("test")) }
   application { mainClass = "com.example.AppKt" }
   tasks.test { useJUnitPlatform() }
   kotlin { jvmToolchain(21) }
   ```

2. Open the folder in MervCode and open a `.kt` file.
3. The Kotlin LSP starts on first use. Wait for the first Gradle import.
4. Use **Java & Kotlin → Gradle** to build/test; output streams into the panel.
5. For mixed projects, keep Java in `src/main/java` and Kotlin in
   `src/main/kotlin` (the Gradle Kotlin plugin's defaults).

## KPM projects

KPM projects do not have a Gradle model. `kpm_lsp.go` generates a marked
Gradle/Eclipse bridge so both the Kotlin LSP and JDTLS can see `libs/*.jar`.
KPM remains the tool that installs and resolves dependencies; Gradle is only
read-mostly metadata. See `docs/KPM/KPM_ARCHITECTURE.md`.
