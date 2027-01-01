# Language Architecture

MervCode's language support is a two-sided registry: one authoritative backend
registry in Go (`toolchain.go`) and one presentation registry in the frontend
(`frontend/src/editor/monaco/registry.ts`). A language is "supported" only when
both sides agree, because each owns a different part of the problem.

```
                ┌──────────────────────────── frontend ────────────────────────────┐
 file extension │ detectLang.ts → Monaco language id                                │
                │ monaco/setup.ts → grammar, tokenizer, language configuration      │
                │ monaco/registry.ts → MonacoLanguage module (lsp/format/lint hooks)│
                └───────────────────────────────┬───────────────────────────────────┘
                                                │ openLSPDocument(server, root)
                                                ▼
                ┌──────────────────────────── backend ──────────────────────────────┐
 Monaco language│ languageIds.ts → canonical toolchain id ("typescript" for all 4)  │
                │ toolchain.go → LanguageToolchain { LSP, Formatter, Linter, ... }  │
                └───────────────────────────────┬───────────────────────────────────┘
                                                │ lsp_bridge.go
                                                ▼
                              language server process (stdio, per root)
```

## Backend registry: `toolchain.go`

`LanguageToolchain` is the single source of truth for:

| Field | Purpose |
| --- | --- |
| `ID`, `Name` | Stable key and human label. |
| `LSP` | `LSPConfig`: command/args, `InitializationOptions`, `Env`, `IsAvailable`, `Resolve`. |
| `Formatter` | `FormatterConfig`: stdin/args or `Resolve` for jar-based tools. |
| `Linter` | `LinterConfig`: stdin/args, `Resolve`, and a `Parse` function. |
| `Markers` | Files that identify a project root for this language (e.g. `build.gradle.kts`). |
| `RuntimeBinary` | The runtime the language needs (informational for tool prompts). |
| `ToolInstallers` | Automatable install recipes, tried in order. |
| `ManualInstallHints` | Fallback instructions when no installer applies. |

Key helpers:

- `canonicalToolchainLang(lang)` collapses frontend-specific IDs into one
  backend toolchain. TypeScript, TSX, JavaScript and JSX all map to
  `typescript`; their Monaco IDs stay separate for grammar reasons.
- `GetToolchain(lang)` is used by every backend entry point (LSP resolution,
  `FormatDocument`, `LintDocument`, tool checks), so a caller may pass either a
  concrete Monaco id or a canonical toolchain id.
- `App.GetLanguageProfile(lang, projectRoot)` exposes LSP profile data
  (`Markers`, `InitializationOptions`, and the server-specific workspace
  `Settings`) to the frontend. The frontend never hardcodes server-specific
  initialization options or settings. The Java profile uses `projectRoot` to
  resolve the same JDK the server process is launched with.

### LSP resolution contract

`LSPConfig` supports two paths:

1. **Plain command** — `Command` + `Args` are resolved with `findToolBinary`
   (PATH plus common GUI-launch locations).
2. **Computed invocation** — `Resolve(ctx, projectRoot)` returns
   `(command, args, env, error)`. This is used for servers that need a
   per-project data directory or a computed classpath:
   - `ResolveJDTLS` (bundled Equinox launcher, per-project workspace, resolved
     JDK, `org.gradle.java.home` awareness).
   - `ResolveKotlinLS` (bundled JetBrains distribution, bundled JBR).
   - `ResolveKtfmt`, `ResolveKtlint`, `ResolveGoogleJavaFormat` (jar launched
     through a resolved Java runtime).

`IsAvailable` is a cheap, process-free check used by the settings UI and by
`LSPConfig` validation. It must never download or start a server.

### Adding a language (example: Python; see Rust for a complete implementation)

The registry is intentionally additive. To add a language without touching the
LSP bridge:

1. **Backend** — add an entry to `toolchains` in `toolchain.go`:

   ```go
   "python": {
       ID:   "python",
       Name: "Python",
       LSP: &LSPConfig{
           Command: "pyright-langserver",
           Args:    []string{"--stdio"},
           InitializationOptions: pythonInitializationOptions(),
       },
       Formatter: &FormatterConfig{Command: "ruff", Args: []string{"format", "-"}},
       Linter: &LinterConfig{Command: "ruff", Args: []string{"check", "-"}, Parse: parseRuffJSON},
       Markers: []string{"pyproject.toml", "setup.py", "requirements.txt"},
       RuntimeBinary: "python3",
       RuntimeInstallURL: "https://www.python.org/downloads/",
   },
   ```

2. **Frontend language module** — create
   `frontend/src/editor/monaco/languages/python.ts` implementing
   `MonacoLanguage` (`lsp`, optional `formatter`, optional `linter`).
3. **Frontend registry** — import and add it in
   `frontend/src/editor/monaco/registry.ts`.
4. **Detection** — add the extension to `frontend/src/editor/detectLang.ts`.
5. **Grammar** — if Monaco has no built-in language, register the tokenizer in
   `frontend/src/editor/monaco/setup.ts`.
6. **Docs** — update `docs/LanguageSupport.md`, `docs/FEATURES/README.md` and `docs/CHANGELOG.md`.

The LSP bridge, WebSocket transport, document sync, providers, diagnostics,
semantic tokens, inlay hints, folding, rename and code-action wiring are all
language-agnostic and require no changes.

## Frontend registry: Monaco language modules

Every language module implements `MonacoLanguage`:

