# Testing

## Test inventory

### Frontend — Vitest + Testing Library (jsdom)

17 files, 116 tests. Run with `pnpm --dir frontend run test` (watch mode:
`pnpm --dir frontend run test:watch`). `vitest.config.ts` aliases `monaco-editor`
to `src/test/monaco-stub.ts`, so tests never boot a real editor.

| File | Tests | Coverage |
| --- | --- | --- |
| `src/lib/tokens.test.ts` | 13 | Palette ↔ `index.css` parity for every mirrored custom property; hover/active/selection never lean blue; Ice Blue is the only blue in the chrome; the focus ring is Ice Blue; ink on an accent fill clears 4.5:1; no `*-ice` class outside the nine files allowed to use it; `hex8`. |
| `src/lib/projects.test.ts` | 11 | Type ids, panels per type (Android → jvm + android), activity-bar composition per type, folder-name sanitising (mirrors Go), relative time, `shouldShowPicker` (raised explicitly / no project / held while a saved workspace is still being read). |
| `src/lib/theme.test.ts` | 5 | `#rrggbb` → rgb triple, window background `#0a0907` ↔ `10,9,7`, light `#ede8e0`, storage key, theme guard. |
| `src/lib/persistence.test.ts` | 7 | Project-state load/save and normalisation of missing fields (`openDirs`, `toolchains`, `editorState`, `projectType`). |
| `src/editor/viewState.test.ts` | 11 | Per-file cursor/selection/scroll/fold normalisation (drops collapsed selections, no invented column). |
| `src/test/editor-view-state.test.tsx` | 6 | Editor mounts restore and publish view state; quiet placeholders while a file loads. |
| `src/test/editor-save-stability.test.tsx` | 2 | A clean save re-renders nothing; the dirty dot cross-fades instead of swapping nodes. |
| `src/test/project-picker.test.tsx` | 12 | Recent list, create flow with folder preview, an error that keeps the form, open-folder detection, no logo/subtitle, a long scaffold list wraps instead of overflowing, the translucent blurred scrim and centred panel, Escape/outside-click/close-button dismissal (and no dismissal when no project is behind it). |
| `src/test/projects-panel.test.tsx` | 5 | Sidebar Projects tab: every action, type chips, recents, disabled Exit with no project. |
| `src/test/home-projects.test.tsx` | 3 | The window over a live workbench: a recent project opens from it, a recent opens even when the explorer tab is not showing (the request is not lost), and *Exit project* shows the window at once while the watcher is stopped behind it. |
| `src/test/activity-bar.test.tsx` | 5 | Colour-only rail, Ice Blue rule on the open view, panels per project type. |
| `src/editor/lint/runner.test.ts` | 1 | Published diagnostics are not re-published unchanged. |
| `src/editor/lsp/capabilities.test.ts` | 6 | Capability gating from the server's advertised providers. |
| `src/editor/lsp/semanticTokens.test.ts` | 6 | Legend decoding drops unknown token types instead of shifting them. |
| `src/editor/lsp/connection.test.ts` | 4 | Connection lifecycle, reconnect guard, request/response plumbing. |
| `src/editor/settingsSchema.test.ts` | 7 | Settings schema shape and control metadata. |
| `src/hooks/useEditorSettings.test.ts` | 12 | Settings load/merge/update/persist. |

Not covered: no browser/Playwright end-to-end run (CI has no display), no visual
regression, and no Monaco-against-a-real-language-server integration.

### Go (main module)

