# Security

This document describes trust boundaries, process execution, and the concrete
attack surface of the current code. It is an audit, not a certification. No
penetration test was performed.

## Threat model

MervCode runs with the user's full privileges and opens untrusted project trees.
The realistic threats are:

1. A malicious repository that triggers unsafe file operations or tool execution.
2. Another local process interacting with the loopback LSP bridge.
3. Malicious content rendered in the WebView (XSS → binding calls).
4. Supply-chain risk from global tool installs and vendored binaries.
5. Secret leakage through logs or persisted workspace state.

## Trust boundaries

```mermaid
flowchart LR
    subgraph Host[User machine, user privileges]
        UI[WebView / React]
        GO[Go backend]
        TOOLS[gopls, tsserver, prettier, eslint, git, adb]
        FS[(User filesystem)]
        NET[(Maven Central)]
    end
    UI -- Wails bindings --> GO
    GO -- os/exec --> TOOLS
    GO -- read/write --> FS
    KPM[KPM module] -- HTTPS --> NET
    GO -- loopback WS --> UI
```

- The WebView is trusted to call any binding; there is no per-method permission
  gate.
- Workspace content is untrusted.
- External binaries are trusted by name/PATH, not by hash or signature.
- The LSP bridge is loopback-only but token-authenticated only.

## Process execution

| Call site | Command source | Input influence |
| --- | --- | --- |
| `toolchain_manager.go` `InstallTools` | fixed installer args from registry | None from file paths. |
| `toolchain.go` `FormatDocument`/`LintDocument` | registry command + file path | **File path and content are passed to tools.** |
| `lsp_bridge.go` | resolved toolchain command | Project root as cwd. |
| `func.go` `GitStatus` | `git` | `rootPath` passed as `-C` argument (not a shell). |
| `adb.go` | `adb` | Serial/property values are separate argv entries. |
| `typescript_lsp.go` | `npm root -g` | None. |

Commands are executed with `exec.Command`/`exec.CommandContext` and **argv arrays**,
not a shell string. This avoids classic shell injection. Residual risks:

- A path beginning with `-` could be interpreted as a flag by some tools.
- Tools themselves may interpret project configuration (e.g. ESLint config,
  `golangci-lint` config, tsconfig) that the repository controls. Linting or
  formatting a hostile repo can execute plugins or load arbitrary config.
- `findToolBinary` trusts `PATH`; a poisoned `PATH` selects a malicious binary.
- Installers run global package managers; a compromised registry/package executes
  code with user privileges.

## LSP bridge

- Binds a loopback HTTP listener on an ephemeral port.
- Requires a 16-byte random hex token (32 characters) minted per session
  (`CreateLSPSession`).
- **No origin check, no additional auth, no TLS.**
- Tokens are single-use in intent; any local process that observes the URL while it
  is live could attach.
- The bridge spawns whichever binary the toolchain resolves, with the project root
  as working directory. A malicious repository cannot change the command, but it
  can influence server behavior through project files.

Mitigations to consider: bind explicitly to `127.0.0.1`, verify `Origin`, expire
tokens aggressively, and log connection attempts.

## File and path handling

- All file operations accept absolute paths from the frontend; there is no
  workspace-root jail. A compromised renderer could read/write anywhere the user
  can.
- `ResolveFileReference` normalizes and cleans paths and resolves relative links
  against the source file; it does not restrict results to the workspace.
- Writes are not atomic (no temp-file + rename), so a crash can truncate a file.
- Delete is permanent; there is no trash integration.
- Symlinks are followed by `os.Stat`/`os.ReadDir`; there is no loop or escape
  protection in search/watcher beyond OS behavior.

## Secrets and logging

- `lib/backendLog.ts` traces every Wails call and summarizes arguments, truncating
  strings to 300 characters. **It is enabled by default at startup**, so file
  content fragments and paths can appear in the WebView console.
- LSP logging summarizes payloads and truncates document text, but hover/definition
  results and file paths are visible in the Inspector and console.
- KPM supports repository credentials in `kpm.json`; those are read from the
  manifest. Do not commit manifests containing credentials. No secret store or
  environment indirection is implemented.
- No telemetry or crash uploader exists, so nothing is sent off-device by the app
  itself. KPM contacts Maven repositories directly.

