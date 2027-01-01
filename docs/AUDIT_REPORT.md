# Repository Audit Report — 2026-12-20

> **Historical snapshot.** Written 2026-12-20 against the tree of that day. Later rounds
> changed the palette (`lib/tokens.ts`), added projects, a frontend test suite and
> CI — read [`CHANGELOG.md`](CHANGELOG.md) for what is true today; this file is kept
> as the record of what the audit found.


Environment: Linux (`x86_64`), `go1.24.4`, `pnpm 12.23.0`, `node` on PATH.
Scope: entire MervCode repository (root Go module, React/TypeScript frontend,
`KPM/` standalone Go module, `runtime/`, tracked artifacts, docs/config) plus
preservation of pre-existing uncommitted C/C++/Go feature work. No commits, pushes,
branches, `wails dev`, or long-lived watchers were started.

## 1. Baseline established before audit changes

| Check | Baseline result |
| --- | --- |
| `go vet ./...` (root) | PASS |
| `go test -count=1 ./...` (root) | PASS (~16.9s) |
| `go test -race -count=1 ./...` (root) | PASS |
| `KPM/go vet ./...` | PASS |
| `KPM/go test -count=1 ./...` | PASS |
| `pnpm --dir frontend run typecheck` | PASS |
| `pnpm --dir frontend run build` | PASS (~20.9s; large-chunk warning) |
| `pnpm --dir frontend run lint` | FAIL: 115 errors, 50 warnings, 3 infos (103 files; pre-existing) |

Confirmed baseline risks included a KPM concurrent map write, unvalidated Maven
coordinates, unsafe/unbounded archive extraction and HTTP downloads in Gradle/Go
install paths, inefficient search early-stop, stray tracked binaries/logs/drafts, and
a 106 MB unreferenced GPL vendored tree (`external/zed/`).

## 2. Confirmed bugs fixed (root cause, fix, regression test)

1. **KPM `Fetcher.repoUsed` concurrent map race** (`KPM/internal/resolver/fetch.go`)
   - Root cause: parallel install workers wrote `f.repoUsed[...]` while
     `RepositoryFor` read it with no synchronization (`concurrent map writes` fatal
     risk under `-race`).
   - Fix: protect the map with `sync.Mutex` via `recordRepoUsed` / `RepositoryFor`.
   - Regression test: `KPM/internal/resolver/security_test.go`
     `TestConcurrentFetchRecordsRepoUsedSafely` (run under `-race`).

2. **KPM coordinate path traversal** (`kpm.json`, POM/BOM, `kpm.lock`, metadata,
   cache, classpath, resolver/install)
   - Root cause: untrusted `group`/`artifact`/`version`/`classifier`/`ext` values were
     concatenated into cache paths, `libs/` paths, and repository URLs; `..`,
     separators, drive letters, or empty versions could escape intended directories.
   - Fix: new `KPM/internal/coord` validator applied at config load, lockfile load,
     classpath build, metadata cache/network helpers, cache `Path`/`Store`/
     `StoreChecksum`/`VerifyOnDisk` (with root containment check), installer plan,
     resolver graph nodes, BOM loading, POM/artifact fetch, and repository metadata
     fetch. Invalid values are rejected before network/path use.
   - Regression tests: `KPM/internal/coord/coord_test.go`,
     `KPM/internal/config/security_test.go`,
     `KPM/internal/lockfile/security_test.go`,
     `KPM/internal/classpath/security_test.go`,
     `KPM/internal/cache/security_test.go` (path escape and invalid Store),
     `KPM/internal/resolver/security_test.go` (invalid coordinates never hit HTTP).

3. **KPM shared fixed temp filenames on cache/metadata writes**
   - Root cause: `Cache.Store` and metadata cache wrote a deterministic `path+".tmp"`
     then renamed; concurrent writers could truncate/race each other and leave stale
     temp files; metadata writes were non-atomic.
   - Fix: unique `os.CreateTemp` files in the destination directory, `0644` chmod,
     close, and rename; metadata cache now uses atomic `writeCacheFile`.
   - Regression test: `TestStoreConcurrentSamePath` in
     `KPM/internal/cache/security_test.go` (16 concurrent writers, verifies no errors
     and no leftover temp files).