| File | Coverage |
| --- | --- |
| `workspace_state_test.go` | Registry read/write, corrupt-file backup, normalisation of project state including `projectType` and per-file `editorState`. |
| `project_types_test.go` | Scaffolding for each predefined type (files written, contents, saved type), bad-input rejection (unknown type, empty name, `../escape`, existing folder), marker-file detection order, `SetProjectType` preserving the rest of the state, `ListProjects` newest-first with types; each template ships a runnable demo and a README that says how to run it; the Java demo is already in google-java-format shape; the checkstyle config keeps only correctness checks and is written/reused in the user cache dir. |
| `workspace_test.go` | Nearest-marker resolution, relative and absolute workspace fallback. |
| `closeguard_test.go` | Close guard: hold, acknowledge, discard, 5 s fallback. |
| `settings_test.go` | Settings defaults/merge/validation and workspace settings. |
| `proc_test.go` | Process-tree helpers. |
| `gradle_security_test.go` | Gradle argument hardening. |
| `cpp_toolchain_test.go`, `rust_toolchain_test.go`, `go_toolchain_audit_test.go` | Toolchain detection, install and audit paths. |
| `lsp_bridge_test.go` | Framing, token minting/rejection, duplicate-server suppression. |
| `jvm_fixtures_test.go`, `jvm_tools_test.go`, `jvm_lsp_integration_test.go`, `jdtls_test.go`, `jdtls_hover_integration_test.go`, `kpm_lsp_test.go` | JVM fixtures/tooling, JDTLS hover, KPM bridge files; `jdtls_test.go` also pins the settings shape (nested vs flat `java` map), the runtime matching the project JDK, the muted incomplete-classpath warning, the manifest scan for the minimum JavaSE the bundle needs, the run-JDK choice, and the launch args mirroring the official script (read-only shared config, JVM options before `-jar`, JDK 24 XML limits). `jvm_project_model_test.go` covers the generated `.project`/`.classpath` (written for plain MervCode Java/Kotlin projects, conventional source folders, well-formed XML, idempotent, skipped for Maven/Gradle/hand-written/foreign folders). |
| `search_and_archive_test.go` | Search limits and archive handling. |
| `android_test.go` | ADB/Android helpers. |
| `logging_frontend_test.go`, `logging_lsp_test.go`, `logging_terminal_test.go`, `internal/logging/logging_test.go` | Log redaction, rotation, levels, directory creation. |

### CI (`.github/workflows/ci.yml`)

Five jobs, on every pull request and on `main`:

| Job | What it does |
| --- | --- |
| Frontend (typecheck · test · build) | `pnpm install --frozen-lockfile` → `typecheck` → `test` → advisory `lint` → `build`, then uploads `frontend/dist`. |
| Go (vet · test) | Downloads that artifact, then `go vet ./...` and `go test ./...`. |
| Build (linux / macos / windows) | `wails build -nopackage -s` (`-s` skips the frontend rebuild); Linux adds `-tags webkit2_41`. |

## Commands

```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run test
pnpm --dir frontend run build
go vet ./... && go test ./...
```

## What to test before calling a release "production ready"

### Backend

- Workspace resolution across nested projects, marker creation/removal, cache invalidation.
- Watcher: create/modify/delete/rename, ignored dirs, debounce, cleanup.
- File CRUD: permissions, symlinks, large files, non-UTF-8, conflicting renames.
- Search: limits, binary skip, symlink loops, Unicode/case behavior.
- Git: repo/non-repo/detached/submodule states.
- LSP bridge: token single-use, framing, 32 MiB limit, crash handling, duplicate server stop, stderr drain, shutdown.
- Toolchains: missing/present binaries, installer failures, progress events.
- Terminal: spawn, input, resize, exit, concurrent sessions, shutdown.
- ADB: no adb, no devices, unauthorized/offline, slow getprop.
- Workspace registry: concurrent writes, corrupt JSON, path normalization.
- Projects: scaffolding each type on a read-only parent, name sanitising, detection on a folder with several markers.

### Frontend

- Tab open/close/reorder/dirty state and persistence.
- Active-tab LSP attach/detach; no duplicate servers.
- LSP reconnect/backoff/disable and manual restart.
- Provider mapping for hover/completion/definition/references.
- Diagnostics and lint marker lifecycle.
- Settings deep-merge and every control's effect.
- Command palette and all shortcuts.
- Viewers (image/CSV) and error boundaries.
- Terminal UI events and cleanup.
- Persistence recovery from missing/corrupt state.
- Project window: create each type, open a folder with and without markers, exit and relaunch.
- Palette: both themes in the shell, Monaco and the terminal; Ice Blue only where allowed.

### Cross-platform

- Windows build/run with WebView2.
- Linux/macOS build (CI covers both; needs WebKitGTK 4.1 + `-tags webkit2_41` locally).
- High-DPI scaling and window controls.

### Security

- Path traversal via workspace-relative operations and project names.
- Command injection through file paths/tool args.
- LSP bridge token exposure.
- Installer command execution.
- Workspace registry content handling.

## Suggested next steps for the suite

- Playwright smoke against the built app (or a Vite dev server) for the project window and the palette, where a display is available.
- A Go test that scaffolds every project type into a read-only parent and asserts the refusal path.
- Visual regression snapshots for the dialog and the activity bar, if a browser is ever added to CI.

## Minimum acceptance gate

1. `pnpm --dir frontend run typecheck` passes.
2. `pnpm --dir frontend run test` passes.
3. `go vet ./...` and `go test ./...` pass.
4. `wails build` produces a launchable binary (CI does this on three platforms).
5. Manual smoke: open/create a project, edit/save, LSP hover, format, lint, terminal, restart.