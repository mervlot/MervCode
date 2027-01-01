# Implementation report — IDE-completeness pass

> **Historical snapshot.** Written 2026-12-30 (PR #4) against the tree of that day. Later rounds
> changed the palette (`lib/tokens.ts`), added projects, a frontend test suite and
> CI — read [`CHANGELOG.md`](CHANGELOG.md) for what is true today; this file is kept
> as the record of what the audit found.


**Branch:** `arena/2e9c84e7-mervcode` · **PR:** #4 · **Base:** `main` @ `2915fdb`
**Date:** 2026-12-30 · **Plan followed:** `guide.md` · **Findings:** `docs/AUDIT_SUGGESTIONS.md`

Everything below is implemented and verified on this branch. Each item names the
file, what changed, and how it was checked.

---

## 1. The repo can now verify itself (P0)

### 1.1 CI — `.github/workflows/ci.yml` (new, 150 lines)

| Job | Steps | Blocking |
|-----|-------|----------|
| `frontend` | `pnpm install --frozen-lockfile` → `typecheck` → `test` → `lint` → `build` → upload `frontend-dist` | yes (lint advisory) |
| `go` | download the frontend artifact (needed by `go:embed`) → `go vet ./...` → `go test ./...` | yes |
| `build` | windows / macos / ubuntu matrix: pnpm install, wails CLI v2.12.0, `wails build -nopackage` (`-tags webkit2_41` on Linux), upload artifact | yes |

Every job has a `timeout-minutes` (15–30) so a hung runner fails instead of running
for six hours — the exact fix Dart-Code shipped in [Dart-Code#6330](https://github.com/Dart-Code/Dart-Code/pull/6330).

Two things learned from the first runs, now in the workflow:

- **Build the frontend explicitly** (`pnpm run build` as its own step) and pass
  `-s` (`--skipfrontend`, v2's real flag — `-skipfrontend` does not exist). Letting
  wails infer the frontend directory from the `//go:embed all:frontend/dist/*`
  path failed on a clean runner with `pattern all:frontend/dist/*: no matching files
  found`.
- **Pin the Wails CLI** to the v2.12 that matches `wails.json`; the CLI is not what
  builds the app, `go build` inside `wails build` is.
Lint is `continue-on-error` because the pre-existing Biome backlog (54 errors, all
outside the files this branch touches) is tracked in the audit and should go to zero
separately; a permanently red CI teaches people to ignore CI.

### 1.2 Test harness — Vitest + Testing Library

`frontend/vitest.config.ts`, devDeps `vitest`, `jsdom`, `@testing-library/react`,
`@testing-library/dom`, scripts `test` / `test:watch`. **47 tests, 7 files:**

| File | What it pins down |
|------|-------------------|
| `src/editor/settingsSchema.test.ts` (7) | unique field ids, unique section ids, non-empty labels/descriptions, no empty selects, no inverted slider ranges, a valid default for every select, get/set round-trip, `ALL_SETTING_FIELDS` stays in sync |
| `src/editor/lsp/semanticTokens.test.ts` (6) | legend remapping by name, relative-delta decoding, unknown token types dropped, truncated data ignored |
| `src/editor/lsp/capabilities.test.ts` (6) | `true` vs `{}` capability unions, `textDocumentSync` number/object forms, save-request detection, semantic-token legend requirement |
| `src/hooks/useEditorSettings.test.ts` (12) | merge rules (nested objects merge, unknown keys survive, garbage falls back to defaults), debounced writes, `flush()`, unmount write, quota failure, backend hydration, localStorage seed, workspace-layer merge, layer drop when no workspace is open |
| `src/editor/lsp/connection.test.ts` (4) | **the reconnect leak**: one server per connect, none after `dispose()` during backoff, no second session when `reconnect()` runs mid-flight, pending backoff cancelled by `reconnect()` |
| `src/lib/persistence.test.ts` (7) | legacy key migration, corrupt legacy blob, `projectNameFromPath` on POSIX/Windows/trailing separators |
| `src/lib/theme.test.ts` (5) | palette parsing, dark canvas `#1b1e23` ↔ `27,30,35` (the pair `main.go` pins), storage key, theme guard |

`src/test/monaco-stub.ts` + a `monaco-editor` alias keep the tests hermetic: the
modules under test only need `MarkerSeverity`, `Uri.parse` and `editor.getModel`,
and monaco-editor has no resolvable entry point for Vite's test resolver.

### 1.3 `go test ./...` did not compile

`./gradle_security_test.go:30:35: testing.(*B).Context requires go1.24 or later
(file is go1.23)` — the repository's own suite failed to build with its declared
toolchain. Fixed by using `context.Background()`; `go.mod` stays at `go 1.23.0` so the
Wails CLI v2.12 (pinned in CI) keeps working. Alternative considered and rejected:
bumping `go.mod` to 1.24, which would also force every contributor onto Wails CLI
v2.17.1+ (the trap documented in [vac-track](https://github.com/shiroyasha-gin/vac-track)).

### 1.4 Repository hygiene

- **`skills/` untracked** — 1,352 files, 36 MB, 79% of all tracked files, referenced by
  nothing. `git rm -r --cached` + `.gitignore` entry; the working copy is untouched.
- **Dead dependencies removed**: `@monaco-editor/react` (0 imports — the app uses
  `monaco-editor` directly), `motion` (0), `material-symbols` (0), `react-router-dom`
  (one route). `App.tsx` now renders `<Home />` directly and `main.tsx` no longer wraps
  in `HashRouter`.
- **`ROADMAP/README.md` P0.1** claimed `go.sum` and `pnpm-lock.yaml` were gitignored —
  both are tracked. Corrected, with P0.1/P0.2 marked done and the lint caveat recorded.

---

## 2. Bugs and leaks fixed

| # | Where | Before | After | Test |
|---|-------|--------|-------|------|
| B1 | `editor/lsp/connection.ts:293` | Backoff `setTimeout` handle discarded. `dispose()` left it armed, so it fired `connect()` → `CreateLSPSession()` → **the backend spawned a real language-server process for a dead connection** | `reconnectTimer` field, cleared in `dispose()`/`reconnect()`, callback bails out when disposed | `connection.test.ts` "does not spawn another server when disposed during backoff" |
| B2 | `connection.ts:168` | `reconnect()` during backoff started a second connect loop and orphaned the first transport | `connectInFlight` guard makes `connect()` single-flight | "does not open a second session when reconnect() runs mid-flight" |
| B2b | `connection.ts` `reconnect()` | `this.readyPromise = this.connect()` with no handler → unhandled rejection | `.catch()` attached, same as the constructor | surfaced by the new tests, fixed |
| B11 | `editor/lsp/transport.ts:105` | `ws.onerror` rejected and left the socket referenced | closes the socket and clears `this.ws` | — |
| B4 | `hooks/useFileOps.ts:29` | `jumpToLine` retried 20 × 50 ms with no handle, running past unmount | returns a cancel function; the hook keeps only the latest and cancels on unmount | — |
| B3 | `hooks/useEditorSettings.ts:214` | `JSON.stringify(~200 fields)` + sync `localStorage.setItem` per slider tick | 250 ms debounce, `pagehide`/visibility/unmount flush, exposed `flush()` | "coalesces a burst of changes into one write" |
| B5 | `lsp_bridge.go:224` | session tokens only removed when a socket dialled them — leaked forever otherwise | `createdAt` + `sweepExpiredSessionsLocked` (60 s) + TTL check at consume time | `TestSweepExpiredSessionsDropsStaleTokens` |
| B6 | 13 `exec.Command` sites | probes with no timeout hang the goroutine and the frontend promise forever | `proc.go` `runWithTimeout` / `runWithTimeoutIn` + `WaitDelay`; 10 s probes, 20 s JVM/npm, 30 s format, 120 s lint | `proc_test.go` (output + hung-process kill) |
| B7 | gradle/kpm/android/go-install/cpp build | `exec.CommandContext` killed only the direct child; daemons and compiler grandchildren outlived the app; three subsystems were not in `OnShutdown` at all | `configureProcessTree` (process-group kill / `taskkill /T`) + `StopGradle`/`StopKPM`/`StopAndroidBuild` wired into `OnShutdown` | — |
| B10 | `lsp_bridge.go:163` | `StopLSPBridge` returned after `cancel()` without joining the four session goroutines | `bridge.live` WaitGroup joined with a 5 s bound (`lspShutdownWait`) | — |
| B9 | `main.go` / `Home.tsx:530` | only guard was `beforeunload`, which WebKitGTK largely ignores; no `OnBeforeClose` | `closeguard.go`: `OnBeforeClose` holds the close, emits `mervcode:close-requested`, frontend shows `CloseConfirmDialog` and answers with `DiscardAndClose()`; 5 s fallback quits if the webview never acknowledges | `closeguard_test.go` (5 tests) |
| B8 | `main.go:44`, `index.html`, `ThemeContext.tsx` | three hand-copied background constants (`0,0,0` / `#000` / `255,255,255`) that all disagreed with the `#1b1e23` canvas | `lib/palette.json` is the single source; a Vite plugin injects it into the pre-paint script, `ThemeContext` and `main.go` use it | `theme.test.ts` pins the pair |

The B1/B2 fix follows the upstream pattern rather than inventing one: track a
disposed flag, cancel the pending timer, and never restart a disposed client —
exactly what Dart-Code did for its "zombie analysis server" ([Dart-Code#6330](https://github.com/Dart-Code/Dart-Code/pull/6330))
and what vscode-languageclient's `CloseAction.DoNotRestart` contract expresses
([languageserver-node#1496](https://github.com/microsoft/vscode-languageserver-node/issues/1496)).
The close guard follows the shape three Wails apps converged on independently
([vervet#359](https://github.com/blacktau/vervet/pull/359),
[plainshelf#1099](https://github.com/voilelab/plainshelf/pull/1099),
[luz-writer#115](https://github.com/benyallan/luz-writer/pull/115)).

---

## 3. Settings that behave like an IDE's

- **`settings.go`** (new, ~250 lines): `GetSettings`, `SaveSettings` (validated JSON
  object, pretty-printed, **atomic write** via temp file + rename, unknown keys
  preserved), `GetWorkspaceSettings`, `SaveWorkspaceSettings`, `MergeSettings`,
  `ExportSettings`, `ImportSettings`.
- **Layering**: user file at `<config>/mervcode/settings.json`, workspace layer at
  `<root>/.mervcode/settings.json` merged over it — **objects merge key by key, scalars
  and arrays replace**, workspace wins. This is VS Code's rule
  ([code.visualstudio.com/docs/configure/settings](https://code.visualstudio.com/docs/configure/settings)).
- **User-only keys**: `defaultShell` and `terminal.*` are stripped from the workspace
  layer, mirroring VS Code's `machine`-scoped keys — a repository you open must not be
  able to choose which binary MervCode runs.
- **Frontend**: `useEditorSettings(workspaceRoot)` hydrates from the backend, keeps
  `localStorage` as an offline mirror, seeds the file from `localStorage` on first
  run, exposes `flush()` and `reload()`, and returns the merged effective settings plus
  `hasWorkspaceOverrides`. Edits always land in the user layer.
- **UI**: Settings panel footer gains **Export** / **Import** (via the existing
  `SaveFileDialog`/`FileDialog` bindings, with inline status) and a notice when the
  project overrides settings.
- **Bindings**: `frontend/wailsjs/go/main/App.{d.ts,js}` extended for the new methods
  (the generator needs the Wails CLI, which is not in this sandbox; the entries match
  the generated format exactly and are alphabetical like the rest).

8 Go tests cover the merge rules, the user-only keys, round-trips, atomic-write path,
export/import, and the rejection of non-object payloads.

---

## 4. Verification (all run on this branch)

```
pnpm --dir frontend install --frozen-lockfile   ✓
pnpm --dir frontend run typecheck               ✓  (tsc --noEmit)
pnpm --dir frontend run test                    ✓  47 passed / 7 files
pnpm --dir frontend run build                   ✓  vite build
go build ./...                                  ✓
go vet ./...                                    ✓
go test ./...                                   ✓
gofmt -l <touched files>                        ✓  clean
biome check <touched files>                     ✓  clean
```

The Go toolchain was not available in the sandbox, so one was installed locally
(Go 1.27.5 from a wheel) with a scratch `GOPATH` and local `replace` directives for
`golang.org/x/{sys,crypto}` — **none of that touches the repository**; `go.mod` and
`go.sum` are unchanged.

The same five jobs were then run on GitHub itself (run
[53061847135](https://github.com/mervlot/MervCode/actions/runs/53061847135)):
frontend ✓, Go ✓, and `wails build` ✓ on **Linux, Windows and macOS**. That is the
first time this project has compiled for all three targets from a clean checkout. Biome reports 54 errors repo-wide, all pre-existing and none
in the files this branch touches.

---

## 5. Deliberately deferred (each is its own branch)

From `guide.md` Phase 5 and the audit's §3, in priority order:

1. **Git write ops** — stage/unstage, hunk diff, commit, push/pull, branch switch. The
   panel is read-only and the backend exposes only `GitStatus`.
2. **Problems panel + `tasks.json` runner** — problem matchers, default build task, run
   task, task terminals. All the per-language runners already emit structured output.
3. **DAP debugger** — dlv and CodeLLDB are already detected; the client and UI are not.
4. **Test Explorer** — parse `go test -json`, `cargo ... --format json`, JUnit XML.
5. **Workspace symbols + `$/progress` UI**, split editors, breadcrumbs, regex search.
6. **Terminal session persistence, shell integration, profiles from config.**
7. **Extension manifest loader, theme import, remote/SSH, auto-update, packaging.**
8. **Lint backlog to zero** so the CI lint step can stop being advisory.

---

## 6. Web sources consulted

- Monaco model/provider lifecycle and disposal — [claudify.tech](https://claudify.tech/blog/claude-code-monaco-editor), [microsoft/monaco-editor](https://github.com/Microsoft/monaco-editor), [sorobanide-studio/stellar-ide#91](https://github.com/sorobanide-studio/stellar-ide/issues/91)
- React 19 effect cleanup (timers, listeners, sockets, `AbortController`) — [sitepoint.com](https://www.sitepoint.com/react-useeffect-cleanup-patterns/), [appxiom.com](https://www.appxiom.com/blogs/react-memory-leaks-useeffect-cleanup/), [debugly.dev](https://debugly.dev/reviewing-useeffect-missing-cleanup/)
- LSP client shutdown/restart races — [Dart-Code#6330](https://github.com/Dart-Code/Dart-Code/pull/6330), [languageserver-node#1496](https://github.com/microsoft/vscode-languageserver-node/issues/1496), [languageserver-node#1999](https://github.com/microsoft/vscode-languageserver-node/issues/1999)
- Wails v2 lifecycle and the unsaved-changes close guard — [wails.io events](https://wails.io/reference/events/), [spf13/go-skills wails](https://github.com/spf13/go-skills/blob/main/wails/SKILL.md), [vervet#359](https://github.com/blacktau/vervet/pull/359), [plainshelf#1099](https://github.com/voilelab/plainshelf/pull/1099), [luz-writer#115](https://github.com/benyallan/luz-writer/pull/115)
- Wails CI matrix (webkit2_41, CLI pinning) — [wails-build-action](https://github.com/marketplace/actions/wails-build), [vac-track](https://github.com/shiroyasha-gin/vac-track), [wails-desktop-kit](https://github.com/wanstu/wails-desktop-kit)
- Settings scope/precedence rules — [code.visualstudio.com/docs/configure/settings](https://code.visualstudio.com/docs/configure/settings), [systemcraftpress](https://systemcraftpress.com/blog/vscode-user-vs-workspace-settings/), [microsoft/vscode#255775](https://github.com/microsoft/vscode/issues/255775)
- What a "complete IDE" is expected to do — [code.visualstudio.com UI docs](https://code.visualstudio.com/docs/editing/getting-started/userinterface), [DEV Community guide](https://dev.to/farhadrahimiklie/visual-studio-code-the-complete-guide-for-developers-in-2025-fd9), [calmops setup guide](https://calmops.com/web/vs-code-setup-guide/)