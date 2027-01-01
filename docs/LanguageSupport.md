# Language Support

MervCode language support is split across backend toolchains and frontend Monaco language modules.

## Support matrix

| Files | Monaco language ID | Backend toolchain | Syntax | LSP | Formatter | Linter |
| --- | --- | --- | :---: | :---: | :---: | :---: |
| `.go` | `go` | `go` | ✅ | `gopls` | `gofmt` / `goimports` | `golangci-lint` / `staticcheck` (optional) |
| `.ts`, `.mts`, `.cts` | `typescript` | `typescript` | ✅ | `typescript-language-server` | Prettier | ESLint |
| `.tsx` | `typescriptreact` | `typescript` | ✅ | `typescript-language-server` | Prettier | ESLint |
| `.js`, `.mjs`, `.cjs` | `javascript` | `typescript` | ✅ | `typescript-language-server` | Prettier | ESLint |
| `.jsx` | `javascriptreact` | `typescript` | ✅ | `typescript-language-server` | Prettier | ESLint |
| `.java` | `java` | `java` | ✅ | bundled JDTLS | google-java-format | Checkstyle |
| `.kt`, `.kts` | `kotlin` | `kotlin` | ✅ | bundled Kotlin LSP | ktfmt | ktlint |
| `.c`, `.h`, `.i` | `c` | `cpp` (shared) | ✅ | `clangd` | `clang-format` | `clang-tidy` |
| `.cpp`, `.cc`, `.cxx`, `.c++`, `.ii`, `.hpp`, `.hh`, `.hxx`, `.h++`, `.inl`, `.ipp`, `.tpp` | `cpp` | `cpp` | ✅ | `clangd` | `clang-format` | `clang-tidy` |
| `.rs` | `rust` | `rust` | ✅ | `rust-analyzer` | `rustfmt` | `cargo clippy` |

## Detection

File detection lives in `frontend/src/editor/detectLang.ts`.

The TypeScript family is intentionally split into concrete Monaco IDs:

- `typescript`
- `typescriptreact`
- `javascript`
- `javascriptreact`

This preserves grammar/tokenization and correct `didOpen.languageId` values.

## Backend toolchain aliases

The backend toolchain registry has one TypeScript-family entry: `typescript`. The aliases are normalized by:

- `frontend/src/editor/languageIds.ts`
- backend `canonicalToolchainLang()` in `toolchain.go`

This prevents `.jsx` from asking the backend for a nonexistent `javascriptreact` toolchain while still letting Monaco treat the document as JSX.

## Frontend language modules

Language modules live in `frontend/src/editor/monaco/languages/`:

- `go.ts`
- `typescriptFamily.ts`
- `java.ts`
- `kotlin.ts`
- `c.ts`
- `cpp.ts`
- `rust.ts`

Each module implements the `MonacoLanguage` interface:

```ts
interface MonacoLanguage {
  id: string;
  setup?(): void;
  formatter?(model): Promise<TextEdit[]>;
  diagnostics?(model): void;
  linter?(model): (() => void) | void;
  lsp?(editor, model, rootPath?: string): (() => void) | void;
}
```

Language modules are registered in `frontend/src/editor/monaco/registry.ts`.

## Backend toolchain registry

Toolchains are registered in `toolchain.go` with:

- LSP command/args or resolver.
- Formatter command/args or resolver.
- Linter command/args/parser or resolver.
- Project root markers.
- Runtime binary.
- Installers and manual hints.

Formatter execution is centralized in `FormatDocument`. Linter execution is centralized in `LintDocument`.

## Project root markers

