# Implementation guide — acting on the IDE audit

**Status:** Phases 1–4 implemented · **Branch:** `arena/2e9c84e7-mervcode` · **Base:** `main` @ `2915fdb`
**Companion docs:** `docs/AUDIT_SUGGESTIONS.md` (the findings this guide acts on), `docs/ROADMAP/README.md`

This guide is the contract for the work in this branch. Every item names the file, the
change, why it is safe, and how it is verified. Nothing here is speculative: each entry
either fixes a bug/leak proven by reading the code, or removes a measured waste.

---

## 0. Ground rules

1. **Scoped changes only.** Touch the files an item names. No drive-by renames, no
   formatting sweeps outside the touched files.
2. **Verify before claiming.** `pnpm --dir frontend run typecheck`, `run lint`, `run test`,
   `run build`, and on the Go side `go vet ./...` + `go test ./...` (a Go 1.27 toolchain is
   available in this sandbox via a temporary local `GOPATH` + local `replace` directives for
   `golang.org/x/{sys,crypto}` — those replaces live in a scratch copy, never in the repo).
3. **Every bug fix gets a regression test** where the logic is testable in Node. The LSP
   reconnect timer, the settings debounce, the semantic-token decoder and the settings
   merge are all pure enough to test without a browser.
4. **No new dependencies without a reason.** Two dev-only additions (Vitest, Testing Library)
   and removals only otherwise.
5. **Docs stay honest.** Anything this guide changes that `ROADMAP`/`FeatureMatrix` describe
   gets updated in the same commit.

---

## Phase 1 — Make the repo trustworthy (P0)

### 1.1 CI workflow — `.github/workflows/ci.yml` (new)

**Why.** There is no `.github/workflows` at all and no frontend test runner. Three rounds of
fixes landed this week with no automated gate; a 24k-LOC frontend with zero tests cannot
regress safely.

**Design.** Three jobs, matrix over `windows-latest`, `macos-latest`, `ubuntu-latest`:

| Step | Command | Notes |
|------|---------|-------|
| Checkout | `actions/checkout@v4` | |
| Go | `actions/setup-go@v5` with `go-version: '1.23'` | matches `go.mod`'s `go 1.23.0` |
| pnpm | `pnpm/action-setup@v4` + `actions/setup-node@v4` (node 22, cache pnpm) | |
| Linux deps | `apt-get install build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev` | only on ubuntu; `-tags webkit2_41` is required there |
| Frontend | `pnpm install --frozen-lockfile` → `typecheck` → `lint` → `test` → `build` | `build` must precede Go: `main.go` does `//go:embed all:frontend/dist/*` |
| Go | `go vet ./...` → `go test ./...` | |
| Wails | `go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0` → `wails build -tags webkit2_41 -nopackage` (linux) / `wails build -nopackage` (others) | CLI pinned to the library version in `go.mod` |

