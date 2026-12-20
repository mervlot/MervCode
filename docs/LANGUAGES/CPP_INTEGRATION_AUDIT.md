# C/C++ Integration Audit

Date: 2026-12-19 (local workspace audit)

## Scope

Audit of existing MervCode architecture before adding first-class C/C++ and NASM support.

## Findings

### Language detection
- `frontend/src/editor/detectLang.ts` already maps C/C++ extensions (`c,h,cpp,cc,cxx,hpp,hh,hxx`) to Monaco language IDs `c` / `cpp`.
- There is no smart `.h` disambiguation (C vs C++ context).
- No NASM/`.asm` mapping.

### Monaco language modules / registry
- `frontend/src/editor/monaco/registry.ts` registers only `go`, `java`, `kotlin`, and the TypeScript/JS family.
- No `frontend/src/editor/monaco/languages/c.ts` or `cpp.ts` exists.
- `frontend/src/editor/monaco/apply.ts` only applies LSP/formatter/linter/diagnostics when a registry module exists; plain Monaco syntax still works for built-in IDs.
- `frontend/src/editor/languageIds.ts` only contains TS-family canonicalization.

### Backend toolchains / LSP
- `toolchain.go` defines the language toolchain registry (`LSPConfig`, `FormatterConfig`, `LinterConfig`, installers, manual hints). No `c`/`cpp`/`asm` toolchain.
- `toolchain_manager.go` provides `findToolBinary`, `CheckLanguageTools`, `InstallTools`, `AutoInstallable`; Go has special handling.
- `lsp_bridge.go` + frontend `editor/lsp/*` provide a generic stdio-over-WebSocket LSP bridge with per-(server, root) connection caching, document sync, providers, diagnostics.
- No clangd-specific config, compile_commands discovery, or compiler query-driver wiring.

### Workspace/build/project
- `workspace.go` resolves nearest project root by markers; no C/C++ markers (`CMakeLists.txt`, `compile_commands.json`, `Makefile`, etc.).
- Go/Gradle/Android/JVM have bespoke panels and backend commands; there is no generic task/build runner.
- No project template system.

### Terminal
- `terminal.go` / `frontend/src/components/editor/TerminalPanel.tsx` support shell profiles and terminal sessions.
- No compiler/toolchain environment profiles (GCC/Clang/CMake/NASM) and no per-session env injection from selected toolchain.

### Debugger
- No DAP/debugger architecture. Only unrelated "debug" strings (logging level, Android debug cert). No GDB/LLDB integration, no debug UI.

### Toolchain management
- Go has managed installs (`go_install.go`, `go_toolchain.go`). Java/Kotlin use bundled/runtime detection and manual installs. No generic managed archive/toolchain manifest system for native compilers.
- No `docs/TOOLCHAINS/` or C/C++ settings panel.

### NASM
- No NASM detection, install, language module, build integration, or docs.

## Existing features to preserve
- Go/TypeScript/Java/Kotlin toolchains, LSP bridge, format/lint, terminal, Android/JVM/Go panels, workspace persistence.

## Implementation decisions (initial)
- Model C and C++ as separate Monaco language IDs (`c`, `cpp`) but a shared C/C++ toolchain family (`cpp`) for tools where appropriate; resolve `.h` using nearby project/context heuristics.
- Use `clangd` as the primary LSP; configure `--background-index`, `--clang-tidy` (optional), `--query-driver` for managed/selected compilers, and compile_commands discovery.
- Add a real toolchain manager core (manifest/registry, download/checksum, safe extract, atomic install, health checks, selection) with platform-specific providers. Windows managed sources: WinLibs (GCC+MinGW-w64) and LLVM-MinGW (Clang/LLD/libc++/lldb toolset) as explicit verified distributions.
- Do not treat a combined WinLibs archive as "independent GCC and Clang" without inspecting components; expose separate profiles only when binaries/runtime components are present and health-checked.
- Provide simple C/C++ build commands (single-file/project compile) plus CMake/Make/Ninja command integration; do not overwrite existing build files.
- Add terminal environment profiles by injecting PATH/env for selected toolchain session only (no global PATH/registry mutation).
- Debugger: implement honest GDB/LLDB foundation (command resolution, launch config, process control/adapter boundary) and wire executable/debug sessions where feasible; do not claim full DAP UI.
- Windows acceptance tests requiring Windows runtime are documented as not run on Linux.
