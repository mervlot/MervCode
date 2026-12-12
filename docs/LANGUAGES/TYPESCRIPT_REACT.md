# TypeScript / React Support

## Audit result

TypeScript/React support was re-audited and is working as designed. The model is
four Monaco language ids backed by **one** toolchain:

| File | Monaco id | Grammar | Backend toolchain |
| --- | --- | --- | --- |
| `.ts`, `.mts`, `.cts` | `typescript` | TypeScript | `typescript` |
| `.tsx` | `typescriptreact` | TypeScript (TSX) | `typescript` |
| `.js`, `.mjs`, `.cjs` | `javascript` | JavaScript | `typescript` |
| `.jsx` | `javascriptreact` | JavaScript (JSX) | `typescript` |

## Detection

`frontend/src/editor/detectLang.ts` maps extensions, lowercasing the filename:

- `js`, `jsx`, `mjs`, `cjs`, `ts`, `tsx`, `mts`, `cts` are mapped explicitly.
- Unknown extensions fall back to `plaintext` (never silently to a server
  language).

`setup.ts` registers `typescriptreact` and `javascriptreact` with Monaco's
TypeScript/JavaScript grammar and configuration, because Monaco does not ship
those ids by default.

## One server, four editor languages

`languageIds.ts` normalizes concrete Monaco ids to the backend toolchain:

```ts
toolchainLanguageId("typescriptreact") // "typescript"
```

`typescriptFamily.ts` calls:

```ts
openLSPDocument(editor, model, rootPath, "typescript");
```

while document sync still sends the concrete `languageId`
(`typescriptreact`, `javascriptreact`, …) to the server. This means a `.ts` and
a `.tsx` file in the same project **share one `typescript-language-server`
process**, keyed by `typescript::<resolved project root>` in
`connectionRegistry.ts`. Opening ten TSX tabs does not spawn ten servers.

`canonicalToolchainLang` performs the same normalization in Go, so even a
caller that passes a concrete id reaches the right `LanguageToolchain`.

Project roots are resolved per file by the backend (`ResolveProjectRoot`), using
the toolchain markers (`tsconfig.json`, `jsconfig.json`, `package.json`). A repo
with `frontend/package.json` and `backend/package.json` gets two servers, one
per project, not one global server.

## Real TypeScript / tsserver

`typescript-language-server` is only the LSP wrapper; it needs a real
`typescript/lib/tsserver.js`. `typescript_lsp.go` supplies MervCode's own
TypeScript as a fallback for plain JS/JSX projects that do not install
TypeScript locally:

- Workspace `node_modules/typescript` still wins (the server resolves it first).
- Fallback candidates: repo `frontend/node_modules`, repo `node_modules`,
  parent layouts, and the global npm root (`npm root -g`).
- The chosen path is logged once (`[typescript-lsp] using fallback tsserver.path=…`).

This is what prevents the classic
`Could not find a valid TypeScript installation … tsserver.path` startup failure.

## Diagnostics

There are three diagnostic sources, and they are kept from fighting:

1. **LSP diagnostics** from `typescript-language-server` — project-aware, the
   primary correctness signal.
2. **Monaco's built-in TS worker** — *disabled* for semantic and syntax
   validation (`setDiagnosticsOptions({ noSemanticValidation: true,
   noSyntaxValidation: true })`). It has no access to the real `tsconfig.json`
   and would otherwise report false TSX errors such as
   `Cannot use JSX unless the '--jsx' flag is provided` (17004), duplicating and
   conflicting with the real server.
3. **ESLint** — supplementary style/quality markers, debounced 600 ms, run on
   unsaved content via `--stdin --stdin-filename <path> --format json`.

Compiler options for the (validation-disabled) worker still set
`jsx: ReactJSX`, `target: ESNext`, `module: ESNext`, `moduleResolution: NodeJs`
so any future feature that re-enables it behaves sensibly.

## Formatting

Prettier is invoked through `FormatDocument("typescript", path, content)` with
`--stdin-filepath <path>` so it selects the right parser (TS, TSX, JS, JSX)
without touching the file on disk. Full-document formatting is owned by the
language module; LSP full-document formatting is not registered (avoids
"first provider wins"), while LSP range formatting remains available.

## Lint

`eslintArgs` / `parseESLintJSON` in `eslint.go` are the only ESLint-specific
code. The generic `runner.ts`:

- lints once immediately and then debounces on edits,
- never runs two lints concurrently (coalesces to one trailing run),
- discards stale results if the model changed or was disposed,
- clears its markers on cleanup,
- stays silent when ESLint is missing or fails (LSP remains primary).

## Re-audit findings

- **Fixed earlier:** `.jsx` was at risk of being routed as a separate backend
  language; `languageIds.ts` + `canonicalToolchainLang` now collapse the family
  in one place.
- **Fixed earlier:** duplicate/false TSX diagnostics from Monaco's worker are
  disabled in favour of the project-aware server.
- **Fixed earlier:** plain JS/JSX projects without local TypeScript now get a
  tsserver fallback instead of failing to initialize.
- **Verified:** `pnpm --dir frontend run typecheck` passes.
- **Not automated:** there is no frontend test runner in this repo
  (no Vitest/Jest/Playwright), so LSP behaviour is validated manually and via
  Go-side fixture tests. Recorded as a limitation, not a passing test.

## Acceptance steps

1. Open a project with `package.json` (ideally `tsconfig.json`).
2. Open `.ts` and `.tsx` files. Hover, completion, go-to-definition,
   references, rename and diagnostics should work.
3. Confirm only one `typescript-language-server` process per project root
   (LSP Inspector / process list).
4. Save or format a `.tsx` file: Prettier output should be valid TSX.
5. Introduce a type error: it should appear as an LSP marker, with no duplicate
   17004-style Monaco worker error.
6. Open a plain `.jsx` project with no local TypeScript: the server should
   still start and provide hover/completion.
