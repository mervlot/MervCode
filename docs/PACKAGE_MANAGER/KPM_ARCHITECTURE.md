# KPM Architecture

KPM is a Maven-compatible resolver and build tool for Kotlin/JVM projects. It is a
separate Go module and is not part of the Wails application binary.

## End-to-end flow

```mermaid
flowchart TD
    A[kpm <command>] --> B[internal/cli.Run]
    B --> C[config.Load kpm.json]
    C --> D[repository.BuildSet]
    D --> E[cache.Open ~/.kpm]
    E --> F[downloader.New]
    F --> G[resolver.NewFetcher]
    G --> H[resolver.New]
    H --> I{command}
    I --> J[install/get/sync]
    I --> K[update]
    I --> L[compile]
    I --> M[run tasks]
    I --> N[graph/why/outdated/doctor]
    J --> O[lockfile write]
    K --> O
    L --> P[classpath.Build]
    P --> Q[compiler.CompilerManager]
    Q --> R[javac/kotlinc]
    M --> S[run/parser + run/executor]
```

## Configuration model (`internal/config`)

`Manifest` fields:

- `name`, `group`, `version`, `private`
- `java`, `kotlin` (informational; not enforced)
- `mainClass`, `sourceDir`, `buildDir`, `testDir`
- `dependencies`, `devDependencies`
- `boms`
- `repositories` (id, url, credentials, priority, mirrors)
- `scripts`
- `properties`

`DependencySpec` supports:

- bare string = exact version
- object form: `version`, `scope`, `classifier`, `type`, `optional`, `exclusions`

`ManifestFile` is `kpm.json`.

## Repository set (`internal/repository`)

- Models Maven-layout HTTP repositories.
- Maven Central is the default.
- Supports custom repositories, mirrors, and priority ordering.
- `BuildSet(manifest)` produces the ordered set used by the fetcher.

## Cache (`internal/cache`, `internal/env`)

- Root: `~/.kpm` (or `KPM_HOME`), created on demand.
- Repository cache: `~/.kpm/repository`, artifact layout mirrors `~/.m2/repository`:
  `group/path/artifact/version/file`.
- Metadata cache: `~/.kpm/metadata-cache` (`maven-metadata.xml`, SNAPSHOT TTLs).
- Doubles as a local Maven repository for other tools.
- Metadata cache has separate TTLs; SNAPSHOT metadata uses a short TTL.

## Downloader (`internal/downloader`)

- HTTP client with retries/backoff.
- Process-wide sliding-window rate limiter (`globalLimit`) so concurrent phases
  cannot exceed the request budget.
- `--slow` lowers the rate further.
- `OnRetry` callback for live progress.
- Workers bounded; install concurrency is deliberately low (`installConcurrency = 2`).

## Resolver (`internal/resolver`)

- Fetches POMs, follows parent chains, applies dependency management/BOMs.
- Conflict mediation: nearest definition wins; equal depth broken deterministically.
- Records `Conflict` provenance for `kpm why`.
- `Fetcher` is the single choke point for bytes: caching, checksums, retries, offline.
- Distinguishes connectivity errors from missing artifacts for diagnostics.

## POM parsing (`internal/parser`, `internal/bom`, `internal/version`)

- Parses the Maven POM subset KPM understands.
- Resolves parent inheritance and property interpolation.
- Imports BOMs, including nested BOM imports.
- Maven version comparison is implemented (not semver): qualifier ordering
  (`alpha` < `beta` < `milestone` < `rc` < `snapshot` < release < `sp`) and ranges.

## Metadata (`internal/metadata`, `internal/checksum`)

- Fetches and caches `maven-metadata.xml`.
- Resolves SNAPSHOT versions to timestamped builds.
- Verifies `.sha1`/`.md5`/`.sha256` sidecars when present.

## Lockfile (`internal/lockfile`)

`kpm.lock`:

- `schemaVersion`
- `entries` keyed by `group:artifact::type@version`
- each entry stores group/artifact/version/type/scope/repository/depth

The lock guarantees reproducible installs until `sync`/`update` rewrites it.

## Classpath (`internal/classpath`)

- Builds compile/runtime classpaths from the lock only.
- Never downloads; missing jars produce `MissingJarError` telling the user to
  `kpm install`.
- Scope semantics mirror Maven:
  - compile: compile + provided
  - runtime: compile + runtime

## Project model (`internal/project`)

- Loads `kpm.json` and discovers sources.
- Supported roots (deliberately fixed for now):
  - `src/main/java`, `src/main/kotlin`
  - `src/test/java`, `src/test/kotlin`
  - `src/main/resources`
- Build output: `build/classes`, `build/test-classes`, `build/libs`.
- Installed jars: `./libs` (read-only input to compilation).
- Multi-module/custom source sets are explicitly out of scope.

## Compiler (`internal/compiler`)

- `JavaCompiler`: discovers `javac` via PATH then `JAVA_HOME/bin`.
- `KotlinCompiler`: discovers `kotlinc` via PATH then `KOTLIN_HOME/bin`.
- `CompilerManager` orchestrates mixed projects: Kotlin first, then Java with Kotlin
  output on the classpath.
- Errors include tool output.

## Task runner (`internal/run`)

- Parses `kpm.run` tasks.
- Executes shell lines and `@builtin` actions.
- Detects recursion (`RecursionError`) and unknown builtins.
- Builds allow chaining tasks.

## Diagnostics and logging (`internal/logger`, `internal/cli`)

- Leveled output (`Info`, `Warn`, `Debug`).
- Progress line with `\r`.
- `Diagnostic` objects: title, detail, fixes.
- Commands map errors to actionable diagnostics.

## Tests

Present in:

- `internal/cli` (`test_test.go`)
- `internal/compiler` (compiler + manager tests)
- `internal/project`
- `internal/resolver` (fetch error tests)
- `internal/run/executor`
- `internal/run/parser`

Coverage is unit-level; no end-to-end network resolution suite is present.

## Risks

- Requires Go 1.25.1 (newer than the main app's 1.23.0).
- Requires network for real resolution; no recorded fixtures for full graphs.
- No MervCode integration, so KPM improvements do not affect the IDE today.
- Generated Gradle files imply an integration that is not wired.
- Global cache mutations and concurrent KPM runs are not coordinated across
  processes.
