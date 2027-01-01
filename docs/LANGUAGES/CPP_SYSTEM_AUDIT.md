# C/C++ System Audit

Date: 2026-12-20

Scope: end-to-end audit of the existing C/C++ integration in MervCode
(backend toolchain/LSP/linter/formatter/build, frontend Monaco wiring, workspace
markers, terminal profiles, managed Windows toolchain provisioning, docs/tests).

Status legend: `[open]` identified/not fixed or unverified; `[fixed]` fixed in
code and verified by the validation commands listed at the end of this document
(with platform limitations called out).

## Critical

- [fixed] **Recursive toolchain detection can stack-overflow.**
  `resolveCppTool` called `detectCppToolchains`, which called `probeCppCompiler`,
  which called `resolveCppTool` again when a toolchain was selected.
  `cppBinDirByToolchainID` now maps IDs back to bin dirs without probing;
  tool lookup is `selected bin -> managed bins -> extra dirs -> PATH`.
  Verified by `TestManagedToolchainDetectionAndResolution`.

- [fixed] **Managed toolchain manifest records a deleted staging path and
  reports `health: "error"` after a successful install.**
  The install now computes `relBin` inside staging, finalizes to `dest`, then
  stores/validates `filepath.Join(dest, relBin)` (the real final bin dir).
  Previous installs are moved aside and restored if finalize, validation, or
  registry save fails. Verified by manifest/extraction unit tests; the full
  Windows install path itself still requires a Windows acceptance run.

## High

- [fixed] **No C/C++ tests exist.** Added `cpp_toolchain_test.go` covering
  detection, compiler kind/sibling pairing, managed detection/resolution,
  clang-tidy parsing/filtering, formatter/linter args, config round-trip,
  env, single-file build/run with system `gcc`/`g++`, status, catalog
  checksums, zip extraction safety, manifest/registry/uninstall containment,
  workspace markers/profile, plus optional real `clang-format`/`clang-tidy`
  and `clangd` LSP handshake tests.

- [fixed] **Compiler kind is guessed from the lookup name, not the binary.**
  `probeCppCompiler` runs `--version` and classifies Clang from either the
  resolved path or the version banner; `c++`/`cc` symlinked to Clang is
  classified `clang`. Verified by `TestProbeCppCompilerKindAndSiblingPairing`.

- [fixed] **Paired C compiler can come from a different toolchain.**
  Probing now pairs siblings in the compiler's own bin dir first; managed
  installs never cross-pair via PATH. Verified by the sibling-pairing test
  (a fake `clangd`/compiler elsewhere on PATH is not picked). System C-only
  probes may still use a PATH sibling when no same-directory counterpart exists.

- [fixed] **System compiler detection misses C-only installations and adds
  duplicates.** Candidates include `clang++`, `g++`, `clang`, `gcc`, `c++`,
  `cc`; dedupe uses resolved real paths of the C/C++ pair and only returns
  toolchains whose `--version` succeeds. `clang-tidy`, `make`, `cmake`, `ninja`,
  `nasm`, and debugger resolution were added to the status struct.

- [fixed] **Clang-tidy diagnostics are not filtered to the linted file.**
  `parseClangTidyOutput` filters diagnostics to the target path (handling
  relative, symlinked, and Windows paths), parses `fatal error:`/`note:` /
  `remark:`, supports optional column numbers, and extracts `[check-name]`
  rules while dropping header diagnostics and checklists. Verified by
  `TestParseClangTidyOutputFiltersTargetFile` and real clang-tidy runs.
  `LintDocument` also falls back to stderr when stdout yields no diagnostics.

- [fixed] **Clang-tidy invocation passes fallback `-std` even when a
  compilation database exists**, and compile_commands search was shallow.
  `ResolveCppLinter` uses `-p <dir>` when a database is found (no fallback
  `-std`), otherwise adds `-std=<configured standard>`; `.c` uses C standard
  and `.cpp` uses C++; an `.h` without a database falls back to
  `-std=<C++ standard> -x c++-header` to match clangd's header default.
  `findCompileCommandsDir` walks ancestors and checks root/common build dirs.
  Verified with real clang-tidy on `.cpp` and `.h`
  (`clang-analyzer-core.CallAndMessage` on line 5).