4. **Gradle downloads and archive extraction** (`gradle.go`, `go_install.go`)
   - Root cause: `fetchText`/`downloadWithProgress` accepted plain HTTP and
     cross-scheme redirects with no download size bound (and panicked on nil progress
     callback); `unzip` had only a naive prefix check with no entry/extracted-size
     caps, no symlink/non-regular rejection, and could follow such entries; `untarGz`
     had no entry/size caps.
   - Fix: `requireHTTPSURL` + HTTPS-only redirect policy, 2 GiB download cap, nil
     progress guard; `unzip` now uses `unzipWithLimits` (100,000 entries / 4 GiB
     extracted, traversal/link/special-file rejection, bounded copy with exact size
     check); `untarGz` enforces the same entry/size limits.
   - Regression tests: `gradle_security_test.go`
     (`TestFetchTextRejectsNonHTTPS`, `TestDownloadWithProgressRejectsNonHTTPS`,
     `TestUnzipRejectsSymlinkEntry`, `TestUnzipRejectsParentTraversal`);
     `search_and_archive_test.go`
     (`TestUnzipLimits`, `TestUntarGzRejectsTraversalAndLinks`).

5. **`SearchInWorkspace` early-stop bug** (`func.go`)
   - Root cause: returning `filepath.SkipDir` from a file callback only skips the
     parent directory and the walk continues traversing unrelated directories.
   - Fix: return `filepath.SkipAll` at both cap checks.
   - Regression test: `TestSearchInWorkspaceCapsResults` in
     `search_and_archive_test.go`.

## 3. Security audit summary

### Verified safe / unchanged
- **Command execution**: backend process launches use `exec.Command`/
  `exec.CommandContext` with argv arrays; no shell-string interpolation found. The
  Windows Gradle `.bat` path uses `cmd.exe /c`, but task names are restricted by the
  task regex (`[A-Za-z0-9_:\\-.]+`), preventing shell metacharacters.
- **Frontend XSS sinks**: grep found no `dangerouslySetInnerHTML`, `innerHTML`,
  `eval`, `document.write`, `srcDoc`, or `javascript:` URL usage (only the Monaco
  language key `javascript`). Residual inline-SVG handling is unchanged.
- **Archive link handling**: root `unzip`/`untarGz` now reject symlinks/hardlinks;
  extraction bounds prevent zip bombs larger than the stated limits.

### Fixed security issues
- KPM coordinate path traversal and cache-root escape (section 2.2).
- KPM concurrent map race and non-atomic cache/metadata writes (2.1, 2.3).
- Gradle plain-HTTP download/redirect and missing size limits (2.4).
- Root Go archive/Gradle extraction traversal, symlink, and resource-limit gaps (2.4).
- `.gitignore` no longer excludes `go.sum` or `pnpm-lock.yaml` (both lockfiles are
  present; they remain untracked and should be committed).

### Residual security risks (not fixed in this audit)
| Risk | Evidence / note |
| --- | --- |
| Frontend dependency advisories | `pnpm --dir frontend audit --prod --json` exited 1: **43 advisories** (3 critical, 19 high, 20 moderate, 1 low) across 177 prod dependencies / 221 total. Critical packages: `form-data`, `lodash`, `vite`; high also includes `react-router`, `brace-expansion`, `nanoid`, `postcss`, `source-map-js`. No upgrades applied. |
| Go standard library / module advisories | `govulncheck ./...` (installed to `/tmp/opencode/bin`, not repo) exited 3: root **30 reachable** stdlib vulns (local Go 1.24.4; fixes in 1.24.8/1.24.9), 38 imported but not called, 21 required but not called; KPM **39 reachable** stdlib vulns (Go 1.25.1; fixes in 1.25.2/1.25.3), 12 imported not called, 14 required not called. Remediate by building with a patched Go toolchain. |
| KPM checksum policy | Artifacts still accepted when repository publishes no `.sha1`/`.sha256`/`.md5` sidecar; POMs deliberately not checksum-verified. |
| LSP bridge | Session tokens remain in `bridge.sessions` for lifetime of bridge (no expiry); token appears in returned URL and connection logging; loopback listener has no Origin check (documented). |
| MervCode file operations | Deliberate full-disk access from trusted WebView; saves are non-atomic; no trash/undo. |
| `runtime/` supply chain | Bundled JVMs/JARs are active and unverified for provenance/checksums; `runtime/` remains ignored/untracked. |
| Global tool installs | `go install ...@latest` / npm global installs remain unpinned by design. |
| Frontend lint debt | `pnpm lint` still reports 115 errors / 50 warnings (pre-existing; no mass formatting applied). |

