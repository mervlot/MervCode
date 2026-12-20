# NASM Integration

## Status (current)
- NASM is detected as a C/C++ ecosystem tool (`nasm --version`) and shown in the C/C++ panel.
- `.asm` / `.nasm` / `.s` are mapped to `asm` in frontend language detection.
- Managed NASM packages are available for Windows amd64 (official 2.16.03 win64
  ZIP) and Linux amd64 (official 2.16.03 source `.tar.gz`, built locally with
  `sh ./configure --prefix=... && make && make install` using the installed C
  compiler/make). Both have pinned SHA-256 checksums and are installable from
  the C/C++ sidebar Tools list and missing-tools modal.

## Build/link
- NASM object generation and linking with C/C++ is supported by command-line workflows through the selected toolchain terminal profile.
- Native project templates should include platform-appropriate formats:
  - Windows x64: `win64`
  - Linux x64: `elf64`
  - macOS x64: `macho64` (when targeted)

## Limitations
- No dedicated NASM Monaco language module/syntax grammar, LSP, diagnostics
  provider, or one-click NASM build UI yet; use terminal/commands.
- Linux NASM managed install requires `sh`, `make`, and a C compiler (used only
  to build the pinned source package). Other platforms use system packages.