- [fixed] **clangd `--query-driver` is incomplete and fragile; relative
  `compileCommandsDir` resolves against process CWD.**
  `cppQueryDrivers` includes selected/managed/system compiler directories,
  explicit compiler paths and resolved realpaths, plus Homebrew LLVM dirs on
  macOS (slashes normalized). Relative `compileCommandsDir` is resolved against
  the project root (LSP) or nearest project marker (linter). Verified by
  `TestResolveCppFormatterAndLinterArgs` and the real clangd handshake test
  (args included explicit `/usr/bin/g++`, `/usr/bin/gcc`, resolved
  `/usr/lib/llvm-19/bin/clang`, and `--compile-commands-dir=<project>/build`).

- [fixed] **Single-file build accepts headers and mismatches frontend
  extension support.** `CppBuildActiveFile` resolves/validates the path, rejects
  directories/headers/non-C/C++ files, uses extension mapping covering `.c`,
  `.i`, `.h`, `.cpp`, `.cc`, `.cxx`, `.c++`, `.ii`, and C++ headers, chooses
  the configured C/C++ standard, emits uniquely named binaries
  (`<base>-<ext>`, `.exe` on Windows), and quotes the displayed command.
  `CppRunBinary` verifies the binary is an executable file. Verified by
  `TestCppBuildAndRunSingleFile` and real gcc/g++ builds.

- [fixed] **Windows auto-install for missing `clangd` installs WinLibs GCC,
  which does not contain clangd.** `installCppTools` now installs managed
  `llvm-mingw-clang` (which ships clangd) on Windows, and only advertises
  `AutoInstallable` when a matching pinned catalog package exists for the
  OS/arch. Verified by status tests on Linux and code inspection; the Windows
  install itself is not yet executed on Windows.

- [fixed] **Managed catalog packages have no pinned SHA-256 checksums.**
  Catalog entries now carry pinned checksums:
  - `winlibs-gcc`: `d41933cef13113018418d7b596319c2ed59a567395bbb87afe27a171e111d553`
    (official WinLibs `.zip.sha256` release asset).
  - `llvm-mingw-clang`: `261608a483d74809848de10b08b4c13e43a7d2a8fa25c0aead39717aba6ac812`
    (computed from the downloaded official `llvm-mingw-20241015-ucrt-x86_64.zip`,
    149,687,950 bytes).
  The installer refuses downloads when the checksum is missing/invalid or the
  downloaded digest differs. Verified by `TestManagedCatalogPinnedChecksumsAndErrors`.

- [fixed] **Managed archive/extraction/uninstall hardening gaps.**
  - Layout validation (required compiler binaries plus `include`/`lib`) runs
    on staging before activation and again on the final manifest.
  - Zip extraction rejects absolute/drive/backslash traversal paths, symlink
    and non-regular entries, caps entry count (200k) and extracted bytes (8 GiB),
    and normalizes file modes.
  - `UninstallManagedCppToolchain` verifies `InstallPath` is safely inside the
    toolchain root (symlink-resolved) before `os.RemoveAll`.
  - Downloads enforce HTTPS (including redirects), remove partial files on
    failure, check `Content-Length` completeness, and check close errors.
  Verified by `TestExtractZipSafe`, `TestFindBinDirAndManifestValidation`, and
  catalog/error tests.

## Medium

- [fixed] **`isExecutableFile` does not check execute permission on Unix** and
  on Windows ignores executable extensions. It now requires `0111` bits on Unix
  and `.exe/.bat/.cmd/.com` on Windows (and rejects directories). Verified by
  `TestIsExecutableFilePermissions`.

