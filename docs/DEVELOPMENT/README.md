# Development

## Prerequisites

| Tool | Needed for |
| --- | --- |
| Go 1.23+ | Backend build/test |
| Wails v2 CLI | Desktop build/dev |
| pnpm | All frontend commands and Wails hooks (preferred) |
| Node.js 20+ | Frontend build/lint |
| Windows + WebView2 | Running the desktop app |
| `gopls`, `gofmt`, `golangci-lint` | Go editor features |
| `typescript-language-server`, `prettier`, `eslint` | TS/JS editor features |
| `git` | Source Control panel |
| `adb` | Android panel |

Java/Kotlin tools are not required because those toolchains are disabled.

## Common commands

From the repository root:

```sh
# Backend
go test ./...
gofmt -w <files>
go build ./...

# Frontend
pnpm --dir frontend install
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
pnpm --dir frontend run build

# Desktop build
wails build
```

> **Do not run `wails dev` automatically.** It disrupts a running desktop instance.
> Ask before starting one.

## Build prerequisites and gotchas

1. **`frontend/dist` must exist before compiling the root Go package.** `main.go`
   embeds `all:frontend/dist/*`; without a prior frontend build, `go build`/`go test`
   fails with "pattern all:frontend/dist/*: no matching files found".
2. **Linux Wails builds** need the WebKitGTK 4.1 dev packages and the `-tags
   webkit2_41` tag (see `dev.sh`).
3. **Wails module download.** A first build needs network access for
   `github.com/wailsapp/wails/v2`; this audit observed a proxy timeout.
4. **Bindings.** If Go method signatures change, regenerate Wails bindings before the
   frontend typecheck will pass.

## Verified audit results (this environment)

| Command | Result | Cause |
| --- | --- | --- |
| `go build ./...` | FAIL | ConPTY build constraints on Linux; missing `frontend/dist`. |
| `go test ./...` | FAIL | Same, plus Wails proxy download timeout. |
| `KPM go test ./...` | INCOMPLETE | Tried to download Go 1.25.1 toolchain (network). |
| `pnpm --dir frontend run typecheck` | NOT RUN | `frontend/node_modules` and `frontend/dist` missing. |
| `pnpm --dir frontend run lint` | NOT RUN | Same. |

This means the audit could not validate runtime behavior; see
[`TESTING.md`](TESTING.md).

## Recommended clean validation sequence (on Windows)

```sh
pnpm --dir frontend install
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
pnpm --dir frontend run build
go test ./...
wails build
```

Then launch the built binary and verify:

1. Open a workspace.
2. Open a Go file with `gopls` installed → hover/completion/definition/references.
3. Open a TS file with the TS tools installed → same, plus Prettier/ESLint.
4. Open the terminal and run a command.
5. Open the LSP Inspector and confirm server/connection state.
6. Restart the app and confirm workspace/settings restore.

## Repository conventions

- Backend: Go standard library first; descriptive wrapped errors; no UI-thread
  blocking; `gofmt`.
- Frontend: strict TypeScript; avoid `any`; focused components; hooks for shared
  state; no duplicate language servers for hidden tabs.
- Do not add dependencies without significant value.
- Keep keyboard shortcuts working.
- Keep the sidebar-left/editor-center/status-bottom layout unless discussed.

## Adding a language (checklist)

1. `toolchain.go`: add a `LanguageToolchain` (LSP, formatter, linter, markers,
   runtime, installers, hints).
2. Implement resolvers/parsers for bundled or external tools.
3. `frontend/src/editor/monaco/languages/<lang>.ts`.
4. Register in `frontend/src/editor/monaco/registry.ts`.
5. Map extensions in `frontend/src/editor/detectLang.ts`.
6. Add settings if needed (`types.ts`, `useEditorSettings.ts`, `settingsSchema.ts`,
   `toMonacoOptions.ts`).
7. Update docs (`docs/LanguageSupport.md`, `docs/FeatureMatrix.md`, this tree).
8. Verify tool prompt, LSP, formatter, linter, highlighting.

## Adding a setting (checklist)

1. `frontend/src/types.ts` `EditorSettings`.
2. `frontend/src/hooks/useEditorSettings.ts` default.
3. `frontend/src/editor/settingsSchema.ts` UI field.
4. Apply in `toMonacoOptions.ts`, `Editor.tsx`, `EditorArea.tsx`, or the consumer.
5. Ensure deep-merge gives existing users the default.
6. Keep terminal settings isolated from editor behavior.

## Environment hygiene

`.gitignore` still ignores `KPM`, `runtime/`, `.mervcode/`, and `AGENTS.md`, yet
these are present in the working tree. Lockfiles `go.sum` and
`frontend/pnpm-lock.yaml` are no longer ignored (they are present and untracked after
the 2026-12-20 audit) and should be committed with the next change set. The stray
tracked build artifacts (`merv-code.exe`, `wails-err.log`, `wails-out.log`, `w.csv`,
`frontend/errors.txt`, `frontend/tsc-errors.txt`), the unused `pending/` drafts, and
the vendored `external/zed/` tree were removed during that audit (see
[`../AUDIT_REPORT.md`](../AUDIT_REPORT.md)). Untracked generated `KPM/` binaries and
the active `runtime/` tree were left in place.

## Related

- [`BUILD_AND_RUN.md`](BUILD_AND_RUN.md)
- [`TESTING.md`](TESTING.md)
- [`CODE_STYLE.md`](CODE_STYLE.md)
- [`TERMINAL_PROFILES.md`](TERMINAL_PROFILES.md)
- [`../PLATFORM/README.md`](../PLATFORM/README.md)

## Logging

All runtime logs go to the git-ignored `logs/` directory. See
[LOGGING.md](LOGGING.md) for categories, levels, rotation, configuration and
troubleshooting.
