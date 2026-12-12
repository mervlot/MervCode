# Java / Kotlin Audit

This document records what was broken, what was implemented, and what was
actually verified. Results are labelled:

- **test** — covered by a Go test that was executed.
- **build** — a real external build was executed.
- **inspection** — verified by reading the code path; no automated test.
- **blocked** — could not be verified in this environment (reason given).

Nothing here is inferred from a mock. Where a language server was started, it
was a real process with a real `initialize` handshake.

## What was broken

1. **Java and Kotlin were disabled in the toolchain registry.** `toolchain.go`
   had no active `java`/`kotlin` entries, so no LSP, formatter or linter could
   be resolved even though the bundles existed under `runtime/`.
2. **No LSP provider expansion.** The frontend only registered a subset of
   providers, so even a connected JVM server could not deliver signature help,
   type definition, implementation, document highlights, semantic tokens, inlay
   hints, code actions or rename.
3. **No JDK/project model layer.** There was no discovery of installed JDKs, no
   `JAVA_HOME` handling, no `org.gradle.java.home` precedence, and child
   processes could inherit a stale `JAVA_HOME` from the GUI environment.
4. **No Gradle action layer.** There was no way to select `./gradlew`, run
   build/test/clean/sync/tasks, cancel, stream output, or classify failures.
5. **No Kotlin server launcher.** The JetBrains `kotlin-server` distribution had
   no resolver, no per-project system path, and no bundled-JBR handling.
6. **KPM had no IDE integration.** KPM projects had no language-server metadata
   and `KPMTasks` treated a missing `kpm.run` as an error.
7. **JDTLS/Kotlin workspace state was not isolated per project**, so indexes
   could be shared or lost across restarts.

## What was implemented

| Area | Files |
| --- | --- |
| JDK discovery, selection, config | `jdk.go` |
| JDTLS launcher + init options | `jdtls.go` |
| Kotlin LSP + JBR + ktfmt/ktlint | `kotlin.go`, `ktfmt.go`, `ktlint.go` |
| Gradle actions/install/errors | `gradle.go` |
| KPM bindings | `kpm.go`, `kpm_lsp.go` |
| Registry entries | `toolchain.go` |
| LSP protocol expansion | `frontend/src/editor/lsp/{protocol,capabilities,connection,semanticTokens,providers}.ts` |
| Sidebar panel | `frontend/src/components/editor/JvmPanel.tsx` |
| Tests + fixtures | `jvm_tools_test.go`, `jvm_fixtures_test.go`, `jvm_lsp_integration_test.go`, `testdata/jvm/*` |
| Docs | `docs/LANGUAGES/*`, `docs/KPM/*` |

## Acceptance matrix

### JAVA-01..10

| ID | Check | How | Result |
| --- | --- | --- | --- |
| JAVA-01 | `.java` maps to Monaco `java` and the `java` toolchain | inspection (`detectLang.ts`, `toolchain.go`) | PASS |
| JAVA-02 | Bundled JDTLS launcher resolves (Equinox jar + config dir) | inspection (`jdtls.go`) | PASS |
| JAVA-03 | JDTLS starts and answers `initialize` | test `TestJVM_LSPHandshake_JDTLS` (env-gated) | PASS (11.3 s, 26 capability keys) |
| JAVA-04 | JDK major parsing and run ranking (17–25 preferred) | test `TestParseJavaMajor`, `TestJDKRunRankPrefersSupportedRange` | PASS |
| JAVA-05 | `org.gradle.java.home` parsed and preferred | test `TestGradleJavaHomeFromProperties` | PASS |
| JAVA-06 | Child env replaces `JAVA_HOME` (no duplicate keys) | test `TestMergeEnvReplacesExistingKey` | PASS |
| JAVA-07 | google-java-format jar bundled and resolvable | inspection + `runtime/java/google-java-format/...-all-deps.jar` present | PASS |
| JAVA-08 | Checkstyle jar bundled; lint degrades gracefully if absent | inspection + `runtime/java/checkstyle/...-all.jar` present | PASS |
| JAVA-09 | A Java Gradle project builds and tests | build `testdata/jvm/java-app` | PASS (`BUILD SUCCESSFUL`, `:test` executed) |
| JAVA-10 | `JVMConfig` round-trips and is persisted with `0600` | test `TestJVMConfigRoundTrip` | PASS |

### KOTLIN-01..10

| ID | Check | How | Result |
| --- | --- | --- | --- |
| KOTLIN-01 | `.kt`/`.kts` map to Monaco `kotlin` | inspection | PASS |
| KOTLIN-02 | Kotlin distribution entrypoint resolved per platform | test `TestKotlinLSPEntrypoint` | PASS |
| KOTLIN-03 | Bundled JBR detected | test `TestKotlinLSPJBRDetection` | PASS |
| KOTLIN-04 | Per-project system path is stable and unique | test `TestKotlinWorkspaceDirIsStablePerProject` | PASS |
| KOTLIN-05 | Kotlin LSP starts and answers `initialize` | test `TestJVM_LSPHandshake_KotlinLSP` (env-gated) | PASS (19.0 s, 25 capability keys) |
| KOTLIN-06 | ktfmt jar bundled and resolved | inspection | PASS |
| KOTLIN-07 | ktlint JSON parsed into diagnostics | test `TestParseKtlintJSON` | PASS |
| KOTLIN-08 | A Kotlin Gradle project builds and tests | build `testdata/jvm/kotlin-app` | PASS (`BUILD SUCCESSFUL`, Kotlin 2.5.0 plugin) |
| KOTLIN-09 | Mixed Java/Kotlin multi-module build | build `testdata/jvm/multi-module` | PASS (`:lib:compileJava` + `:app:compileKotlin`) |
| KOTLIN-10 | KPM compiles/runs Kotlin + Java together | KPM run in isolated root | PASS (see `KPM_TEST_RESULTS.md`) |