- [fixed] **`cppCheckStatus` inconsistent states.** `ToolsInstalled` requires
  `LanguageInstalled` and no missing required tools; only available toolchains
  with a compiler count; selected ID normalizes/falls back when stale;
  `InstallHint` is populated when `clangd` is missing; `AutoInstallable` is
  only true for a viable installer or a supported pinned Windows package.
  Verified by `TestCppCheckStatusManagedAndMissingTools` and
  `TestCppStatusWithoutCompiler`.

- [fixed] **C/C++ standard config is ignored by detected toolchain status and
  not exposed in `CppPanel`.** Detection loads configured standards, and the
  panel exposes C/C++ standard selectors plus `compileCommandsDir`; saving
  updates config and reloads environment. Verified by config tests, typecheck,
  and frontend build.

- [fixed] **`saveCppConfig` is non-atomic.** It now writes a temp file next to
  `cpp.json` and renames, removing the temp file on failure. Verified by
  `TestCppConfigRoundTripAndDefaults`.

- [fixed] **Terminal profile env handling.** `StartTerminalProfile` no longer
  has the dead `cfg` assignment; both terminal-profile and session env use
  `mergeEnv`, avoiding duplicate `PATH`/`CC`/`CXX` entries on Windows, and
  `cppToolchainEnv` adds `CC`/`CXX` plus leading `bin` on PATH.

- [fixed] **`CppPanel` misses some detected tools/status and config controls.**
  Panel now shows clangd path, clang-format, clang-tidy, CMake, Ninja, NASM,
  GNU Make, debugger, selected compiler paths, managed install status/paths
  and errors, configuration controls, and platform-aware managed-install
  wording. Verified by TypeScript typecheck and frontend build.

- [fixed] **Frontend extension mapping gaps.** `detectLang.ts` now maps `.ii`
  to `cpp` and `.s` to `asm` (alongside existing `.asm`/`.nasm`). `.h` remains
  Monaco `c` (shared backend `cpp` toolchain); clang-tidy and clangd both use
  C++ header fallback when no compile database disambiguates. Verified by
  typecheck/frontend build and backend `.h` tests.

- [fixed] **Docs/platform claims diverge from implementation.** Updated
  `docs/LANGUAGES/C_CPP.md`, `docs/TOOLCHAINS/TOOLCHAIN_MANAGER.md`,
  `docs/TOOLCHAINS/WINDOWS_GCC.md`, `docs/TOOLCHAINS/WINDOWS_CLANG.md`,
  `docs/TOOLCHAINS/LINUX_MACOS.md`, `docs/TOOLCHAINS/NASM.md`,
  `docs/BUILD_SYSTEMS/CMAKE_NINJA_MAKE.md`, `docs/LanguageSupport.md`, and
  `docs/FEATURES/README.md` to describe only implemented behavior and unverified
  Windows limitations.

## Additional managed tool packages
- Windows amd64 and Linux amd64 standalone tools with pinned SHA-256:
  `clangd` 22.1.1, `clang-format` 23.1.8, `clang-tidy` 23.1.7, `cmake` 4.5.1,
  `ninja` 1.13.2, and `nasm` 2.16.03 (Windows ZIP; Linux source build).
- `CppToolchainCatalog()` returns only packages matching the current
  `GOOS`/`GOARCH`. The C/C++ sidebar Tools section and the missing-tools modal
  show per-tool Install actions for clangd (required) and the optional tools,
  plus compiler toolchain actions on Windows.
- `resolveCppTool` and `CppEnvironment`/`cppCheckStatus` resolve cmake, ninja,
  and nasm through managed package bin directories as well as PATH.
- Safe `.tar.gz` extraction and an autotools build path (`sh ./configure`,
  `make`, `make install`) support NASM on Linux.
- Managed bin discovery ignores hidden download directories, `.staging`, and
  `.backup` directories so in-progress installs are never resolved.

## Remaining limitations / not verified

- Windows managed install/download/extract/validation was not executed on a
  Windows host in this Linux session. Component logic is unit-tested, checksums
  are pinned, and real Windows package layouts were inspected after extraction,
  but end-to-end Windows acceptance (WinLibs/LLVM-MinGW/tool install, compiler
  and tool execution on Windows) remains unverified until run on Windows.
