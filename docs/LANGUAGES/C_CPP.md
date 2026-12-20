# C/C++ Support

## Status
C/C++ integration is implemented end-to-end for the shared backend toolchain
`cpp` with separate Monaco language IDs `c` and `cpp`.

## Features
- File recognition: `.c`, `.h`, `.i`, `.ii`, `.cpp`, `.cc`, `.cxx`, `.c++`, `.hpp`, `.hh`, `.hxx`, `.h++`, `.inl`, `.ipp`, `.tpp`
  - `.asm`, `.nasm`, `.s` map to `asm` (no dedicated assembler module yet).
- Monaco language modules `c` and `cpp` both bind to backend toolchain `cpp`
  (LSP, formatter, save-triggered linter).
- clangd LSP integration (completion, diagnostics, hover, definition/declaration,
  references, rename, symbols, formatting, semantic tokens) through the existing
  LSP bridge, with `--query-driver` for detected/selected compilers and
  `--compile-commands-dir` from compilation-database discovery.
- clang-format formatting (`FormatDocument`, `--style=file --fallback-style=LLVM`)
- clang-tidy diagnostics (save-based lint pass; diagnostics filtered to the
  linted file; header diagnostics not mapped onto unrelated lines)
- C/C++ toolchain detection/selection (`CppEnvironment`, `GetCppConfig`,
  `SetCppConfig`); GCC and Clang profiles, C-only installs included
- Managed Windows compiler toolchain catalog/install API (WinLibs GCC,
  LLVM-MinGW Clang) with pinned SHA-256 verification and safe extraction
- Host-tailored managed tool packages for Windows/Linux amd64:
  `clangd` 22.1.1 (required), `clang-format` 23.1.8, `clang-tidy` 23.1.7,
  `cmake` 4.5.1, `ninja` 1.13.2, `nasm` 2.16.03 (Windows ZIP; Linux source
  build via `./configure && make && make install`). Catalog/UI filtered to the
  current OS/architecture; one-click install in the C/C++ sidebar panel and
  missing-tools modal.
- C/C++ terminal profiles that inject selected toolchain `PATH`, `CC`, `CXX`
  for the session only
- Single-file build/run (`CppBuildActiveFile`, `CppRunBinary`); rejects headers
  and non-C/C++ files, writes to `.mervcode-build/`
- CMake/Make/Ninja/NASM detection (including managed tool bins) surfaced in the
  C/C++ panel and tools modal

## Project configuration
clangd uses, when present:
- `compile_commands.json` (workspace root, common build dirs such as `build/`,
  `out/`, `cmake-build-*`, and configured `compileCommandsDir`)
- `compile_flags.txt`
- `.clangd`

Workspace markers include: `compile_commands.json`, `CMakeLists.txt`,
`Makefile`, `makefile`, `meson.build`, `configure.ac`, `.clangd`,
`compile_flags.txt`, `vcpkg.json`, `CMakePresets.json`.

C/C++ config (`MervCode/cpp.json`) stores selected toolchain, C/C++ standard
(defaults `c17`/`c++20`), and an optional `compileCommandsDir` (relative values
resolve against the project root). A stale selected-toolchain ID falls back to
an available toolchain.

## Windows standalone toolchains
- Managed GCC: WinLibs UCRT x64 (GCC/MinGW-w64/binutils/gdb/make)
- Managed Clang: LLVM-MinGW UCRT x64 (clang/clangd/clang-format/clang-tidy/lld/lldb/LLVM tools/MinGW-w64 libs)

No Visual Studio and no separate MinGW install required for the managed path.
Downloads require HTTPS, are checked against pinned SHA-256 digests, extracted
with traversal/symlink/size protections, validated for required binaries and
layout, and only then activated in the registry.

## Managed tool packages (Windows and Linux amd64)
- `clangd` (required for LSP), `clang-format`, `clang-tidy`, `cmake`, `ninja`,
  `nasm` have pinned standalone packages in the managed catalog.
- Windows packages are official wheels/ZIPs (LLVM/Kitware/Ninja/NASM); Linux
  packages are official wheels/ZIPs plus the official NASM source `.tar.gz`
  built locally with the installed C compiler and make.
- `CppToolchainCatalog()` filters packages to the host OS/architecture; both
  the C/C++ sidebar Tools list and the missing-tools modal show install actions
  for missing tools (and Windows compiler toolchains when no compiler exists).
- Installed tools live under `MervCode/toolchains/tools/<id>-<version>/` and
  are resolved by `resolveCppTool` without modifying global PATH.

## Limitations
- Full DAP debugger UI is not implemented; GDB/LLDB are detected and
  terminal-launchable only.
- Smart `.h` disambiguation is heuristic: Monaco opens `.h` as `c`; clangd and
  clang-tidy use C++ header fallback without a compilation database. Use a
  compilation database or `.clangd` config where exact C/C++ context matters.
- Windows managed install/download of compiler toolchains and tool packages was
  not executed on a Windows host in this Linux session; it requires a Windows
  acceptance run. The Linux amd64 tool packages were extracted, validated, and
  executed successfully in this session.
- Linux arm64/macOS have no managed tool packages in the catalog; use system
  package managers (or Homebrew/Xcode Command Line Tools on macOS).
- NASM has detection/mapping/docs but no dedicated assembler syntax module,
  LSP, or one-click build panel.
