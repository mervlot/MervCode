# Toolchains, Formatters, and Linters

`toolchain.go` is the central registry. Every backend entry point (LSP, formatting,
linting, availability checks) routes through it.

## Registered toolchains (verified)

### Go

| Field | Value |
| --- | --- |
| ID / Name | `go` / Go |
| LSP | `gopls -mode=stdio` |
| Formatter | `gofmt` (stdin) |
| Linter | `golangci-lint` with dynamic args + JSON parser |
| Markers | `go.mod` |
| Runtime | `go` |
| Installers | `go install golang.org/x/tools/gopls@latest`, `go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest` |

Because `golangci-lint run` has no stdin mode, the Go linter operates on the file's
last-saved contents on disk, not the unsaved buffer.

### TypeScript / JavaScript family

| Field | Value |
| --- | --- |
| ID / Name | `typescript` / TypeScript / JavaScript |
| LSP | `typescript-language-server --stdio` |
| Initialization | `typescriptInitializationOptions()` injects a fallback `tsserver.path` |
| Formatter | `prettier --stdin-filepath <path>` |
| Linter | `eslint` (stdin, dynamic args, JSON parser) |
| Markers | `tsconfig.json`, `jsconfig.json`, `package.json` |
| Runtime | `node` |
| Installers | `npm install -g typescript typescript-language-server`, `prettier`, `eslint` |

Monaco IDs `typescript`, `typescriptreact`, `javascript`, `javascriptreact` all
canonicalize to the single `typescript` toolchain via `canonicalToolchainLang`.

### Java (disabled)

The entire `"java"` map entry is commented out. Intended values remain in comments:

- LSP command placeholder `java`, resolved by `ResolveJDTLS`, availability
  `jdtlsAvailable`.
- Formatter `google-java-format` via `ResolveGoogleJavaFormat`.
- Linter `checkstyle` via `ResolveCheckstyle`.
- Markers: `pom.xml`, Gradle files, `kpm.json`, `kpm.lock`, `kpm.run`.
- Runtime `java`.

The helper implementations exist in `checkstyle.go` and `google_java_format.go`, but
the resolver functions live in `pending/jdtls.go` and are fully commented out.

### Kotlin (disabled)

The entire `"kotlin"` map entry is commented out. Intended values:

- LSP `kotlin-lsp` via `ResolveKotlinLS`.
- Formatter `ktfmt` via `ResolveKtfmt`.
- Linter `ktlint` via `ResolveKtlint`.
- Markers: Gradle files, KPM files.
- Runtime `intellij-server`.

Resolvers live in `pending/kotlin.go`, `pending/ktfmt.go`, `pending/ktlint.go` and are
commented out.

**Consequence:** `GetToolchain("java")` and `GetToolchain("kotlin")` return `nil`.
`ResolveProjectRoot`, `CheckLanguageTools`, `InstallTools`, `FormatDocument`,
`LintDocument`, and `CreateLSPSession` all fail for those languages despite the
frontend registering modules for them.

## Availability detection

`findToolBinary(name)` (in `toolchain_manager.go`) resolves executables using:

- `exec.LookPath` (PATH)
- Go `GOPATH/bin` fallbacks
- Windows extension handling (`.exe`, `.cmd`, `.bat`)

This PATH-tolerant approach exists because GUI-launched apps often inherit a shorter
environment than a terminal.

`lspToolAvailable`, `formatterToolAvailable`, `linterToolAvailable` call each config's
optional `IsAvailable` hook first, then fall back to binary lookup. This matters for
bundled tools whose `Command` is a placeholder rather than a real PATH binary.

## Installation

`InstallTools(lang)`:

1. Rejects unknown toolchains.
2. Verifies the language runtime binary (e.g. `go`, `node`) is present.
3. For each missing tool, picks the first installer whose own binary resolves.
4. Executes it synchronously, capturing combined output.
5. Emits `toolchain:installProgress` events with `installing` / `success` / `error`.
6. Aggregates failures into one returned error.

If no installer is available, `ManualInstallHints` are returned as an actionable
message. The previous behavior of executing human-readable hint strings as commands
is gone.

Limitations:

- Global installs only (no project-local tool resolution).
- No version pinning.
- No cancellation, streaming output, or progress percentage.
- `npm`/`go`/`brew`/`scoop` must already exist.

## Formatting — `FormatDocument(lang, filePath, content)`

1. Looks up the toolchain and its formatter.
2. Resolves command/args (static, dynamic by path, or custom `Resolve`).
3. Writes content to the tool's stdin when `Stdin` is true; otherwise uses the path.
4. Returns stdout as the formatted document.
5. Returns an error containing stderr on non-zero exit.

Wired languages: Go (`gofmt`), TypeScript family (`prettier`). Java/Kotlin return a
"no toolchain" error.

## Linting — `LintDocument(lang, filePath, content)`

1. Looks up the toolchain and linter.
2. Resolves args: ESLint reads the buffer from stdin (`--stdin --stdin-filename`);
   golangci-lint runs `run --out-format json .` with the working directory set to
   the file's folder, then filters results to the open file.
3. Runs the tool and parses output into normalized `LintDiagnostic`.
4. Positions are 1-based by contract with the frontend marker mapper.

Wired languages: TypeScript family (`eslint`), Go (`golangci-lint`). Java/Kotlin
return a "no toolchain" error.

### Tool-specific behavior

- **ESLint** (`eslint.go`): runs with JSON output and maps messages to diagnostics.
- **golangci-lint** (`golangci-lint.go`): runs against the on-disk package
  directory containing the file (so unsaved buffers are not linted) and parses its
  JSON `Issues` array, filtering to the open file.
- **Checkstyle** (`checkstyle.go`): XML parser preserved but unreachable.
- **google-java-format** (`google_java_format.go`): stdin formatter preserved but
  unreachable.

## Language profiles

`GetLanguageProfile(lang, projectRoot)` returns
`{id, markers, initializationOptions?, settings?}` to the frontend.
Initialization options are sent inside the `initialize` request; `settings` is
the server-specific workspace settings map used for
`workspace/didChangeConfiguration` and `workspace/configuration`. Both can be
project-root aware (the Java profile resolves the same project JDK the server
process uses). Adding server configuration should not require TypeScript
changes.

## Adding a language

1. Implement backend resolvers/parsers.
2. Register the `LanguageToolchain` entry in `toolchain.go` (uncomment/complete the
   Java/Kotlin blocks as the model).
3. Add/adjust the frontend language module and registry.
4. Add extension detection.
5. Verify tool availability, LSP, formatting, and linting end-to-end.
6. Update docs and feature matrix.

See [`../DEVELOPMENT/README.md`](../DEVELOPMENT/README.md) for the full checklist.
