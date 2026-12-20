# GDB / LLDB / Rust Debugging

## Status

**No full DAP debugger UI is implemented** (no launch/attach UI, breakpoints,
stack/scopes/variables, or debug adapter client).

- `gdb`/`lldb` are detected as external tools for C/C++ toolchain profiles and
  exposed in C/C++ environment data.
- Rust debugging support is intentionally limited to what the current app
  architecture can honestly provide: no CodeLLDB integration, no DAP client, and
  no dedicated Rust debugger UI.

## Current implementation

- C/C++ toolchain profiles select a debugger command (`gdb` for GCC profiles,
  `lldb` preferred for Clang where available).
- Terminal profiles provide a real toolchain environment for running `gdb`/`lldb`
  manually.
- Rust: the Rust sidebar panel and `RUST.md` document that debugging is not
  integrated. Rust tooling is detected (`rustc`, `cargo`, `rustup`,
  `rust-analyzer`, `rustfmt`, Clippy), and the `rust:selected` terminal profile
  injects the selected Rust/Cargo environment, so `rust-gdb`/`rust-lldb`
  wrappers (when installed with the host toolchain) can be launched manually from
  the integrated terminal.
- Host observation (Linux development machine): `rust-gdb` exists and delegates
  to GNU `gdb`; `rust-lldb` exists as a wrapper but `lldb` is not installed, so
  it fails with `lldb not found! Please install it.` CodeLLDB is not installed
  or referenced by MervCode.

## Investigated Rust debugging options

- **CodeLLDB**: a VS Code debug adapter; it requires a DAP client and VS Code
  extension host integration, neither of which exists in MervCode. No CodeLLDB
  dependency or binding was added.
- **LLDB / `rust-lldb` / `rust-gdb`**: usable as external CLI tools only. Adding
  MI/CLI parsing for breakpoints/stack/variables would be a new debugger
  subsystem, not part of the existing architecture, and is not implemented.
- **DAP**: MervCode has no DAP transport, adapter launcher, or debug UI. A future
  implementation would need a reusable DAP client layer (spawn adapter over
  stdio/TCP, initialize/launch/attach, setBreakpoints, threads/stackTrace/
  scopes/variables, evaluate, continue/step, terminate) and a debug sidebar.

## Not yet complete

- No full DAP debugger UI (breakpoints/variables/stack panels wired to DAP).
- No CodeLLDB or `lldb-dap` adapter integration.
- No Rust-specific debug launch configuration (`cargo build` + debugger
  attach/launch, target selection, arguments).
- No source mapping/breakpoint synchronization or debug console.

## Required next step

Add a reusable DAP adapter layer (launch/attach, breakpoint sync, threads/stack/
scopes/variables, source mapping) and connect GDB/LLDB and CodeLLDB/dap adapters
as appropriate per platform. Until then, documentation and UI must not claim
IDE debugging support.

## Related

- [`../LANGUAGES/RUST.md`](../LANGUAGES/RUST.md)
- [`../Tooling.md`](../Tooling.md)
- [`../PLATFORM/README.md`](../PLATFORM/README.md)