## 4. Deletion log (proven-unnecessary tracked files removed)

All deleted paths were confirmed unreferenced by Go/frontend/tests/scripts (repo-wide
search; only historical documentation mentions remained) and are tracked, so they
remain recoverable from git history/working tree diff. Total: **4,020 tracked files**.

| Path(s) | Evidence / why removable |
| --- | --- |
| `.github/.ini` (0 B), `.github/.js` (285,447 B minified JS), `.github/i.js` (778 B stub) | No workflow/CI config; `.github/` contained only these stray stubs; no references. |
| `merv-code.exe` (~25 MB PE32+ Windows build output) | Generated Wails binary, not source; no rep references (docs mention build output only). |
| `wails-err.log`, `wails-out.log` | Generated runtime logs; `.gitignore` intends logs to be untracked. |
| `w.csv` (0 B), `frontend/errors.txt` (0 B), `frontend/tsc-errors.txt` (0 B) | Empty stray artifacts; no references. |
| `pending/jdtls.go`, `pending/kotlin.go`, `pending/kpm_lsp.go`, `pending/ktfmt.go`, `pending/ktlint.go` | `package pending` fully commented drafts; no imports or references; `go test ./...` passes without package. |
| `external/zed/` (4,006 tracked files, ~106 MB) | Vendored GPL Zed source not imported/linked/referenced by any build, test, script, or source outside documentation; docs already marked it unused/GPL-incompatible. Removed entire tree. |