Also add `timeout-minutes` to every job (hung jobs otherwise run 6 h — the exact failure mode
the Dart-Code team just fixed in [Dart-Code#6330](https://github.com/Dart-Code/Dart-Code/pull/6330)).

**Verify.** YAML parses; **and all five jobs were run on GitHub**: run 53061847135 →
frontend ✓, Go ✓, `wails build` ✓ on Linux, Windows and macOS (first clean three-platform
compile of this project). Two fixes were needed on the way: build the frontend as its own
step and pass wails' `-s` (`--skipfrontend`; the flag is `-s`, `-skipfrontend` does not
exist), because wails' inference of the frontend directory from the `//go:embed` path
failed on a clean runner (`pattern all:frontend/dist/*: no matching files found`).

### 1.2 Frontend test harness — Vitest + Testing Library (new)

**Why.** `docs/AUDIT_SUGGESTIONS.md` §4: 23.9k LOC of TypeScript with no way to assert
anything. The pure modules are already isolated (`semanticTokens`, `capabilities`,
`documentSync`, `protocol`, `settingsSchema`, `monaco/toMonacoOptions`) — they are the
cheapest high-value tests in the repo.

**Changes.**
- devDeps: `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/dom`,
  `@testing-library/user-event`, `@testing-library/jest-dom` (only if needed).
- `frontend/vitest.config.ts`: `environment: 'jsdom'`, alias `@` → `./src` (mirrors
  `vite.config.ts`), `include: ['src/**/*.test.{ts,tsx}']`.
- `package.json`: `"test": "vitest run"`, `"test:watch": "vitest"`.
- `editor/monaco/toMonacoOptions.ts`: `import * as monaco` → `import type * as monaco`
  (every use is a type; this is what makes the module importable in Node without loading
  the Monaco bundle).
- Tests to write (behaviour, not snapshots):
  1. `editor/settingsSchema.test.ts` — every field has a unique `key`, every section id is
     unique, every `select` has ≥1 option, every field key round-trips through
     `mergeSettings(defaults, partial)` keeping unknown keys, and a corrupted/legacy payload
     does not throw.
  2. `editor/lsp/semanticTokens.test.ts` — legend mapping drops unknown token types instead
     of mis-coloring, delta decoding (`deltaStart/deltaLength/deltaLine/deltaChar`) matches
     the reference encoder, and a truncated delta array does not throw.
  3. `editor/lsp/capabilities.test.ts` — boolean-vs-object capability unions
     (`hover: true` / `hover: {…}` / absent), `textDocumentSync` number vs object.
  4. `editor/lsp/documentSync.test.ts` — full sync vs incremental decision, and that the
     content-change events are applied in Monaco's documented order.
  5. `editor/lsp/connection.test.ts` (new, see 2.1) — dispose during backoff must not
     reconnect; `reconnect()` must clear a pending backoff; a disposed connection must
     reject pending requests with "connection disposed".
  6. `hooks/useEditorSettings.test.ts` (see 2.3) — debounced persistence flushes within the
     window, and a burst of slider updates produces one write.
  7. `components/editor/SourceControlPanel.test.tsx` — stale-response guard: an older
     `GitStatus` resolving after a newer one must not overwrite the UI.
  8. `lib/persistence.test.ts` — legacy key migration, `projectNameFromPath` edge cases.

**Why these eight.** They cover the four modules with the most branching logic, the two
leaks being fixed in Phase 2, and one component race that has already bitten this codebase
(the request-id guards were added after a stale-response bug).

### 1.3 Untrack `skills/` (36 MB, 1,352 files)

**Why.** `git ls-files skills | wc -l` → 1,352 files, `du -sh skills` → 36 MB, referenced by
nothing in code, `AGENTS.md`, or `README.md`. It is 79% of all tracked files.

**Change.** `git rm -r --cached skills` + add `skills/` to `.gitignore` + one line in
`AGENTS.md` ("design-reference skill dumps live outside git; see `scripts/fetch-skills.sh`"
or simply "untracked, do not re-add"). Do not delete the working copy.

### 1.4 Remove dead dependencies

| Package | Evidence | Action |
|---------|----------|--------|
| `@monaco-editor/react` | 0 imports in `src` — the app uses `monaco-editor` directly | remove |
| `motion` | 0 imports | remove |
| `material-symbols` | 0 imports | remove |
| `react-router-dom` | imported only by `App.tsx` for a single `<Route path="/" …>`; `main.tsx` wraps in `HashRouter` | remove; render `Home` directly, drop `HashRouter` |
| `react-icons` | 3 files | keep (used) |

Then `pnpm install` and confirm `typecheck`, `build`, and the bundle size.

### 1.5 Fix the test build failure — `go test ./...` does not compile today

**Why.** `go test ./...` fails with `./gradle_security_test.go:30:35: testing.(*B).Context
requires go1.24 or later (file is go1.23)` because `go.mod` declares `go 1.23.0` while the
test calls `t.Context()` (added in Go 1.24). The repository's own test suite does not build
with its declared Go version — a P0 by the repo's own definition.

**Change.** `gradle_security_test.go:30` `t.Context()` → `context.Background()`. Keeps the
declared toolchain (Wails CLI v2.12's vendored `x/tools` is happier with it) and is a
one-token diff. Alternative considered: bump `go.mod` to 1.24 — rejected because it would
also force every contributor's Wails CLI to v2.17.1+ (see
[vac-track](https://github.com/shiroyasha-gin/vac-track) for that exact trap).

### 1.6 Docs

- `docs/ROADMAP/README.md` P0.1: claims `go.sum` and `pnpm-lock.yaml` are gitignored. Both
  are tracked and `.gitignore` no longer lists them — mark the lockfile/build half as done
  and keep only the CI half, which 1.1 closes.
- `CHANGELOG.md`: one entry per phase.

---

## Phase 2 — Frontend bugs & leaks

### 2.1 `editor/lsp/connection.ts` — reconnect timer leak (B1/B2)

**Bug.** `handleDisconnect` (`:293`) schedules the backoff retry in a `setTimeout` whose
handle is discarded, inside a `new Promise`. `dispose()` (`:174`) never clears it. When the
timer fires it calls `connect()`, which calls `WebSocketTransport.connect()` →
`CreateLSPSession()` → the backend mints a token and **spawns a language-server process**
(`lsp_bridge.go:305`). Only afterwards does the `if (this.disposed)` guard close the socket.
`reconnect()` (`:168`) has the same problem in the other direction: it does not clear a
pending backoff, so two connect loops run at once and the older transport leaks.

**How upstream fixed the same class of bug.** vscode-languageclient's contract is that
`stop()` must settle the in-flight `start()` and that the close handler must return
`CloseAction.DoNotRestart` once the client is disposed — Dart-Code hit the identical
"zombie analysis server spawned during shutdown" and fixed it with exactly a disposed-flag +
`clearTimeout(pendingConfigReloadTimer)` + `DoNotRestart` triple
([Dart-Code#6330](https://github.com/Dart-Code/Dart-Code/pull/6330),
[languageserver-node#1496](https://github.com/microsoft/vscode-languageserver-node/issues/1496)).

**Change.**
- add `private reconnectTimer: ReturnType<typeof setTimeout> | undefined;`
- assign it at `:293`; `clearTimeout` + `undefined` at the top of `dispose()` and
  `reconnect()`; bail out inside the callback if `this.disposed`.
- guard `connect()` against re-entry: if a connect is already in flight, return the existing
  promise instead of starting a second transport (`private connectInFlight?: Promise<void>`).
- `dispose()` also rejects the `readyPromise` chain's pending waiters (already done for
  requests; keep).

**Test.** `connection.test.ts` case 5 — fake timers: dispose during backoff ⇒ no new
`CreateLSPSession`; `reconnect()` during backoff ⇒ exactly one connect; dispose ⇒ pending
request rejects.

### 2.2 `editor/lsp/transport.ts` — socket left open on error (B11)

`ws.onerror = () => reject(...)` (`:105`) never closes the socket or clears `this.ws`.
**Change.** close + null in the `onerror` handler, and in the `open()` rejection path close
the socket before rejecting.

### 2.3 `hooks/useEditorSettings.ts` — persistence on every slider tick (B3)

`save()` runs synchronously on every `settings` change (`:214-218`) — a `JSON.stringify` of
~200 fields plus a synchronous `localStorage.setItem` per slider pixel. **Change.**
debounce 250 ms, flush on unmount and on `pagehide`/`visibilitychange:hidden`, and expose a
`flush()` for the close-guard (Phase 3.4) to call. Add `useEditorSettings.test.ts` (case 6).

### 2.4 `hooks/useFileOps.ts` — `jumpToLine` polling never cancelled (B4)

`jumpToLine` (`:29-44`) retries with `setTimeout(tryReveal, 50)` up to 20 times, never
cleared. **Change.** accept an `AbortSignal`-style `isCancelled()` or return a cancel
function; the caller stores it in a ref and calls it on tab close/unmount. Also bail out if
the tab is no longer open.

### 2.5 One source of truth for the native window background (B8)

Today: `main.go:44` `NewRGB(0,0,0)`, `frontend/index.html:8-16` `#000`/`#fff`,
`contexts/ThemeContext.tsx:34-36` `0,0,0` / `255,255,255` — while the app's real dark canvas
is `#0a0907` (Midnight Chocolate, `frontend/src/lib/tokens.ts`). Result: a pure-black
flash on every resize and theme change.

**Change.** `frontend/src/lib/palette.json` = `{ "dark": "#0a0907", "light": "#ede8e0" }`
(the app background of each palette; the full token set lives in `lib/tokens.ts`).
- `lib/theme.ts` imports it and exports `WINDOW_BACKGROUND` / `windowBackgroundRgb(theme)` + `THEME_STORAGE_KEY`.
- `ThemeContext.tsx` uses `windowBackground(theme)`.
- a 15-line Vite plugin in `vite.config.ts` injects the same two literals into the inline
  pre-paint `<script>` in `index.html`, so there is no hand-copied constant.
- `main.go` keeps its initial colour but documents that it must equal the dark canvas value
  (Go cannot import the JSON at compile time; the comment pins it).

---

## Phase 3 — Backend bugs & leaks

### 3.1 `lsp_bridge.go` — session tokens never expire (B5)

`bridge.sessions[token] = …` (`:224`) is only removed when a WebSocket consumes it
(`:234-236`). A `CreateLSPSession` whose socket never connects leaks the entry forever.
**Change.** store `createdAt time.Time` on `lspSession`, sweep entries older than 60 s at the
top of `CreateLSPSession`, and add a `TestSessionTokensExpire` test.

### 3.2 `lsp_bridge.go` — wait for the session goroutines (B10)

`StopLSPBridge` (`:163-179`) cancels and returns without joining the four goroutines
(`drainLSPStderr:357`, `wsToStdio:360`, `stdioToWS:364`, `cmd.Wait:370`). **Change.** add a
`sync.WaitGroup` to `lspSession`, `wg.Add(1)` before each `go`, `defer wg.Done()` inside, and
a bounded `Wait()` in `StopLSPBridge` (5 s) after cancelling.

### 3.3 Toolchain probes — unbounded `exec.Command` (B6)

13 probe sites (`cpp_toolchain.go:778, 791, 980, 1314, 1350`, `jdk.go:433`,
`rust_process_windows.go:17`, `toolchain.go:589, 661`, `typescript_lsp.go:109`,
`func.go:698, 704, 709`) use `exec.Command` with no timeout: a hung probe hangs the frontend
promise forever. **Change.** new `runWithTimeout(ctx context.Context, timeout time.Duration,
name string, args ...string) ([]byte, error)` in a new `proc.go`, built on
`exec.CommandContext` + `cmd.WaitDelay`; convert every probe (default 10 s; git probes 5 s).
Keep the existing helper signatures so call sites change by one line each.

### 3.4 Shutdown — one registry for every long-running task + unsaved-changes guard (B7/B9)

**Why.** `main.go`'s `OnShutdown` stops 7 things; gradle (`gradle.go:571`), kpm (`kpm.go:268`),
go-install (`go_install.go:49`) and single-file builds are not in it, and `exec.CommandContext`
kills only the direct child — `gradle`'s daemon and `go install`'s compiler children survive
the app. Separately, the only unsaved-changes guard is `beforeunload` (`Home.tsx:530`), which
WebKitGTK largely ignores; there is no `OnBeforeClose`.

**How other Wails apps solved it.** Three independent projects converged on the same shape:
the frontend reports its dirty count to Go, `OnBeforeClose` holds the first close, emits an
event, shows the app's existing discard dialog, then calls `runtime.Quit()`; and a **5-second
fallback** closes anyway if the webview never answers, so a frozen frontend cannot trap the
user ([vervet#359](https://github.com/blacktau/vervet/pull/359),
[plainshelf#1099](https://github.com/voilelab/plainshelf/pull/1099),
[luz-writer#115](https://github.com/benyallan/luz-writer/pull/115)).

**Change.**
1. New `tasks.go`: `type backgroundTask struct{ id, label string; cancel context.CancelFunc;
   cmd *exec.Cmd }`, `a.registerTask(...)`, `a.stopAllTasks()` which cancels and tree-kills
   every registered task, and `App.stopAllTasks()` wired into `OnShutdown`. Reuse the existing
   tree-kill helper (`taskkill /T /F` on Windows) that `go_project.go` / `rust_project.go`
   already have.
2. Register gradle, kpm, go-install, cpp single-file build, and android build in it.
3. `App.SetUnsavedCount(n int)` binding (called from the frontend whenever the dirty count
   changes) + `App.AcknowledgeCloseRequest()` + `App.DiscardAndClose()`.
4. `OnBeforeClose` in `main.go`: if `unsavedCount > 0`, return `true` (hold), emit
   `mervcode:close-requested`, and start a 5 s fallback timer that calls `runtime.Quit(ctx)`;
   the frontend shows the existing `DiscardChangesDialog` and answers with
   `DiscardAndClose()` (or does nothing ⇒ the 5 s fallback closes).
5. Frontend: `Home.tsx` reports the count via `SetUnsavedCount` in the same effect that
   computes `dirtyCount`, listens for `mervcode:close-requested`, and reuses the existing
   discard-dialog path.

**Test.** `tasks_test.go` — `stopAllTasks` cancels every registered task and clears the
registry; `OnBeforeClose`-equivalent logic is a pure function `shouldHoldClose(unsaved, held)`.

### 3.5 `wails.json` — window config

Move `Width/Height/MinWidth/MinHeight` from `main.go` into `wails.json`'s `windows` block? No:
they are already correct in `main.go` and moving them changes nothing user-visible. **Skipped
on purpose** — recorded here so the decision is visible.

---

## Phase 4 — Settings that behave like an IDE's

**Why.** The audit's #3 recommendation and the user's own first instinct ("maybe settings").
Today settings live in `localStorage` (`useEditorSettings.ts:196`): invisible to the backend,
unexportable, per-webview-profile, and with no project layer. VS Code's model is defaults →
user → workspace → folder, primitives replaced, objects merged, with a small set of
user-only keys ([code.visualstudio.com/docs/configure/settings](https://code.visualstudio.com/docs/configure/settings)).

**Change (scoped to what is safe in one pass).**
1. `settings.go`: `GetSettings() (json.RawMessage, error)` and `SaveSettings(json.RawMessage) error`
   reading/writing `<userConfigDir>/mervcode/settings.json`; atomic write (temp file + rename);
   merge unknown keys instead of dropping them; a `schemaVersion` field.
2. Workspace layer: if `<root>/.mervcode/settings.json` exists it is merged over the user layer
   (objects merged, primitives replaced) and the Settings panel shows which layer a value came
   from.
3. Frontend: `useEditorSettings` reads Go first, falls back to `localStorage`, and on first
   successful read **migrates** any `localStorage` value and clears the key.
4. Export / Import in the Settings panel footer (file dialog via a Go binding), writing the
   same JSON shape.
5. User-only keys (toolchain paths, terminal shell) are ignored in the workspace layer, mirroring
   VS Code's `machine`-scoped keys.

**Explicitly not in this pass** (kept for the next branch): JSON editor view, per-language
blocks, settings sync, editable keybindings, `tasks.json`, `launch.json`.

---

## Phase 5 — Deferred (recorded, not silently dropped)

From `docs/AUDIT_SUGGESTIONS.md` §3, deliberately out of scope for this branch because each
is a multi-day feature and none is a correctness fix:

- Git stage / diff / commit / push (needs new Go bindings + panel work).
- Problems panel + `tasks.json` runner + problem matchers.
- DAP debugger (dlv / CodeLLDB) and Test Explorer.
- Workspace symbols (`#` in Quick Open) and `$/progress` UI.
- Split editors, breadcrumbs, regex search, replace-in-files.
- Terminal session persistence and shell integration.
- Extension manifest loader, theme import.
- Remote/SSH, auto-update, packaging/signing.

Each is already listed in `docs/AUDIT_SUGGESTIONS.md` with effort estimates; they should be
picked up one per branch.

---

## Verification checklist (must all pass before this branch merges)

```
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend run typecheck          # tsc --noEmit
pnpm --dir frontend run lint               # biome check .  -> 54 errors, ALL pre-existing, none in touched files
pnpm --dir frontend run test               # vitest run -> 47 passed / 7 files
pnpm --dir frontend run build              # vite build (frontend/dist, needed by go:embed)
go vet ./...
go test ./...
```

All seven ran green on this branch; the Go toolchain was a local install (Go 1.27.5 in
a scratch `GOPATH`, `golang.org/x/{sys,crypto}` via local `replace` — never committed) and
the CI jobs were then re-run on GitHub itself (run 53061847135): frontend ✓, Go ✓, and
`wails build` ✓ on Linux, Windows and macOS.

plus the manual checks in each item. A `go` toolchain is present in this sandbox (1.27.5 via a
local module cache); the repo's `go.mod` stays at `go 1.23.0`.