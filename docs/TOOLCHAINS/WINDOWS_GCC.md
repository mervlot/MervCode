# Windows GCC (WinLibs / MinGW-w64)

## Source
- WinLibs standalone builds: https://winlibs.com/
- MinGW-w64 project: https://www.mingw-w64.org/downloads/

## Managed package
MervCode catalogs a pinned WinLibs UCRT x86_64 zip distribution (GCC + MinGW-w64 + binutils + GDB + make).

Intended components (from distribution):
- gcc / g++
- MinGW-w64 headers and libraries
- UCRT runtime target
- libstdc++ / libgcc runtime
- binutils (ld/as/etc.)
- GDB
- mingw32-make

## Pinned archive
- Asset: `winlibs-x86_64-posix-seh-gcc-14.2.0-mingw-w64ucrt-12.0.0-r2.zip`
- SHA-256: `d41933cef13113018418d7b596319c2ed59a567395bbb87afe27a171e111d553`
  (official WinLibs `.sha256` asset)

## MervCode behavior
- HTTPS download, pinned SHA-256 verification, safe zip extraction, layout
  validation (`gcc`/`g++` + `include`/`lib`) before activation.
- Download/install under `MervCode/toolchains/gcc/...`
- Standalone Windows amd64 managed tool packages (`clangd`, `clang-format`,
  `clang-tidy`, `cmake`, `ninja`, `nasm`) are also available in the OS-tailored
  catalog for install from the sidebar/modal; Linux amd64 has the same tool set.
- No Visual Studio required.
- No separate MinGW install required.
- No global PATH changes.
- Terminal profile and C/C++ build/LSP commands inject selected toolchain `bin` into PATH for the session/process.

## Verification
NOT executed on Windows in this Linux session. Catalog/checksum validation,
extraction safety, manifest validation, and containment logic are unit-tested on
Linux. End-to-end Windows installation/compiler run remains unverified until
run on Windows.