### GRADLE-01..09

| ID | Check | How | Result |
| --- | --- | --- | --- |
| GRADLE-01 | Project wrapper wins over configured/managed/PATH | test `TestGradleWrapperTakesPrecedence` | PASS |
| GRADLE-02 | Configured `GradlePath` used when no wrapper | test `TestGradleConfiguredPathFallback` | PASS |
| GRADLE-03 | MervCode-managed install detected | test `TestGradleManagedInstallDetection` | PASS |
| GRADLE-04 | Multi-module `include(...)` discovery | test `TestDiscoverGradleModulesParsesIncludes`, `TestGradleFixturesAreDetected` | PASS |
| GRADLE-05 | Failure classification (jdk/dependency/network/script/task) | test `TestClassifyGradleOutput` | PASS |
| GRADLE-06 | Managed install verifies SHA-256 | build (Gradle 9.9.4, hash matched) | PASS |
| GRADLE-07 | `java-app` real build | build | PASS |
| GRADLE-08 | `kotlin-app` real build | build | PASS |
| GRADLE-09 | `multi-module` real build | build | PASS |

### KPM-01..09

See `docs/KPM/KPM_TEST_RESULTS.md` for the full log. Summary:

| ID | Check | Result |
| --- | --- | --- |
| KPM-01 | `go vet` + `go test ./...` in `KPM/` | PASS |
| KPM-02 | `init` writes a valid manifest | PASS |
| KPM-03 | `get` creates a lockfile with zero deps | PASS |
| KPM-04 | `add` resolves transitive deps | PASS (4 coords) |
| KPM-05 | `compile` builds Java | PASS |
| KPM-06 | `compile` builds Kotlin + Java mixed | PASS |
| KPM-07 | `run` executes a `kpm.run` task | PASS |
| KPM-08 | `test` runs JUnit 5 | PASS (1 test) |
| KPM-09 | `doctor`/`graph`/`jar`/`why` | PASS |

### TS-01..08

See `docs/LANGUAGES/TYPESCRIPT_REACT.md`.

| ID | Check | Result |
| --- | --- | --- |
| TS-01 | All 8 JS/TS/JSX/TSX extensions detected | PASS (inspection) |
| TS-02 | Four Monaco ids collapse to one backend toolchain | PASS (inspection) |
| TS-03 | One `typescript-language-server` per project root | PASS (inspection) |
| TS-04 | tsserver fallback prevents startup failure | PASS (inspection) |
| TS-05 | Monaco worker validation disabled (no 17004 duplicates) | PASS (inspection) |
| TS-06 | Prettier formats through `FormatDocument` | PASS (inspection) |
| TS-07 | ESLint runner coalesces and clears stale markers | PASS (inspection) |
| TS-08 | Frontend typecheck | PASS (`pnpm --dir frontend run typecheck`) |

### LIFE-01..06

| ID | Check | Result |
| --- | --- | --- |
| LIFE-01 | JDTLS `-data` workspace stable per project | PASS (inspection) |
| LIFE-02 | Kotlin `--system-path` stable per project | PASS (test) |
| LIFE-03 | LSP connection cache keyed by `(language, root)` | PASS (inspection) |
| LIFE-04 | Idle connections disposed after 120 s | PASS (inspection) |
| LIFE-05 | Java & Kotlin panel wired into the activity bar | PASS (inspection + typecheck) |
| LIFE-06 | Documentation present and consistent | PASS |

## Environment constraints

Real language-server handshakes recorded in this environment:

```sh
MERVCODE_JVM_LSP_INTEGRATION=1 GOTOOLCHAIN=local go test -run TestJVM_LSPHandshake -v .
# --- PASS: TestJVM_LSPHandshake_JDTLS (11.26s)
#     jdtls: initialize ok, 26 capability keys
# --- PASS: TestJVM_LSPHandshake_KotlinLSP (19.02s)
#     kotlin-lsp: initialize ok, 25 capability keys
```

These are the only rows above labelled with a real server start; everything
else is either a Go unit test, a real Gradle/KPM build, or inspection.

- No `sudo`, so nothing was installed system-wide. Managed tools live under
  `~/.local/share/MervCode` (`gradle`) and `~/.local/share/merv-tools`
  (`kotlinc`).
- Android SDK extras/NDK downloads from `dl.google.com` were unreliable; there
  is no attached Android device, so Android acceptance is **blocked**.
- No frontend test runner exists (no Vitest/Jest/Playwright), so frontend rows
  above are inspection + `typecheck`, not unit tests. This is a real gap, not a
  passing test.
- Maven Central was reachable during KPM runs; Gradle plugin downloads were slow
  (minutes) but succeeded.