| Toolchain | Markers |
| --- | --- |
| Go | `go.mod`, `go.work` |
| TypeScript | `tsconfig.json`, `jsconfig.json`, `package.json` |
| Java | `pom.xml`, `build.gradle`, `build.gradle.kts`, `settings.gradle`, `settings.gradle.kts`, `kpm.json`, `kpm.lock`, `kpm.run` |
| Kotlin | `build.gradle.kts`, `build.gradle`, `settings.gradle.kts`, `settings.gradle`, `kpm.json`, `kpm.lock`, `kpm.run` |
| C/C++ (shared `cpp`) | `compile_commands.json`, `CMakeLists.txt`, `Makefile`, `makefile`, `meson.build`, `configure.ac`, `.clangd`, `compile_flags.txt`, `vcpkg.json`, `CMakePresets.json` |
| Rust | `Cargo.toml`, `Cargo.lock`, `.cargo/config.toml`, `rust-toolchain.toml` |

`workspace.go` resolves the nearest marker for every file before opening its LSP connection.

## Active-tab feature lifecycle

`Editor.tsx` attaches LSP/linter/format features only for active tabs. Hidden tabs retain their Monaco models but do not keep LSP documents open or spawn duplicate servers. This avoids duplicate Java/Kotlin server processes for the same root and prevents bundled workspace directory conflicts.

## Formatters

- Go uses `gofmt` over stdin.
- TS/JS/TSX/JSX uses Prettier with `--stdin-filepath <file>` so parser/config resolution matches the file extension and project config.
- Java uses google-java-format.
- Kotlin uses ktfmt.
- C/C++ uses `clang-format --style=file --fallback-style=LLVM --assume-filename <file>` over stdin.
- Rust uses `rustfmt --edition <manifest edition> --emit stdout` over stdin
  (edition read from the nearest `Cargo.toml`, default 2021).

Monaco format providers are registered once per concrete language ID and route the model to the correct backend formatter.

## Linters

- Go: `golangci-lint` or `staticcheck` (optional; a missing optional linter never blocks editing). No stdin mode for `run`, so it reflects last-saved disk contents.
- TS family: ESLint with `--stdin --stdin-filename <file> --format json`.
- Java: Checkstyle.
- Kotlin: ktlint.
- C/C++: `clang-tidy` (on save) with `-p <compile_commands_dir>` when a database
  is found, otherwise configured `-std`; `.h` without a database uses
  `-std=<C++ standard> -x c++-header`. Diagnostics are filtered to the linted
  file so header diagnostics do not map onto unrelated buffer lines.
- Rust: `cargo clippy --manifest-path <Cargo.toml> --message-format=json --all-targets`
  (with configured target/features/offline/locked flags), filtered to the linted
  file. Clippy reads the project from disk, so Monaco markers refresh on save.

The frontend linter runner is generic and debounced. It calls `LintDocument(lang, filePath, content)` and maps normalized diagnostics to Monaco markers.

## Tool checks and installers

`CheckLanguageTools(lang)` reports runtime state, missing required tools, optional
missing tools, and `autoInstallable`. The flag is true only when every missing
required tool has at least one installer whose own binary resolves on the machine.

- **Go**: managed Go installs and tool installs use only official `go.dev/dl`
  metadata plus compatible package resolution for the selected Go version; output
  streams through `go:installProgress` and the Go side panel.
- **TypeScript family**: missing `typescript-language-server`, `prettier`, and
  `eslint` have `npm install -g` installers. Installation is offered only when
  `npm` resolves; otherwise the prompt shows manual guidance.
- **Java**: JDK/JDTLS/formatter/linter availability resolves through the JVM
  manager (`jdk.go`) and bundled `runtime/java`; `ToolchainPrompt` offers no
  automatic JDK download and directs missing runtime/tool states to the Java &
  Kotlin panel or manual hints.
- **Kotlin**: compiler/LSP/stdlib/launcher/Java runtime are detected independently
  in `kotlin_env.go`; missing components surface in the Java & Kotlin panel with
  hints and a Kotlin LSP directory override. Missing bundled formatter/linter
  assets show manual restore hints.