**Retained intentionally (not proven safe to delete):**
- Untracked generated `KPM/kpm`, `KPM/kpm.exe`, `KPM/app.jar` (ignored `KPM/` module;
  not removed to preserve the user's local build artifacts).
- Active `runtime/` bundled runtime tree (Java/Kotlin tooling; ignored by git).
- Pre-existing user feature work: `demo/go-only/`, `opencode.json`, `skills/`, C/C++/Go
  source/tests/docs.
- Untracked lockfiles `go.sum`, `frontend/pnpm-lock.yaml` kept (now unignored).

## 5. Files changed / added by this audit

Root module (tracked/untracked mix):
- Modified: `func.go`, `gradle.go`, `.gitignore`, `docs/README.md`,
  `docs/CHANGELOG.md`, `docs/PLATFORM/README.md`, `docs/SECURITY/README.md`,
  `docs/ROADMAP/README.md`, `docs/PROJECT_OVERVIEW.md`,
  `docs/PACKAGE_MANAGER/README.md`, `docs/DEVELOPMENT/README.md`,
  `docs/KPM/KPM_STORAGE.md`, `docs/KPM/KPM_ARCHITECTURE.md`.
- Modified untracked feature file: `go_install.go` (tar extraction limits; the file
  itself predates this audit).
- New tests: `gradle_security_test.go`, `search_and_archive_test.go`.
- New report: `docs/AUDIT_REPORT.md`.
- Deletions: section 4 (4,020 tracked files).

KPM module (entire `KPM/` tree is gitignored and untracked in git):
- New: `KPM/internal/coord/coord.go`, `KPM/internal/coord/coord_test.go`,
  `KPM/internal/cache/security_test.go`, `KPM/internal/config/security_test.go`,
  `KPM/internal/lockfile/security_test.go`,
  `KPM/internal/classpath/security_test.go`,
  `KPM/internal/resolver/security_test.go`.
- Modified: `KPM/internal/cache/main.go`, `KPM/internal/metadata/main.go`,
  `KPM/internal/config/main.go`, `KPM/internal/lockfile/main.go`,
  `KPM/internal/classpath/main.go`, `KPM/internal/resolver/fetch.go`,
  `KPM/internal/resolver/install.go`, `KPM/internal/resolver/main.go`.

## 6. Verification results (final, after all changes)

| Command | Result |
| --- | --- |
| `gofmt -l <touched Go files>` (root + KPM) | Clean (no output) |
| `go vet ./...` (root) | PASS |
| `go build ./...` (root) | PASS |
| `go test -count=1 ./...` (root) | PASS (`ok merv-code 9.024s`, `internal/logging 0.015s`) |
| `go test -race -count=1 ./...` (root) | PASS (`ok merv-code 15.029s`) |
| `go vet ./...` (KPM) | PASS |
| `go build ./...` (KPM) | PASS |
| `go test -count=1 ./...` (KPM) | PASS (all packages; `compiler` 46.696s) |
| `go test -race -count=1 ./...` (KPM) | PASS (all packages; `compiler` 28.984s) |
| `pnpm --dir frontend run typecheck` | PASS |
| `pnpm --dir frontend run build` | PASS (`built in 28.03s`; existing >500 kB chunk warning) |
| `pnpm --dir frontend run lint` | FAIL (exit 1; 115 errors, 50 warnings, 3 infos in 103 files — pre-existing) |
| `pnpm --dir frontend audit --prod --json` | exit 1 (43 advisories: 3 critical, 19 high, 20 moderate, 1 low) |
| `/tmp/opencode/bin/govulncheck ./...` (root) | exit 3 (30 reachable stdlib vulns; see section 3) |
| `/tmp/opencode/bin/govulncheck ./...` (KPM) | exit 3 (39 reachable stdlib vulns; see section 3) |

Focused regression tests passed both without and with `-race` for the new KPM
packages and root security tests.

## 7. Documentation updates

- `docs/PLATFORM/README.md`: `external/zed/` marked removed; packaging decision
  updated.
- `docs/SECURITY/README.md`: supply-chain/audit results, hardening list, residual
  risks, prioritized actions updated.
- `docs/ROADMAP/README.md`: P0.4 marked completed (licensing inventory for `runtime/`
  remains).
- `docs/PROJECT_OVERVIEW.md`, `docs/DEVELOPMENT/README.md`,
  `docs/PACKAGE_MANAGER/README.md`: repository tree/cleanup/lockfile notes updated.
- `docs/KPM/KPM_STORAGE.md`, `docs/KPM/KPM_ARCHITECTURE.md`: coordinate validation,
  unique temp + atomic rename, mutex-protected provenance.
- `docs/CHANGELOG.md`, `docs/README.md`: audit update and report link.

## 8. Verification limits / unverified work

- Windows and macOS builds/runtimes were not exercised (Linux host only); Windows
  `.bat` Gradle execution and Windows WebView2 behavior remain UNVERIFIED here.
- macOS managed package catalogs/installers remain uncataloged/unverified.
- No `wails dev`, no `wails build`, no long-lived watchers, no commits/branches/pushes.
- Real Maven Central end-to-end installs during this audit were not re-run; resolver
  concurrency/security tests use local `httptest` servers.
- Frontend dependency upgrades and Go toolchain upgrades were not applied; advisory
  findings remain open and documented above.
- `pnpm lint` failure is pre-existing debt; changed files were not mass-formatted.

## 9. Final Git status (as left by this audit)

- Working tree remains uncommitted (no commits/branches created).
- Summary after writing this report:
  - **4,020 tracked deletions** (`D`): section 4 cleanup.
  - **103 modified tracked files** (`M`): pre-existing C/C++/Go/docs/frontend feature
    work plus this audit's `func.go`, `gradle.go`, `.gitignore`, and doc edits.
  - **28 untracked entries** (`??`): pre-existing feature work (`cpp_toolchain*.go`,
    `go_*.go`, `demo/go-only/`, `skills/`, `opencode.json`, docs, frontend files)
    plus this audit's untracked `gradle_security_test.go`,
    `search_and_archive_test.go`, `docs/AUDIT_REPORT.md`, and now-visible lockfiles
    `go.sum` and `frontend/pnpm-lock.yaml`.
- `KPM/` source changes and tests live in the gitignored/untracked `KPM/` module and
  therefore do not appear in `git status`; they are present on disk (all tests pass).