- Linux arm64 and macOS have no managed tool packages; they rely on system
  package managers (Homebrew/Xcode Command Line Tools on macOS).
- CMake/Make/Ninja project build/configure tasks, project templates, and a
  full GDB/LLDB DAP debugging UI are not implemented; tools are detected,
  vendored env is available in terminals/profiles, and GDB/LLDB can be launched
  manually.
- NASM has detection/extension mapping but no dedicated assembler syntax
  module, LSP, or one-click build UI.
- `.h` language identity remains heuristic: Monaco opens it as `c`, while LSP
  and lint use C++ header fallback absent a compilation database; a compile
  database/`.clangd` config is required for exact C-vs-C++ context.

## Validation results

All run from the repository root on Linux, 2026-12-20:

- `gofmt -l` on touched Go files (`cpp_toolchain.go`,
  `cpp_toolchain_manager.go`, `cpp_toolchain_test.go`, `terminal.go`,
  `toolchain.go`, `toolchain_manager.go`): no output (clean).
- `go vet ./...`: PASS (exit 0).
- `go test -count=1 ./...` (default environment): PASS —
  `ok merv-code 4.399s`, `ok merv-code/internal/logging 0.006s`.
- C/C++ / managed-package test suite with extracted LLVM/GCC toolchains
  (`PATH=/tmp/opencode/tools/usr/bin:$PATH`,
  `LD_LIBRARY_PATH=/tmp/opencode/tools/usr/lib/x86_64-linux-gnu`,
  `MERVCODE_CPP_LSP_INTEGRATION=1`): 20 top-level tests / 20 subtests PASS
  (`ok merv-code 6.542s`), including:
  - `TestCppFormatAndLintWithRealCli`: PASS — real clang-format 19.1.7
    formatted C++; real clang-tidy 19.1.7 reported
    `clang-analyzer-core.CallAndMessage` for `.cpp` line 4 and `.h` line 5.
  - `TestCppLSPHandshakeWithRealClangd`: PASS — real clangd 19.1.7
    initialized and replied (31 capability keys) with `--query-driver`
    including explicit `/usr/bin/g++`, `/usr/bin/gcc`, resolved
    `/usr/lib/llvm-19/bin/clang`, and `--compile-commands-dir=<project>/build`.
  - Managed catalog checksum/OS filtering tests, safe ZIP and `.tar.gz`
    extraction tests (traversal/absolute/drive/symlink/hardlink/special
    rejection), wheel/root/nested tool bin normalization tests, managed tool
    resolution/status/env tests (including ignored staging/backup/download
    directories), manifest/containment tests, and fake autotools build test.
- Real managed asset fixture checks on Linux (temporary test harness, removed
  after run): extracted and ran the pinned Linux wheels/ZIPs — clangd 22.1.1,
  clang-format 23.1.8, clang-tidy 23.1.7, CMake 4.5.1, Ninja 1.13.2 — and
  built/ran NASM 2.16.03 from the pinned source `.tar.gz` using the production
  extraction/build/layout helpers. Extracted the pinned Windows wheels/ZIPs and
  verified expected `.exe` members (`clangd.exe`, `clang-format.exe`,
  `clang-tidy.exe`, `cmake.exe`, `ninja.exe`, `nasm.exe`); Windows binaries were
  not executed.
- `pnpm --dir frontend run typecheck`: PASS.
- `pnpm --dir frontend exec biome check src/components/editor/CppPanel.tsx
  src/components/editor/ToolchainPrompt.tsx src/editor/detectLang.ts`: PASS
  ("Checked 3 files in 32ms. No fixes applied.").
- `pnpm --dir frontend run build`: PASS (Vite production build completed,
  chunk-size warnings existing/non-blocking).
- Windows acceptance: NOT RUN (Linux host). Catalog/checksum validation,
  extraction/layout logic for real Windows archives, and containment are tested
  on Linux; end-to-end Windows install and execution remain unverified until run
  on Windows.
