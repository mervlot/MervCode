# Code Style and Conventions

## Go

- Standard library first; avoid new dependencies without significant value.
- Return descriptive errors with context: `fmt.Errorf("...: %w", err)`.
- Do not block the UI thread; run long work asynchronously or in goroutines.
- Use `runtime.EventsEmit` for backend→frontend events.
- Stop watchers, LSP servers, and terminals gracefully.
- Use `gofmt`.
- Prefer explicit types over `map[string]any` unless serializing arbitrary JSON.
- Guard shared maps with mutexes; document lock ordering when multiple exist.
- Avoid swallowing errors except for expected shutdown noise.

## TypeScript / React

- Strict TypeScript (`strict`, `exactOptionalPropertyTypes`,
  `noUncheckedIndexedAccess`).
- Avoid `any`; Wails/third-party gaps are the exception, with comments.
- Keep components focused and composable.
- Separate business logic from UI where practical.
- Use custom hooks for shared state.
- Persist through existing helpers rather than ad-hoc `localStorage`.
- Do not let hidden tabs spawn duplicate language servers.
- `verbatimModuleSyntax` is on: use `import type` for type-only imports.
- JSX: double quotes in most components, single quotes in some legacy files; Biome
  will normalize. Match the file you are editing.

## Formatting and linting

- Biome 2.5.2, 2-space indent, 100-column width, recommended rules,
  organize-imports assist.
- Base config: `frontend/biome.json`.
- Scripts: `pnpm --dir frontend run lint` (`biome check .`).
- The repo may have pre-existing lint noise; report touched-file cleanliness
  separately rather than mass-formatting unrelated files.

## Naming

- Go: exported `PascalCase`, unexported `camelCase`, acronyms consistent
  (`LSP`, `URL`, `ID`).
- TS: components `PascalCase`, hooks `useX`, modules `camelCase`.
- Language IDs: Monaco IDs are concrete (`typescriptreact`), backend toolchain IDs
  are canonical (`typescript`). Never pass a Monaco ID to backend code without
  `toolchainLanguageId`.

## File organization

- Backend: one concern per file; shared DTOs in `types/`.
- Frontend: `pages/` for route-level screens, `components/editor/` for IDE UI,
  `editor/` for language infrastructure, `hooks/` for shared state, `lib/` for
  utilities.
- Avoid new abstractions with no immediate use.

## Error handling

- Surface actionable messages; include the failing path/tool.
- Non-fatal probes should render a clean state (e.g. git not a repo) instead of an
  error screen.
- Log with meaningful prefixes: `[backend]`, `[lsp]`, `[lsp-sync]`, `[lint]`,
  `[monaco]`.
- Do not expose secrets or full document contents in logs; summarize long payloads.

## Performance rules

- Keep React state minimal and scoped.
- Avoid expensive work for hidden tabs.
- Debounce watcher events and search.
- Keep search/file-size limits intact.
- Cache LSP clients by `(language, root)`.
- Avoid re-registering Monaco providers per tab.

## Documentation

Update:

- `README.md` for overview/quick start.
- `docs/ProjectOverview.md` for architecture.
- `docs/Tooling.md` for tools/commands.
- `docs/FEATURES/README.md` for feature status, `docs/CHANGELOG.md` for what changed.
- `docs/LSP-Architecture.md` for protocol internals.
- `docs/SettingsAndTerminal.md` for settings/terminal.
- `docs/Troubleshooting.md` for failure modes.
- This hierarchy for verified status and deep dives.

## Forbidden / caution

- Running `wails dev` automatically.
- Committing without request.
- Large refactors without permission.
- Hardcoded machine-local paths or secrets.
- Deleting unfamiliar files without investigation.
- Changing the core layout without discussion.
