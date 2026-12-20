# Windows Clang (LLVM-MinGW)

## Sources
- LLVM releases: https://github.com/llvm/llvm-project/releases
- LLVM docs: https://llvm.org/docs/
- Clang docs: https://clang.llvm.org/docs/
- LLVM-MinGW: https://github.com/mstorsjo/llvm-mingw

## Managed packages
MervCode catalogs:
- A pinned LLVM-MinGW UCRT x86_64 zip distribution (compiler toolchain).
- Standalone pinned Windows amd64 tool packages (also available on Linux amd64):
  `clangd` 22.1.1, `clang-format` 23.1.8, `clang-tidy` 23.1.7 (official LLVM
  PyPI wheels); `cmake` 4.5.1, `ninja` 1.13.2, `nasm` 2.16.03.

Intended components (from LLVM-MinGW distribution):
- clang / clang++
- clangd
- clang-format / clang-tidy
- lld
- lldb (when included by distribution)
- LLVM tools
- compiler-rt
- MinGW-w64 headers/libs
- libc++ / libunwind (distribution-dependent)

## Pinned archive
- Asset: `llvm-mingw-20241015-ucrt-x86_64.zip` (149,687,950 bytes)
- SHA-256: `261608a483d74809848de10b08b4c13e43a7d2a8fa25c0aead39717aba6ac812`
  (computed from the official downloaded archive)

## Notes
- This is treated as a standalone Windows Clang profile; no MSVC/Visual Studio fallback.
- Windows missing-tool auto-install uses the standalone pinned clangd/tool
  package when it exists, or this toolchain when no compiler is present; it
  includes `clangd`, `clang-format`, and `clang-tidy` (WinLibs GCC does not).
- `CppToolchainCatalog()` filters packages to the current OS/architecture; the
  C/C++ sidebar and missing-tools modal offer per-package installs.
- MervCode does not claim a combined WinLibs+LLVM archive is two independent profiles; profiles are detected by actual binaries present and health-checked.
- Runtime/stdlib configuration must match the selected distribution.

## Verification
NOT executed on Windows in this Linux session. Catalog/checksum validation,
ZIP extraction safety, layout validation (`clang`/`clang++`/`clangd` +
`include`/`lib`), tool package layout extraction (`clangd.exe`,
`clang-format.exe`, `clang-tidy.exe`, `cmake.exe`, `ninja.exe`, `nasm.exe`),
and containment logic are tested on Linux. End-to-end Windows
installation/execution remains unverified until run on Windows.