## Supply chain

- `runtime/` ships large third-party JVMs/JARs (JDTLS, Kotlin LSP, ktfmt, ktlint,
  SpotBugs, Checkstyle, google-java-format). Their provenance and checksums are not
  verified at runtime.
- `external/zed/` was a full vendored editor under GPL; it was removed from the
  working tree on 2026-12-20 after confirming no code/test/build references.
- Global tool installs (`go install …@latest`, `npm install -g …`) are unpinned and
  execute remote code by design.
- `go.sum` and `frontend/pnpm-lock.yaml` were previously **gitignored**; the
  patterns were removed from `.gitignore` on 2026-12-20. Both files are present but
  still untracked and must be committed with the next change set.
- `pnpm audit --prod` on 2026-12-20 reports 43 advisories in the current dependency
  tree (3 critical, 19 high, 20 moderate, 1 low), including `form-data`, `lodash`,
  `vite`, `react-router`, `brace-expansion`, `nanoid`, `postcss`, `source-map-js`,
  `glob`, `qs`, `request`, `tough-cookie`, and `uuid`. Several are build-time or
  transitive `material-icon-theme`/tooling paths; none were upgraded in this audit.

## WebView content risks

- Markdown preview is not implemented; images render from data URIs and SVG content
  is inlined via `encodeURIComponent`. Inline SVG can carry scripts; treat opened
  SVG files as untrusted.
- File-link resolution opens local files by path; it does not execute them.
- No Content-Security-Policy is configured in `index.html` in the audited source.

## Hardening applied 2026-12-20

- KPM coordinate validation (`internal/coord`) rejects traversal/separator input
  from `kpm.json`, POMs, metadata, and `kpm.lock` before path or URL construction.
- KPM `Fetcher` repository-provenance map is mutex-protected; cache and metadata
  writes use unique temp files + atomic rename.
- `gradle.go` downloads require HTTPS and HTTPS-only redirects and enforce a 2 GiB
  limit; `unzip` rejects traversal, symlinks, non-regular entries, and archives
  over 100,000 entries or 4 GiB extracted. `go_install.go` tar extraction has the
  same entry/size caps.
- `SearchInWorkspace` stops globally when `maxSearchResults` is reached.
- Removed stray tracked binaries/logs/zero-byte files, unused `pending/` drafts,
  and the unreferenced GPL `external/zed/` tree. `go.sum` and
  `frontend/pnpm-lock.yaml` are no longer gitignored.

Residual risks: KPM still accepts artifacts when no checksum sidecar is published;
POMs are not checksum-verified by design; LSP session tokens remain in memory for
the bridge lifetime; MervCode saves remain non-atomic; `runtime/` provenance is
unverified; frontend dependency audit findings remain pending upgrades.

## Prioritized security actions

| Priority | Action |
| --- | --- |
| P0 | Commit `go.sum` and `frontend/pnpm-lock.yaml` (both unignored but still untracked). |
| P0 | Gate `installBackendTracing()` behind a dev flag so file content is not logged in production. |
| P1 | Bind the LSP bridge to `127.0.0.1` explicitly and validate `Origin`. |
| P1 | Add a workspace-root containment check for file operations, or document the deliberate full-disk access model. |
| P1 | Done: `external/zed/` removed (4,006 files); document/verify `runtime/` licenses. |
| P2 | Verify bundled runtime checksums or pin versions with hashes. |
| P2 | KPM cache/metadata writes now use unique temp files + rename; MervCode file saves are still non-atomic. Add a trash path for delete. |
| P2 | Sanitize rendered SVG or open it as text by default. |
| P3 | Add a CSP and disable remote content in the WebView. |
| P3 | Add dependency and secret scanning to CI. |

## Reporting

There is no `SECURITY.md` contact at the repository root. Add one with a private
reporting channel before publishing releases.

## Related

- [`../BACKEND/LSP_BRIDGE.md`](../BACKEND/LSP_BRIDGE.md)
- [`../BACKEND/FILE_SYSTEM.md`](../BACKEND/FILE_SYSTEM.md)
- [`../DEVELOPMENT/TESTING.md`](../DEVELOPMENT/TESTING.md)
