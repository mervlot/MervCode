# Troubleshooting

## General debugging tools

- Browser/devtools console logs from the Wails WebView.
- LSP Inspector: `Ctrl+Shift+L` or Command Palette -> **Developer: Toggle LSP Inspector**.
- Backend logs from Wails stdout/stderr or `wails-out.log` / `wails-err.log` when present.
- Validation commands:

```sh
go test ./...
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
```

## LSP says loading forever

Check the LSP Inspector and console logs.

Common causes:

1. **Duplicate servers for one root**
   - Java/Kotlin can fail if multiple server processes use the same workspace data path.
   - MervCode should attach LSP/lint only for active tabs. Hidden tabs should not start LSP sessions.

2. **Missing external tool**
   - Run `CheckLanguageTools` through the UI prompt or inspect backend logs.
   - Make sure the runtime/LSP binary is available.

3. **Project root resolved incorrectly**
   - Look for `ResolveProjectRoot(...) -> root=...` logs.
   - Check marker files in `toolchain.go`.

4. **Server is slow to initialize**
   - Java and Kotlin are JVM/IntelliJ-based and can take longer on first load.
   - Their request timeout is higher than default in the frontend LSP client.
   - JDTLS keeps its per-project cache under `~/.cache/MervCode/jdtls-workspaces`.
     Check `.metadata/.log` there for `Workspace initialized in ...` and
     `must be synchronized` lines. A generated `settings.gradle.kts` that
     conflicts with `build.gradle.kts` repositories (for example
     `FAIL_ON_PROJECT_REPOS` plus a project-level `repositories {}`) makes every
     Gradle import fail and retry for minutes.
   - KPM-generated Gradle/Eclipse bridge files are only rewritten when their
     content changes. Touching them on every LSP start forces JDTLS to treat the
     project as modified and re-import it.
   - Java/Kotlin connections stay warm for 30 minutes after their last open
     document (other languages: 2 minutes), because a cold JDTLS start repeats
     the whole Gradle import.

## TypeScript/JavaScript/JSX has no hover/completion

Look for this error:

```text
Could not find a valid TypeScript installation
```

`typescript-language-server` needs `typescript/lib/tsserver.js`. MervCode provides a fallback through `typescript_lsp.go`, but if it cannot find one:

- Install frontend dependencies in MervCode:

```sh
pnpm --dir frontend install
```

- Or install TypeScript globally:

```sh
npm install -g typescript typescript-language-server
```

Also verify `.jsx` is detected as `javascriptreact` and routed to backend toolchain `typescript`.

## ESLint says it cannot find `eslint.config.js`

ESLint v9+ expects flat config by default. Projects without an ESLint config may show:

```text
ESLint couldn't find an eslint.config.(js|mjs|cjs) file
```

Fix by adding an ESLint config to the target project or installing/configuring a compatible ESLint version/config. MervCode only runs ESLint; it does not invent project lint rules.

## Java LSP Gradle download errors

JDTLS/Buildship may log:

```text
Could not load Gradle version information
UnknownHostException: services.gradle.org
```

This means JDTLS tried to reach Gradle services and network/DNS failed. It is often non-fatal but can limit Gradle project import. Check network access or configure Gradle caches/wrapper locally.

## Java package mismatch diagnostics

Example:

```text
The declared package "com.example" does not match the expected package ""
```

This is a real Java project/source-root issue reported by JDTLS. Ensure package declarations match directory/source-root layout and build files define source sets correctly.

## Kotlin workspace path already in use

Kotlin LSP may log:

```text
The specified workspace data path is already in use
```

This usually means duplicate Kotlin LSP processes were started for the same project root. Ensure the frontend is using active-tab-only LSP lifecycle and old app instances are restarted after code changes.

## Formatter not working

Check:

- Is the language module registering `formatter`?
- Is backend `toolchain.go` configured with `Formatter`?
- Is the formatter binary available?
- Does `FormatDocument(lang, filePath, content)` log an error?

For TypeScript-family files, Prettier is called with `--stdin-filepath <file>` so parser/config should match `.ts`, `.tsx`, `.js`, and `.jsx`.

## Linter not working

Check:

- Is the language module registering `linter(model)`?
- Is backend `toolchain.go` configured with `Linter`?
- Is the linter binary/config available?
- Does `LintDocument` produce parseable output?

Notes:

- Go `golangci-lint` reflects last-saved disk content.
- Rust `cargo clippy` reflects last-saved disk content (Clippy markers refresh on
  save); `cargo clippy` requires a `Cargo.toml` for the open file's project.
- ESLint may require project config.
- Checkstyle/ktlint need their bundled/configured runtime files.

## Rust toolchain or rust-analyzer not working

Check, in order:

1. Open the Rust sidebar panel. It probes `rustc`, `cargo`, `rustup`,
   `rust-analyzer`, `rustfmt`, and Clippy by running real version commands and
   shows the real error for each tool.
2. **rustup shims are not proof of installation.** `rustup` can create a
   `rust-analyzer` shim even when the component is missing. The panel reports
   this as "Found but not usable" with an error like `Unknown binary
   'rust-analyzer' in official toolchain`. Install the component with a
   functional rustup:

   ```sh
   rustup component add rust-analyzer rustfmt clippy
   ```

   Or set explicit binary paths in Cargo settings and save.
3. `CheckLanguageTools("rust")` only offers automatic installs when a functional
   `rustup` is present and can add every missing required component. Otherwise
   the panel and `ToolchainPrompt` show manual setup guidance.
4. `rust-analyzer` needs a recognized Cargo project root (`Cargo.toml`,
   `Cargo.lock`, `.cargo/config.toml`, or `rust-toolchain.toml`). For a standalone
   `.rs` file without `Cargo.toml`, rust-analyzer still starts at the file's
   directory, but Cargo-based features need a real manifest.
5. After changing Rust config (target, features, offline/locked, toolchain),
   restart `rust-analyzer` from the LSP Inspector; initialization options are
   applied when the server starts. Saving Cargo settings in the Rust panel shows
   this reminder.
6. If Cargo actions fail, read the streamed command/output in the Output section:
   - Invalid `Cargo.toml` / missing dependencies surface Cargo's real error.
   - Offline mode with an un-fetched dependency fails quickly with Cargo's
     offline error; disable Offline or fetch dependencies first.
   - `RustCreateProject` refuses non-empty destination directories.
7. If rust-analyzer is missing or broken, Rust syntax highlighting, rustfmt
   formatting, and Clippy linting can still work independently once those
   components are available; they are reported separately in the tool list.

## Terminal Ctrl+C appears to hang

The terminal backend should wait for process exit and emit `terminal:exit:<id>`. If it still appears stuck:

- Restart the app to ensure the latest backend is running.
- Confirm `terminal:exit:<id>` is emitted in logs.
- Remember: interrupted commands may legitimately exit with non-zero codes.
- Input after exit should be ignored and should not crash the frontend.

## Wails frontend bindings are stale

If you add or change exported Go `App` methods, Wails bindings under `frontend/wailsjs` may need regeneration. Run the normal Wails generation/build workflow intentionally and restart the app.

## Broad Biome lint failures

`pnpm --dir frontend run lint` may report broad existing formatting/config issues. Do not mass-format unrelated files unless explicitly requested. For focused validation, check TypeScript and touched-file diagnostics.

## Last workspace/tabs are wrong

Workspace state lives in:

```js
localStorage.getItem("mervcode.workspace-state")
```

To reset:

```js
localStorage.removeItem("mervcode.workspace-state")
```

Settings and theme use separate keys and are not affected.
