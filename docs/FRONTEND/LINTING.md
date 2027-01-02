# Linting (Frontend)

The frontend lint subsystem is intentionally small and language-agnostic. It knows
nothing about ESLint, golangci-lint, Checkstyle, or ktlint; it only knows how to ask
the backend for diagnostics and how to render them as Monaco markers.

## Modules

| File | Responsibility |
| --- | --- |
| `editor/lint/runner.ts` | Debounce, generation tracking, in-flight coalescing, marker lifecycle. |
| `editor/lint/toMarker.ts` | Backend `LintDiagnostic` → Monaco marker. |
| `editor/lint/index.ts` | Public export (`registerLinter`). |

## `registerLinter(lang, model)`

Returns a cleanup function. Behavior:

1. Runs once immediately (`scheduleRun` → `setTimeout(…, LINT_DEBOUNCE_MS)`).
2. On content change, increments `contentVersion` and reschedules.
3. Debounce: **600 ms** (`LINT_DEBOUNCE_MS`).
4. If a run is already in flight, sets `pendingAfterFlight` instead of stacking.
5. Captures `generation` and `contentVersion` before the backend call.
6. Discards results if:
   - the linter was disposed,
   - a newer generation started,
   - content changed during the call,
   - the model was disposed.
7. Sets markers with owner id `lint-<lang>`.
8. Cleanup clears the timer, disposes the change subscription, and clears markers.

### Why the generation checks matter

A slow linter can finish after the user has typed more. Without the version checks,
stale diagnostics would overwrite current ones.

### Failure behavior

Errors from `LintDocument` are logged as warnings and produce **no markers**. LSP
diagnostics remain the primary correctness signal; lint markers are supplementary and
must not be noisy when a tool is missing.

## Marker conversion

`toMarker(d, source)`:

- Backend positions are 1-based; no off-by-one adjustment.
- Severity map: `error` → Error, `warning` → Warning, `info` → Info, default Warning.
- `source` is the language ID.

## Wiring

Language modules call `registerLinter` from their `linter` hook:

- `languages/typescriptFamily.ts` → `"typescript"`
- `languages/go.ts` → `"go"`
- `languages/java.ts` → `"java"` (backend has no toolchain)
- `languages/kotlin.ts` → `"kotlin"` (backend has no toolchain)

`Editor.tsx` attaches the linter only while the tab is active and calls the returned
cleanup when the tab becomes inactive or unmounts.

## Duplicate suppression

Monaco markers are keyed by owner id. Using `lint-<lang>` ensures:

- Go and TS diagnostics do not clobber each other.
- LSP markers (owned by the LSP layer) and lint markers coexist.

## Requirements and limitations

- Requires the backend linter binary (`eslint`, `golangci-lint`) to be installed.
- ESLint lints the provided buffer via stdin.
- golangci-lint lints the **last saved file on disk**, so unsaved changes can produce
  stale line numbers until save.
- No quick fixes, no per-diagnostic suppression, no lint configuration UI.
- No cancellation of the backend process; only result-discarding.
- No workspace-wide linting.
- Java lints with Checkstyle on the saved file (`checkstyle.go`), using
  MervCode's own rule set rather than Google's style guide: only checks that
  find something actually wrong are enabled (unused imports, a missing `break`,
  `equals` without `hashCode`, ...). Style belongs to `google-java-format`, and
  style-only findings are the yellow noise there is nothing to act on. Kotlin
  has no linter configured.

## Validation checklist

1. Open a TS file with a lint error; confirm markers appear after ~600 ms.
2. Type continuously; confirm old markers do not flicker back.
3. Switch tabs; confirm the hidden tab's lint markers are cleared/suspended.
4. Remove the linter binary; confirm the editor still works with no noisy error UI.