- **C/C++**: shares canonical toolchain `cpp`; missing `clangd` is required for
  LSP, `clang-format`/`clang-tidy`/CMake/Ninja/NASM are optional. On Windows and
  Linux amd64, pinned managed tool packages for all six tools are returned by
  the host-tailored catalog and installable from both the C/C++ sidebar panel
  and the missing-tools modal; where no managed package applies, package
  manager installers (e.g. Homebrew) or manual hints are used. On Windows,
  `installCppTools` can also install the pinned LLVM-MinGW package (includes
  clangd/clang-format/clang-tidy) when no compiler is present.
- **Rust**: `rustc`, `cargo`, `rustup`, `rust-analyzer`, `rustfmt`, and `clippy`
  are probed by executing real binaries; rustup shims that exist without a
  functional component are reported as `installed: true, functional: false`.
  `CheckLanguageTools("rust")` sets `autoInstallable` only when a functional
  `rustup` can add every missing required component (`rust-analyzer`, `rustfmt`);
  `clippy` and `rustup` are optional and never make `ToolsInstalled` false.
  `InstallTools("rust")` runs `rustup component add` only through a functional
  rustup and never fakes installation. Progress is emitted on both
  `rust:installProgress` and `toolchain:installProgress`.
- **Kotlin runtime check**: Kotlin is considered usable when `kotlinc` or the
  bundled Kotlin LSP is available; a missing compiler with a working LSP does not
  produce a language-missing prompt.

`ToolchainPrompt` never promises automatic install when `autoInstallable` is false,
shows the progress log while installing, and re-runs `CheckLanguageTools` after an
install before closing. For C/C++, the modal lists the OS-tailored managed
packages with per-tool Install buttons (plus compiler toolchains when no
compiler is detected) and refreshes status in place after each install.

## Go toolchain

Go is a first-class environment, not just a binary lookup:

- **Detection** (`go_toolchain.go`) reports every usable installation with its
  source (`configured`, `managed`, `PATH`, `GOROOT`, platform location),
  version, GOROOT, GOPATH/GOBIN, GOOS/GOARCH, CGO, GOMOD, and `go.work`.
- **Managed installs** (`go_install.go`) use only official `go.dev/dl`
  releases, verify SHA-256 checksums, extract into the MervCode config
  directory, run the installed binary, and only then select it. Multiple
  versions can coexist; `GoSelect` switches between them.
- **Tool installs** use the selected Go toolchain. Because a tool's latest
  release can require a newer Go than the selected installation, the backend
  resolves the newest release compatible with the selected toolchain's `go`
  directive instead of blindly using `@latest`.
- **Project actions** (`go_project.go`) cover init, tidy, download, test,
  build, run, and cross-compile with streamed output, cancellation, and
  normalized compiler diagnostics.
- **stdlib source/docs** are reported from the selected installation so
  `gopls` and go-to-definition see the matching GOROOT.
- **Delve** is detected and reported as an optional tool, but full DAP
  debugging UI is not implemented yet.

## Rust toolchain

Rust uses official rustup/Cargo binaries and is a first-class environment:

- **Detection** (`rust_toolchain.go`) resolves explicit path overrides, PATH,
  Cargo bin directories, and rustup locations, then executes real binaries
  (`rustc --version`, `cargo --version`, `rustup --version`,
  `rust-analyzer --version`, `rustfmt --version`, `cargo clippy --version`).
  A rustup shim that exists without its component is reported as
  `installed: true, functional: false` with the probe error.
- **Config** (`MervCode/rust.json`): path overrides, default profile, target,
  toolchain override, offline/locked, features/all-features.
- **LSP** (`rust_language.go`): `rust-analyzer` launched through the existing
  LSP bridge and connection cache; one server per resolved Cargo project root.
  `GetLanguageProfile("rust", root)` returns `initializationOptions`
  (`checkOnSave`, `check.command` clippy-or-check, and `cargo.target`,
  `cargo.features`, `cargo.extraEnv`, `cargo.extraArgs`).
- **Formatter**: `rustfmt --edition <edition> --emit stdout` over stdin.
- **Linter**: `cargo clippy --manifest-path ... --message-format=json
  --all-targets`, filtered to the linted file and refreshed on save.