```ts
export interface MonacoLanguage {
  id: string;
  lsp(editor, model, rootPath?: string): () => void;
  formatter?(model): Promise<TextEdit[]> | TextEdit[];
  linter?(model): () => void;
}
```

- `lsp` returns a cleanup function. The underlying `LSPConnection` is cached by
  `(server, resolved project root)` in `connectionRegistry.ts` and is shared by
  every open document in that project. Closing one tab closes only its
  document; the server stays alive until the connection is idle.
- **Formatting ownership is explicit.** Formatting is performed by the language
  module (external formatter or Monaco action), not by registering a
  full-document LSP formatting provider. This avoids nondeterministic
  "first provider wins" behaviour when multiple formatters are registered for
  one language. LSP *range* formatting is still registered.
- Hidden tabs keep their models but must not spawn duplicate servers. Server
  processes are created lazily by the first visible document that needs them.

## TypeScript family (four Monaco IDs, one backend toolchain)

| Monaco id | Extensions | Backend toolchain |
| --- | --- | --- |
| `typescript` | `.ts`, `.mts`, `.cts` | `typescript` |
| `typescriptreact` | `.tsx` | `typescript` |
| `javascript` | `.js`, `.mjs`, `.cjs` | `typescript` |
| `javascriptreact` | `.jsx` | `typescript` |

`languageIds.ts` performs the conversion in one place:

- `isTypeScriptFamilyLanguage`
- `toolchainLanguageId`
- `languageLabel`

`typescriptFamily.ts` opens the LSP using `BACKEND_TOOLCHAIN = "typescript"`
while still passing the concrete Monaco language id to document sync so the
server receives the correct `languageId` (`typescriptreact`, etc.).

## Rust (reference implementation of a host-toolchain language)

The Rust integration follows this architecture end to end and is the best
reference for adding a language that depends on host-installed toolchains:

- Backend: `rust_toolchain.go` (config/detection/probing/component installs),
  `rust_language.go` (`ResolveRustLSP`, `ResolveRustFormatter`,
  `ResolveRustLinter`, parsers, rust-analyzer initialization options),
  `rust_project.go` (Cargo inspection/actions/templates/cancellation).
- Registry: `toolchain.go` `"rust"` entry + `GetLanguageProfile` Rust branch;
  `toolchain_manager.go` Rust check/install dispatch; `terminal.go`
  `rust:selected` profile; `main.go` shutdown cleanup. `LSPConfig.Resolve`,
  formatter/linter `Resolve` + `Env`, and `GetLanguageProfile` supply runtime
  env/settings without adding Rust cases to the LSP bridge.
- Frontend: `monaco/languages/rust.ts` (LSP + formatter + on-save linter),
  `monaco/registry.ts`, `detectLang.ts` (`.rs`), `lsp/connection.ts` slow-server
  list, `RustPanel.tsx` sidebar panel, `sideBarTabs.ts`/`Sidebar.tsx`/navigation
  icon wiring, and Wails bindings/models (`App.ts/js`, `models.ts`).
- Docs/tests: [`RUST.md`](RUST.md), `rust_toolchain_test.go`.

Key pattern for new languages: keep language-specific behavior behind the
existing `toolchain.go` registry hooks (`Resolve`, `IsAvailable`, `Env`,
`Parse`, `GetLanguageProfile`) and a `MonacoLanguage` module; do not add
language-specific branches to the LSP bridge or provider layer.

## Java / Kotlin project model

Java and Kotlin language intelligence comes from language servers that
understand real JVM project models:

- **JDTLS** imports Gradle through its embedded Buildship (official Gradle
  Tooling API) and Maven through embedded m2e.
- **JetBrains Kotlin LSP** imports Gradle projects itself.
- **KPM projects** have no Gradle/Maven model, so `kpm_lsp.go` generates a
  clearly marked bridge (`settings.gradle.kts`, `build.gradle.kts`, `.project`,
  `.classpath`) only when the project has no authoritative `pom.xml` or
  hand-written build file. Generated files are idempotent and never overwrite
  user-authored build files.

MervCode does **not** run a custom Gradle Tooling API client for language
intelligence. The `gradle.go` integration is the *action* side: build, test,
clean, sync, tasks, install, cancel, output and error classification.

## JDK isolation rules

There are two independent JDK questions, and the code keeps them separate:

1. **Server JDK** — which runtime launches JDTLS / kotlin-lsp / jar-based
   formatters. Resolved by `resolveJDK` with this priority:
   project `org.gradle.java.home` → configured `JDKPath` → `JAVA_HOME` → PATH →
   discovered installations. For JDTLS, `jdkRunRank` prefers majors 17–25.
2. **Project JDK** — what the build compiles against. Gradle decides this
   (`org.gradle.java.home`, toolchains, daemon JVM criteria). MervCode passes a
   resolved `JAVA_HOME` but never rewrites the project's toolchain settings.

Language servers are never launched with an incompatible JDK silently: if no
usable JDK is found, `JavaEnv` reports a specific error and the panel shows it.

## Invariants

- One LSP process per `(toolchain language, resolved project root)`.
- Formatters and linters are resolved through the same registry as LSP.
- No language-specific initialization options or workspace settings in
  TypeScript; they come from `GetLanguageProfile(lang, projectRoot)`.
- Adding a language never requires editing `lsp_bridge.go`,
  `connection.ts`, `transport.ts`, `providers.ts`, or `documentSync.ts`.
- KPM metadata generation is read-mostly and never replaces Gradle.
