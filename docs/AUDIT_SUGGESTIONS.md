# MervCode — IDE completeness audit & suggestions

> **Historical, with a status note.** The findings below were written on 2026-12-29;
> later rounds (palette, projects, CI, tests) are recorded in [`CHANGELOG.md`](CHANGELOG.md).
>
> **Implemented (2026-12-30, branch `arena/2e9c84e7-mervcode`).** Every bug/leak in
> §2 and §5, the whole of §4.1–§4.5 (persistence ownership, config schemas for
> settings, tests, CI), and the repo-hygiene items are done — see `guide.md` and
> `docs/CHANGELOG.md`. Still open and deliberately deferred: Git write ops,
> tasks/problems, DAP, test explorer, workspace symbols/progress UI, split
> editors, terminal persistence, extensions, remote, packaging (§3 and §6).

**Scope:** read-only audit of `main` @ `2915fdb` (PR #3 merge) on branch `arena/2e9c84e7-mervcode` (`e2322b6`).
**Date:** 2026-12-30. Originally a proposal-only report; the items listed in the status note above were implemented on the same branch.
**Scale:** 118 frontend TS/TSX files ≈ 23,930 LOC · 58 Go files ≈ 23,793 LOC (18 `*_test.go`).

### Method / limits
- Static reads + grep sweeps: timers, listeners, observers, `EventsOn` call sites, Monaco provider registrations, `exec.Command`, `go func`, `signal.Notify`, `os.Open`/`Close` pairing, `JSON.parse`, `localStorage`, dependency usage, docs vs reality.
- **Not run:** `go test` / `gofmt` (no Go toolchain in this sandbox), browser/E2E (no browser). Go findings are by inspection and marked **[verify]**.
- MervCode is already ahead of most Electron editors in two areas: the LSP layer is unusually careful (capability gating, request cancellation, priority queue, per-URI routing, one-shot provider registration), and the settings system is fully data-driven (163 labelled fields across 8 sections) rather than hand-built per control.

---

## 1. Executive summary — the 8 highest-leverage moves

| # | Move | Why now | Effort |
|---|------|---------|--------|
| 1 | Add CI + a frontend test harness | 23.9k LOC of React/TS with **zero** tests and **zero** workflow files. Every regression you've fixed in rounds 1–3 could have been caught by a test. | 2–3 days |
| 2 | Fix the LSP reconnect backoff timer leak (B1/B2) | A disposed LSP connection still spawns a real language-server process after teardown. ~20 lines. | 1–2 h |
| 3 | Settings: workspace layer + JSON view + export/import + editable keybindings | This is the single feature that most separates "editor" from "IDE", and 60% of the plumbing (schema-driven sections, search, reset, deep merge) already exists. | 2–4 days |
| 4 | Git: stage / unstage / diff / commit / push | Source Control panel is read-only today; the backend exposes only `GitStatus`. Users will leave the app for this. | 2–4 days |
| 5 | Tasks runner (`tasks.json`) + Problems panel | `go build`, `cargo clippy`, `gradle`, `tsc` already run and emit structured diagnostics — they just have no shared home or problem-matcher normalization. | 2–3 days |
| 6 | DAP debugger (dlv / CodeLLDB / java) | `dlv` and CodeLLDB are already detected and installable; the debug UI + DAP client are the last big "IDE" checkbox. | 5–8 days |
| 7 | Repo hygiene: drop `skills/`, trim 4 dead deps | 1,352 tracked files / 36 MB of third-party design references sit in the repo (79% of tracked files). Clone weight, biome noise. | 30 min |
| 8 | Test Explorer + per-language settings + terminal session persistence | Literally the repo's own priority roadmap (`FeatureMatrix.md` → "Priority roadmap"). | 2–5 days |

---

## 2. Confirmed bugs & leaks

### B1 · HIGH · LSP reconnect timer is never stored, so `dispose()` does not stop it
`frontend/src/editor/lsp/connection.ts`

- `handleDisconnect` schedules the backoff retry at `:293` inside `this.readyPromise = new Promise(... setTimeout(() => this.connect()...))` — the handle is discarded.
- `dispose()` (`:174`) sets `this.disposed = true`, closes the transport and fails pending requests, but never clears that timer.
- When the timer fires it calls `connect()` (`:195`), which first awaits `WebSocketTransport.connect(...)` → `CreateLSPSession(...)` (`transport.ts:93`). **The backend mints a session token and, once the socket connects, spawns the language server process** (`lsp_bridge.go:305` `exec.CommandContext`). Only after that does the `if (this.disposed)` guard close the transport.
- Net effect: disposing an LSP connection during a backoff window still spawns an LSP server + WebSocket, and resets `_status` to `connecting` on a dead object. Repeatable on every tab close during a crash loop.

**Fix (suggested):** keep `private reconnectTimer: ReturnType<typeof setTimeout> | undefined`, assign at `:293`, `clearTimeout` + `undefined` at the top of `dispose()`, and bail out inside the callback if `this.disposed`.

### B2 · MEDIUM · `reconnect()` during backoff starts a second connect loop → orphaned transport
Same file: `reconnect()` (`:168`) sets `restartCount = 0` and calls `this.connect()` immediately, without clearing a pending backoff timer from B1. Both flows then run: two `CreateLSPSession` calls, two transports, and `this.transport` keeps only the newest — the older socket and its language server leak until the server dies. Fix falls out of B1: clear the timer in `reconnect()` too (and guard against a double `connect()` in flight).

### B3 · MEDIUM · Settings are written to `localStorage` on every slider tick
`frontend/src/hooks/useEditorSettings.ts:214-218`

```ts
useEffect(() => {
  save(settings);           // JSON.stringify(~200 fields) + sync localStorage write
}, [settings]);
```

Dragging a slider fires a change per pixel → a synchronous stringify + disk-backed `setItem` on the main thread per tick. Small in absolute terms, but it is on the interaction path and it gets worse with every setting you add.

**Fix (suggested):** debounce 250 ms, flush on `pagehide`/unmount, and — better, see §4 — move persistence to a Go-owned JSON file so the same file can be exported, versioned and layered per workspace.

### B4 · LOW · `jumpToLine` polling loop is never cancelled
`frontend/src/hooks/useFileOps.ts:29-44` — `setTimeout(tryReveal, 50)` up to 20 times with no handle, so the chain keeps running after the tab or component is gone (guarded by `editorRefs.current?.[path]`, so it is a bounded ≤1 s waste rather than a crash). Fix: pass an `AbortSignal`/`cancelled` flag, or check a mounted ref.

### B5 · MEDIUM [verify] · LSP session tokens never expire in `bridge.sessions`
`lsp_bridge.go:224` inserts `bridge.sessions[token] = &lspSession{...}`; the only deletion is the one-shot consume in `handleLSPWebSocket` (`:234-236`). A `CreateLSPSession` that is never dialled (crashed frontend, cancelled promise, or exactly the B1 leak) leaves an entry in the map forever. Entries are small (token → lang/root), so this is a slow unbounded growth rather than an acute leak, but combined with B1 it grows on every teardown during a crash loop.
**Fix (suggested):** store `createdAt` and sweep entries older than ~60 s, or delete on a timer per token.

### B6 · MEDIUM [verify] · Toolchain probes use `exec.Command` with no timeout
A probe that hangs (corrupt install, GUI prompt, network filesystem, credential prompt) hangs the frontend promise and its goroutine forever. Sites: `cpp_toolchain.go:778, 791, 980, 1314, 1350` · `jdk.go:433` · `rust_process_windows.go:17` · `toolchain.go:589, 661` · `typescript_lsp.go:109` · `func.go:698, 704, 709` (git).
**Fix (suggested):** one helper `runWithTimeout(ctx, ms, name, args...)` built on `exec.CommandContext`, default 5–10 s for probes; use `context.WithTimeout` + `cmd.WaitDelay` so killed pipes don't block.

### B7 · MEDIUM [verify] · Shutdown misses gradle / kpm / go-install / single-file builds; children outlive the parent
`main.go:OnShutdown` stops watcher, terminals, android monitor, scrcpy, Go runs, Rust runs, LSP bridge. Gradle (`gradle.go:571`), KPM (`kpm.go:268`), go-install (`go_install.go:49` registry) and the C++/single-file build paths are **not** registered for shutdown — they only die because `a.ctx` is cancelled at exit. `exec.CommandContext` kills the direct child only: `gradle` leaves its daemon, `go install` leaves compiler children, `taskkill /T` is used only in the go/rust run paths. Long builds can therefore survive the app.
**Fix (suggested):** a single `App.stopAllTasks()` registry (run id → cancel + process-tree kill) covering every long-running runner, called from `OnShutdown`; reuse the existing tree-kill helper.

### B8 · LOW · Three sources of truth for the native window background
- `main.go:44` `BackgroundColour: options.NewRGB(0, 0, 0)`
- `frontend/index.html:8-16` inline `#000` / `#fff` per `data-theme`
- `contexts/ThemeContext.tsx:34-36` `WindowSetBackgroundColour(255,255,255)` / `(0,0,0)`

Meanwhile the app's dark canvas is `#1b1e23` (`index.css`), so every resize / startup flash paints pure black and then cross-fades to the real canvas. Also the `index.html` inline script duplicates the theme read done in `readStoredTheme()`.
**Fix (suggested):** one palette module exporting `canvas` per theme; use it for the `WindowSetBackgroundColour` calls and inline it into `index.html` at build time (or accept one flash and only fix the constant). Dark: `27,30,35`; light: `255,255,255`.

### B9 · LOW/VERIFY · Unsaved-changes guard relies on `beforeunload`, which Wails webviews don't reliably honour
`frontend/src/pages/Home.tsx:530-540` registers `beforeunload`. WebView2 (Windows) honours it for JS dialogs; WebKitGTK (Linux, your `webkit2_41` tag) largely does not, and there is no `OnBeforeClose` hook in `main.go`. Closing the window with dirty tabs can silently drop edits on Linux/macOS.
**Fix (suggested):** Go-side `OnBeforeClose` that queries the frontend for `dirtyCount` (an existing `useTabManager` value) and returns `true` to cancel, mirroring the `DiscardChangesDialog` copy.

### B10 · LOW [verify] · LSP bridge goroutines are never awaited
`lsp_bridge.go:163-179` `StopLSPBridge` cancels contexts and closes the server, but the four goroutines started per session (`drainLSPStderr:357`, `wsToStdio:360`, `stdioToWS:364`, `cmd.Wait:370`) are never joined. The process exits immediately afterwards, so this is a cleanliness/latency issue (and it makes shutdown races easy to misread), not a leak. Adding a `sync.WaitGroup` per session + `Wait()` in `StopLSPBridge` (bounded by a timeout) removes a class of shutdown flakes.

### B11 · LOW · `WebSocketTransport` error path rejects without closing
`transport.ts:105` `ws.onerror = () => reject(...)` — the socket is left in CONNECTING/OPEN and `this.ws` keeps it, so a failed `connect()` can leave a socket behind until GC (the close handler will fire later and call `handleDisconnect`, which is mostly harmless but noisy). Close + null in the `onerror` handler.

### What is already solid (no action)
- Providers register exactly once: `lsp/providers.ts:103` (`registeredLanguages`), `monaco/apply.ts:20`, `monaco/linkProvider.ts:217` (`registered` flag), `monaco/setup.ts:12` (`initialized`). No per-mount registration — the classic Monaco provider leak is not present.
- Every `EventsOn` call site returns an unsubscribe (Home, all toolchain panels, Explorer, SourceControl, Terminal, BuildSection, MirrorSection, ToolchainPrompt, AndroidPanel).
- `terminal.go:521-536` deletes from the map under lock *before* closing the PTY — correct ordering, no double-free.
- `search` / `git status` / `explorer` requests all use request-id guards against stale responses.
- Monaco TS diagnostics are intentionally disabled with a documented reason (`setup.ts:180-190`) — good call.
- `lib/debug.ts`, `lib/logging.ts`, `lib/backendLog.ts` give you an opt-in trace + log pipeline most small editors never have.

---

## 3. Feature gaps — what "a complete IDE" still needs

Status is what the code shows today, not what the docs claim.

| Area | Has | Missing (proposed) | Effort |
|------|-----|--------------------|--------|
| **Settings** | 163 fields, 8 sections, search, reset, deep-merge, auto-save modes, Monaco mapping | Workspace layer (`.mervcode/settings.json`, VS Code-compatible keys), per-language overrides, JSON editor view, export/import, profile/sync, editable keybindings (today the Shortcuts section is a read-only `<kbd>` list, `SettingsPanel.tsx:196-215`), schema for future fields, setting *values* searchable by key | 2–4 d |
| **Editor** | Tabs, dirty dots, discard dialog, minimap, per-file models, LSP features | **Split editors** (no `split` anywhere in `src`), breadcrumbs (none), sticky scroll, zen mode, tab overflow scroll, `Ctrl+P` prefix modes (`@` symbols, `:` line, `#` workspace) — quick open has no prefixes today, go-to-line (there is a `jumpToLine` helper but no palette command for it) | 2–5 d |
| **Problems / search** | Search panel (literal, debounced, 300 cap, grouped) | **Problems panel** (no component; only LSP Inspector's diagnostics tab), regex / case / whole-word / include-exclude globs in search, replace-in-files, streaming results | 1–3 d |
| **Git** | Read-only `GitStatus` (branch + files) | Stage/unstage, hunk diff, commit, push/pull/fetch, branch switch, conflict markers, diff editor (Monaco ships one), gutter blame, `.gitignore` respect, commit message templates | 2–4 d |
| **Debugging** | `dlv` detected/installable; CodeLLDB detected | **DAP client + debug UI**: breakpoints gutter, call stack, variables, watch, step over/into/out, launch.json + attach config, `dlv dap` for Go, CodeLLDB for Rust/C, java debugger for JVM, expression evaluation | 5–8 d |
| **Testing** | `go test` / `cargo test` / gradle test run as tasks with output | **Test Explorer**: parse results (go test `-json`, cargo `libtest --format json`, JUnit XML), pass/fail gutter, run/debug single test from editor | 3–5 d |
| **Tasks** | Per-language action buttons in each panel (build/run/test/check/clippy) | `tasks.json` (VS Code-compatible) + task runner with problem matchers, default build task, "Run Task", task terminals, background tasks (`watch`) | 2–3 d |
| **Terminal** | xterm + go-pty, multi-tab, settings, exit events | Session persistence across restart (your own roadmap item), shell integration (command marks, jump-to-prompt), profiles from config, split terminals, task terminals, link activation to editor | 2–4 d |
| **Workspace** | Root + tabs restore, watcher, `workspace_state` | Cursor/scroll/splits restore (roadmap says partial), multi-root, `.code-workspace`, workspace trust dialog, recently-opened list, per-workspace terminal cwd memory | 2–4 d |
| **Extensions** | Language/toolchain registry (`editor/monaco/registry.ts`, Go toolchain registry) | A real extension point: `contributes`-style manifest (languages, commands, keybindings, themes, toolchain providers, task definitions) loaded from a `~/.mervcode/extensions` dir. Do **not** attempt the VS Code API surface — a narrow declarative manifest + command registry covers 90% of what users want from an extension | 5–10 d |
| **Theming** | Dark/light, `--vscode-*` token override | Theme picker + import of VS Code themes (`.json` → Monaco + CSS vars), custom accent, icon theme picker, per-window zoom | 2–3 d |
| **Remote/collab** | — | SSH remote / devcontainer attach (the biggest platform-reach item), Live Share-style collab (probably out of scope) | large |
| **Packaging** | `wails build` only | Auto-update + version channel, code signing, MSIX/`.dmg`/AppImage packaging, portable zip, first-run wizard, crash-report upload | 2–5 d |

Already tracked as Todo in your own `FeatureMatrix.md`, worth keeping the list honest: workspace symbols, `$/progress` UI, dynamic capability registration, persistent terminal sessions, per-language settings, settings export/import, mock LSP tests, E2E desktop tests.

---

## 4. "Settings or software framework?" — what to actually adopt

Short answer: **don't adopt a UI framework** — React 19 + Tailwind + Radix + cmdk is already the right stack and a rewrite would cost months. The gaps that feel like "we need a framework" are really **three concrete decisions plus two test frameworks**:

1. **Persistence ownership (settings).** Today: `localStorage` in the webview (`useEditorSettings.ts:196`). A webview store is invisible to the backend, cannot be exported, is per-install-profile, and is wiped if the webview data dir resets. Move to a Go-owned file (`<config>/mervcode/settings.json`) exposed as `GetSettings`/`SaveSettings`, keep the same schema, and add a *workspace layer* (`<root>/.mervcode/settings.json`) merged over the user layer, with VS Code key names where they exist (`editor.fontSize`, `editor.tabSize`, `editor.formatOnSave`, `files.exclude`…). That single change unlocks: JSON view, export/import, "where is this value coming from" UI, per-language overrides, and versioned migrations.
2. **Config schemas: reuse VS Code's, don't invent them.** `tasks.json`, `launch.json`, `settings.json`, `keybindings.json` — adopting the *schema* (not the implementation) means every existing project's `.vscode/` folder already works, and users' muscle memory transfers. `tasks.json` + problem matchers is the highest-value one; `launch.json` (with `type: go` → dlv) is what makes the debugger land naturally.
3. **Extension model: declarative manifest, not an API.** A `mervcode.extension.json` with `contributes` (languages, grammars, commands, keybindings, themes, task/toolchain definitions) + a `activate(api)` hook limited to registering commands/providers. This is the "software framework" you're reaching for, and it's maybe 800–1500 lines plus a registry — versus a VS Code API shim, which is a multi-year project.
4. **Testing framework: Vitest + Testing Library (+ a fake LSP server harness).** Prioritise the pure modules you already isolated: `toMonacoOptions`, `settingsSchema`/`mergeSettings`, `semanticTokens`, `capabilities`, `documentSync`, `protocol`, `connectionRegistry`, `apply`. `@testing-library/react` for `SettingsPanel` / `SourceControlPanel` / command palette. Add Playwright later for the built app (or `vite preview` + a `window.mervcode` mock) for E2E smoke.
5. **CI framework: GitHub Actions, 3-OS matrix.** You have no `.github/workflows` at all. A single workflow: `pnpm install --frozen-lockfile` → `typecheck` → `lint` → `test` → `build` → `go vet ./...` → `go test ./...` → `wails build` on windows-latest / macos-latest / ubuntu-latest (webkit2_41 tag on Linux). That also finally validates your own P0.1 acceptance criteria.
6. **Optional, only if it hurts:** Zustand for cross-panel shared state (tabs, workspace, settings, run registry) — today `Home.tsx` (956 LOC) owns most of it and threads props down; TanStack Query for dedupe/cancel of Wails calls. Neither is needed yet; add one only after the first real bug caused by prop threading.

Also worth knowing: Wails v2's guidance is that bound methods are **untrusted input** — validate arguments, never build shell commands or paths from raw frontend strings, and keep secrets in Go. Worth a sweep of the toolchain/run entry points (`git`, `gradle`, `cargo`, `adb`, path joins) with that lens, since `rootPath` and `path` arguments come from the frontend everywhere.

---

## 5. Dependency & repository hygiene

| Item | Detail | Action |
|------|--------|--------|
| `skills/` | 1,352 tracked files, **36 MB**, 79% of all tracked files — third-party design-reference skill dumps (`ui-ux-pro-max`, `awesome-design-md`, `genjutsu`). Referenced by nothing in `AGENTS.md`, `README.md` or code. | `git rm -r --cached skills` + add to `.gitignore`, replace with a `scripts/fetch-skills.sh` if you still want them locally. Biggest single clone-size win available. |
| Dead deps | `@monaco-editor/react` (0 imports — you use `monaco-editor` directly), `motion` (0), `material-symbols` (0), `react-router-dom` (used by exactly one route `/` in `App.tsx`). | Remove; or add real routes if you plan a second view. |
| Icon bloat | 6 libraries: `lucide-react` (13 files), `react-icons` (3), `@tabler/icons-react`, `bootstrap-icons` (font CSS, 2), `material-icon-theme` (glob), `material-symbols` (0). | Keep `lucide-react` + `bootstrap-icons` + `material-icon-theme`; drop the rest. Bundle size drops meaningfully. |
| `frontend/dist` in repo? | **Verified: 0 tracked files** — the build output is correctly ignored. Nothing to do. | — |
| `ROADMAP/README.md` P0.1 | Claims `go.sum` and `pnpm-lock.yaml` are gitignored. Both **are tracked** and `.gitignore` no longer lists them. | Update the doc — the roadmap's #1 blocker is already fixed. |
| `.git` size | 73 MB for a 24k-LOC frontend + 24k-LOC backend. Largely explained by `skills/`. | `git gc` after removing it. |

---

## 6. Suggested sequencing (three PRs, each independently mergeable)

1. **PR A — Trust & hygiene (≈1 day).** CI workflow (3-OS), Vitest + first tests for the pure modules, B1/B2 LSP timer fix, B3 settings debounce, remove `skills/` + dead deps, fix the ROADMAP claim. *Everything else becomes safer after this.*
2. **PR B — Config & Git (≈3–5 days).** Go-owned settings file + workspace layer + JSON view + export/import, editable keybindings, then git stage/diff/commit/push on the backend + panel.
3. **PR C — Tasks & Problems (≈2–3 days).** `tasks.json` runner + problem matchers, Problems panel fed by LSP diagnostics *and* build/lint output, "Run Task" in the palette.
4. **Then** DAP debugger (the big one), Test Explorer, per-language settings, terminal persistence.

If you only pick one thing from this document, pick **PR A**: with zero tests and zero CI, every future fix in this codebase is unverified by construction — and that is the actual reason the last three rounds needed human eyes.

---

## 7. External sources consulted (best practice)

- Monaco model/provider lifecycle and disposal rules — [claudify.tech/blog/claude-code-monaco-editor](https://claudify.tech/blog/claude-code-monaco-editor), [github.com/Microsoft/monaco-editor](https://github.com/Microsoft/monaco-editor), real-world "providers re-registered per mount" bug report — [sorobanide-studio/stellar-ide#91](https://github.com/sorobanide-studio/stellar-ide/issues/91)
- React 19 effect cleanup: timers, listeners, sockets, `AbortController` — [sitepoint.com/react-useeffect-cleanup-patterns](https://www.sitepoint.com/react-useeffect-cleanup-patterns/), [appxiom.com/blog/react-memory-leaks-useeffect-cleanup](https://www.appxiom.com/blogs/react-memory-leaks-useeffect-cleanup/), [debugly.dev/reviewing-useeffect-missing-cleanup](https://debugly.dev/reviewing-useeffect-missing-cleanup/)
- What a "complete IDE" is expected to do (settings layers, tasks, debug, extensions, keybindings) — [code.visualstudio.com/docs/editing/getting-started/userinterface](https://code.visualstudio.com/docs/editing/getting-started/userinterface), [dev.to — VS Code complete guide 2025](https://dev.to/farhadrahimiklie/visual-studio-code-the-complete-guide-for-developers-in-2025-fd9), [calmops.com/web/vs-code-setup-guide](https://calmops.com/web/vs-code-setup-guide/)
- Wails v2 architecture, events, untrusted-frontend rule — [wails.io/reference/events](https://wails.io/reference/events/), [spf13/go-skills — wails skill](https://github.com/spf13/go-skills/blob/main/wails/SKILL.md), [schoolofweb.net/en/posts/wails-practice-1](https://schoolofweb.net/en/posts/wails-practice-1/)