- **Cargo workflows** (`rust_project.go`): read-only manifest/workspace
  inspection; `cargo build`, `run`, `check`, `test`, `clippy`, `fmt`, `clean`,
  dependency add/remove, and project creation with streamed `rust:*` events and
  process-tree cancellation. Binary, CLI, library, workspace, and multi-module
  templates create real Cargo projects.
- **Terminal**: a `rust:selected` terminal profile runs the normal host shell
  with the selected Rust/Cargo environment injected.
- **Sidebar**: `RustPanel.tsx` exposes toolchain/tools/config/project/actions/
  dependencies/templates/output using the existing panel conventions.
- **Debugging**: no DAP debugger UI or CodeLLDB integration exists; see
  [`DEBUGGING/GDB_LLDB.md`](DEBUGGING/GDB_LLDB.md) and
  [`LANGUAGES/RUST.md`](LANGUAGES/RUST.md).

## Kotlin components

`kotlin_env.go` reports the compiler, runtime launcher, stdlib, language
server, and Java runtime independently. A missing optional component (for
example the `kotlin` launcher) never marks `kotlinc` missing, and a suitable
JDK is reused instead of being reinstalled. Component versions are read from
the distribution's `build.txt` so sidebar refreshes do not start a JVM.

## JVM project model (Java / Kotlin)

Java and Kotlin are not just "another LSP": they need a real project model.

- **JDTLS** imports Gradle via its embedded Buildship (official Gradle Tooling
  API) and Maven via embedded m2e. That is what resolves real dependencies.
- **JetBrains Kotlin LSP** imports the Gradle project itself and understands
  mixed Java/Kotlin source sets.
- **KPM projects** have no Gradle/Maven model, so `kpm_lsp.go` generates a
  marked Gradle + Eclipse bridge from `kpm.json`/`kpm.lock`/`libs/` without
  replacing the user's tooling.
- **JDK separation:** the JDK that runs the server is resolved independently
  from the project JDK. `org.gradle.java.home` → configured `JDKPath` →
  `JAVA_HOME` → PATH → discovered JDKs; JDTLS prefers majors 17–25.
- **Gradle actions** (build/test/clean/sync/tasks/install/cancel/offline) live
  in `gradle.go` and always prefer the project's `./gradlew`.

Detailed documents:

- [`LANGUAGES/LANGUAGE_ARCHITECTURE.md`](LANGUAGES/LANGUAGE_ARCHITECTURE.md)
- [`LANGUAGES/JAVA.md`](LANGUAGES/JAVA.md)
- [`LANGUAGES/KOTLIN.md`](LANGUAGES/KOTLIN.md)
- [`LANGUAGES/GRADLE.md`](LANGUAGES/GRADLE.md)
- [`LANGUAGES/TYPESCRIPT_REACT.md`](LANGUAGES/TYPESCRIPT_REACT.md)
- [`LANGUAGES/JAVA_KOTLIN_AUDIT.md`](LANGUAGES/JAVA_KOTLIN_AUDIT.md)
- [`LANGUAGES/C_CPP.md`](LANGUAGES/C_CPP.md)
- [`LANGUAGES/CPP_SYSTEM_AUDIT.md`](LANGUAGES/CPP_SYSTEM_AUDIT.md)
- [`LANGUAGES/RUST.md`](LANGUAGES/RUST.md)

## Adding a language

1. Add backend `LanguageToolchain` entry in `toolchain.go`.
2. Add any formatter/linter parser helper files if needed.
3. Add frontend language module in `frontend/src/editor/monaco/languages/`.
4. Register it in `frontend/src/editor/monaco/registry.ts`.
5. Add extension mapping in `frontend/src/editor/detectLang.ts`.
6. Add settings if needed.
7. Update this document, `FEATURES/README.md` and `CHANGELOG.md`.
8. Validate syntax, LSP, formatter, linter, missing-tool prompt, and project-root resolution.
