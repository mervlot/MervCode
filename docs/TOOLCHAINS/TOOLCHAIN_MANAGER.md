# Toolchain Manager

MervCode manages language toolchains through backend Go services exposed to the frontend via Wails bindings.

## C/C++ managed toolchains and tools

Implemented in `cpp_toolchain.go` and `cpp_toolchain_manager.go`.

### Capabilities
- Detect system compilers (`gcc/g++`, `clang/clang++`, C-only installs) and
  managed installs; dedupe resolved compiler pairs; verify `--version`.
- Catalog host-tailored packages (`CppToolchainCatalog()` returns only packages
  matching the running `GOOS`/`GOARCH`; `cppManagedCatalog()` holds the full
  pinned catalog):

  **Compiler toolchains**
  - Windows amd64: WinLibs GCC + MinGW-w64 (UCRT), SHA-256
    `d41933cef13113018418d7b596319c2ed59a567395bbb87afe27a171e111d553`
  - Windows amd64: LLVM-MinGW (Clang/LLVM/lld/lldb + MinGW-w64 target libs,
    including clangd, clang-format, clang-tidy), SHA-256
    `261608a483d74809848de10b08b4c13e43a7d2a8fa25c0aead39717aba6ac812`

  **Standalone tool packages (clangd required; others optional)**
  - Windows amd64 and Linux amd64: `clangd` 22.1.1 (official LLVM wheel),
    `clang-format` 23.1.8, `clang-tidy` 23.1.7, `cmake` 4.5.1, `ninja` 1.13.2
  - Windows amd64: `nasm` 2.16.03 (official win64 ZIP)
  - Linux amd64: `nasm` 2.16.03 (official source `.tar.gz`, built locally with
    `sh ./configure --prefix=...`, `make`, `make install` using the installed
    C compiler and make; 8-minute build timeout)
  - Every catalog entry has a pinned SHA-256. Packages are keyed by
    architecture (`amd64`); other OS/arch combinations use system package
    managers.

- Download archives over HTTPS (redirects must stay HTTPS).
- Verify downloaded SHA-256 against the pinned catalog digest; refuse packages
  with missing/invalid checksums or mismatched downloads.
- Extract safely:
  - ZIP and `.tar.gz` archives.
  - Reject absolute paths, drive-qualified/backslash traversal, `..`
    segments, colons in path segments, symlinks/hardlinks/special entries,
    oversized archives (>200k entries or >8 GiB extracted).
  - Normalize file modes (executables `0755`, regular files `0644` on Unix).
- Normalize tool package layouts before activation:
  - Wheel `data/bin/<tool>` directories are kept in place so adjacent
    `data/lib`/`data/share` resources remain resolvable.
  - Root-level binaries (Ninja) or nested version directories (NASM) are moved
    into a `bin` directory.
- Validate staging layouts before activation:
  - Compiler toolchains require `gcc`+`g++` or `clang`+`clang++`+`clangd`
    plus adjacent `include`/`lib` directories.
  - Tool packages require the named primary executable (`clangd`,
    `clang-format`, `clang-tidy`, `cmake`, `ninja`, `nasm`).
- Install atomically (validate staging dir, move old install aside, rename
  staging to final, restore old install if validation/registry save fails).
- Register install manifests in `MervCode/toolchains/toolchain-registry.json`,
  including `category`/`tool`/`buildKind` package metadata and `health`.
- Resolve tools from the selected toolchain first, then managed bins, macOS
  extra dirs, then PATH. Managed bin discovery skips hidden download dirs,
  `.staging`, and `.backup` directories.
- Uninstall managed packages after verifying the stored path is inside
  MervCode's toolchain root.
- Expose selected toolchain config in `MervCode/cpp.json` (atomic temp+rename).
- No global PATH/registry modification; env is injected per LSP/terminal/build
  command (`PATH`, `CC`, `CXX`).

### Install UI
- **C/C++ sidebar panel** (`CppPanel.tsx`):
  - Platform-tailored catalog fetched from `CppToolchainCatalog()`.
  - Tools section shows `clangd` (required) and optional `clang-format`,
    `clang-tidy`, `cmake`, `ninja`, `nasm` with detected status and one-click
    Install/Reinstall buttons for missing tools.
  - Managed installs section lists the current OS/arch packages with
    install/remove actions, installed bin paths, and progress events.
- **Missing-tools modal** (`ToolchainPrompt.tsx`):
  - For C/C++, shows compiler toolchain packages (when no compiler is
    detected), the required/optional tool rows with per-tool Install buttons
    from the OS-tailored catalog, and an Install Required action when the
    backend reports `autoInstallable`.
  - Refreshes tool status/manifests after each install without closing so
    optional tools can be added in the same dialog.
- `installCppTools()` installs missing required managed packages;
  `InstallManagedCppToolchain(id)` installs any catalog package.

### Install layout

Default root (config dir):

```text
MervCode/toolchains/
  toolchain-registry.json
  gcc/<id>-<version>/...
  clang/<id>-<version>/...
  tools/<id>-<version>/...      # standalone tool packages; bin dirs discovered
```

Each manifest stores `installPath`, the final `binDir`, `actualSha256`,
`health`, and package metadata.

### Safety / integrity
- HTTPS download; non-HTTPS URLs and redirects rejected.
- SHA256 verified for every download against pinned catalog checksums.
- Archive extraction rejects absolute paths, `..` traversal, backslash/drive
  traversal, colons in segments, symlinks/hardlinks/special entries, and
  oversized archives.
- Install uses temp download + staging + validated finalize with backup/restore.
- Failed extraction/finalize/save cleans staging and removes partial downloads.
- Manifest validation re-checks root containment and expected binaries.
- Health checks verify required binaries are executable and not directories
  (Unix execute bits; Windows `.exe` extensions).

### Verification / Limitations
- Linux amd64: catalog, checksum pinning, ZIP and `.tar.gz` extraction safety,
  tool layout normalization, manifest validation, tool resolution/status/env,
  real Linux wheel extraction/validation/execution (clangd 22.1.1,
  clang-format 23.1.8, clang-tidy 23.1.7, CMake 4.5.1, Ninja 1.13.2) and the
  real NASM 2.16.03 source build (`./configure && make && make install`) were
  exercised and passed on this Linux host.
- Windows amd64: actual download/install/execution was **not** run on a
  Windows host in this Linux session. Catalog/checksum checks, ZIP extraction
  safety, manifest/containment validation, and extraction/layout inspection of
  the real Windows archives/wheels (`clangd.exe`, `clang-format.exe`,
  `clang-tidy.exe`, `cmake.exe`, `ninja.exe`, `nasm.exe`) were validated on
  Linux. Windows runtime execution remains unverified until run on Windows.
- 7z extraction is not implemented (catalog uses zip/tar.gz assets).
- Signature verification is not implemented; integrity relies on pinned
  SHA-256 over HTTPS.
