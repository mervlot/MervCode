# Linux / macOS C/C++ Toolchains

## Strategy
MervCode does not bundle huge compiler distributions on Linux/macOS by default. It detects and integrates existing toolchains.

## Detection
- Compilers: `clang++`, `g++`, `c++`, `clang`, `gcc`
- Tools: `clangd`, `clang-format`, `clang-tidy`, `cmake`, `ninja`, `make`, `nasm`, `gdb`, `lldb`

## macOS
- Apple Clang is the default compiler (`clang++` / `g++` may map to Apple Clang).
- MervCode does not assume `gcc` means GNU GCC on macOS.
- SDK/target configuration should come from the active Apple toolchain/compile commands; no Windows-specific paths.

## Linux
- System GCC/Clang packages are supported.
- On Linux amd64, `clangd`, `clang-format`, `clang-tidy`, `cmake`, `ninja`, and
  `nasm` have pinned managed packages installable from the C/C++ sidebar panel
  and missing-tools modal (clangd is required; the rest are optional). NASM is
  built from the pinned official source archive with `./configure && make`.
- Other architectures (and macOS) report optional tools with manual/package
  manager install hints.

## Custom paths / managed installs
- Detected toolchains are keyed by compiler path/kind; symlinked duplicates
  (`g++` vs `c++`) are deduped by resolved compiler pair.
- Managed installs can be placed under `MervCode/toolchains/` and are auto-detected.
  This includes standalone tool packages under `MervCode/toolchains/tools/`
  whose `bin` directories are normalized and discovered without global PATH changes.
- Selected toolchain, standards, and optional `compileCommandsDir` are stored in
  `MervCode/cpp.json` (atomic save); a stale selection falls back to an
  available toolchain.
- Terminal profiles inject selected toolchain PATH/CC/CXX for the session only.
- `.h` files open with Monaco `c`; clangd and clang-tidy use C++ header fallback
  when no compilation database disambiguates.
