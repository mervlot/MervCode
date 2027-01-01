import * as monaco from "monaco-editor";
import { LintDocument } from "../../../wailsjs/go/main/App";
import { debugLog } from "../../lib/debug";
import { toMarker } from "./toMarker";

// ============================================================================
// Generic, language-agnostic lint runner. Mirrors the LSP module's split
// (transport/connection/diagnostics) at a much smaller scale: this file
// owns *when* to lint (debounced on content change) and how results become
// Monaco markers; it has zero knowledge of ESLint, Prettier, or any other
// specific tool - that all lives behind the single `LintDocument(lang,
// filePath, content)` Go call (toolchain.go + eslint.go), which returns
// already-normalized diagnostics regardless of which linter actually ran.
//
// Adding a linter for another language never touches this file: register
// it in toolchain.go's LanguageToolchain.Linter, then call
// `registerLinter("<lang>", model)` from that language's MonacoLanguage
// module (see languages/typescriptFamily.ts) - identical to how
// `openLSPDocument` is reused across languages that share one LSP server.
// ============================================================================

// Running an external linter process on every keystroke would be wasteful
// (and, for slower linters, would pile up overlapping runs) - debounce to
// the same rhythm as a typical "lint on idle" editor integration.
const LINT_DEBOUNCE_MS = 600;

const MARKER_OWNER_PREFIX = "lint-";

export interface LinterOptions {
  /**
   * Only lint after the file is saved (plus once when the editor attaches).
   * Use this for linters that read the file from disk instead of the
   * content MervCode passes in: running them on every edit spawns a process
   * per typing pause while still reporting diagnostics for the previous
   * saved state. Java's Checkstyle is the current example (checkstyle.go
   * has no stdin mode, so the JVM is launched with a 3-7s startup cost for
   * content it then ignores).
   */
  onSaveOnly?: boolean;
}

// Models whose linter wants an explicit "the file was just saved" nudge.
// Kept module-level (not in React) so Editor can trigger it from every save
// path - keyboard shortcut, context menu, and each autosave mode - without
// the lint module needing to know how saving is wired.
const saveTriggers = new WeakMap<monaco.editor.ITextModel, () => void>();

/**
 * Scheduled a lint run for models registered with `onSaveOnly`. Call after
 * the save has reached disk: those linters read the file themselves.
 */
export function lintOnSave(model: monaco.editor.ITextModel): void {
  saveTriggers.get(model)?.();
}

/**
 * Starts linting `model` against `lang`'s configured linter (see
 * toolchain.go): runs once immediately, then again after `LINT_DEBOUNCE_MS`
 * of no further edits. Returns a cleanup function that cancels any pending
 * run and clears this linter's markers - call it when the document is
 * closed or the language changes.
 *
 * Silently produces no markers (rather than surfacing an error to the
 * user) when the language has no linter configured, or when the linter
 * itself fails to run (missing binary, parse error, ...) - LSP diagnostics
 * remain the primary correctness signal; lint markers are a supplementary
 * style/quality layer that shouldn't be noisy when unavailable.
 */
export function registerLinter(
  lang: string,
  model: monaco.editor.ITextModel,
  options: LinterOptions = {},
): () => void {
  const ownerId = `${MARKER_OWNER_PREFIX}${lang}`;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let contentVersion = 0;
  let inFlight = false;
  let pendingAfterFlight = false;
  // Monaco keys marker decorations by marker *identity*, so re-publishing an
  // identical set still destroys and recreates every squiggle, minimap mark and
  // overview-ruler lane. That is a visible blink of the editor's decoration
  // layer on every save (docs/AUDIT_SUGGESTIONS.md), so publish only what
  // actually changed.
  let published: string | null = null;

  function publish(markers: monaco.editor.IMarkerData[]) {
    const signature = JSON.stringify(markers);
    if (signature === published) return;
    published = signature;
    monaco.editor.setModelMarkers(model, ownerId, markers);
  }

  async function run() {
    if (disposed) return;
    if (inFlight) {
      pendingAfterFlight = true;
      return;
    }

    inFlight = true;
    const myGeneration = ++generation;
    const myContentVersion = contentVersion;
    const filePath = model.uri.fsPath;
    const content = model.getValue();

    debugLog(
      `[lint] request lang=${lang} modelLanguage=${model.getLanguageId()} file=${filePath} bytes=${content.length}`,
    );

    let diagnostics: Awaited<ReturnType<typeof LintDocument>> = [];
    try {
      diagnostics = await LintDocument(lang, filePath, content);
      debugLog(`[lint] response lang=${lang} file=${filePath} diagnostics=${diagnostics.length}`);
    } catch (err) {
      console.warn(`[lint] failed lang=${lang} file=${filePath}:`, err);
      diagnostics = [];
    }

    // The model may have been disposed, or a newer run started, while the
    // Go call was in flight - never let a stale result clobber markers for
    // content the user has already moved past.
    if (
      disposed ||
      myGeneration !== generation ||
      myContentVersion !== contentVersion ||
      model.isDisposed()
    ) {
      inFlight = false;
      if (pendingAfterFlight && !disposed) {
        pendingAfterFlight = false;
        scheduleRun();
      }
      return;
    }

    publish(diagnostics.map((d) => toMarker(d, lang)));

    inFlight = false;
    if (pendingAfterFlight && !disposed) {
      pendingAfterFlight = false;
      scheduleRun();
    }
  }

  function scheduleRun() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(), LINT_DEBOUNCE_MS);
  }

  const changeSub = model.onDidChangeContent(() => {
    contentVersion++;
    // onSaveOnly linters still need contentVersion bumped so an in-flight
    // run's result is discarded after further edits, but they must not
    // schedule work for content the linter cannot read.
    if (!options.onSaveOnly) scheduleRun();
  });

  if (options.onSaveOnly) {
    saveTriggers.set(model, scheduleRun);
  }
  // onSaveOnly linters are re-registered every time their tab becomes active.
  // Reuse the markers from the previous activation instead of paying for
  // another process launch; only the first attach (or any save) runs them.
  const hasExistingMarkers =
    options.onSaveOnly &&
    monaco.editor.getModelMarkers({ owner: ownerId, resource: model.uri }).length > 0;
  if (!hasExistingMarkers) scheduleRun();

  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    changeSub.dispose();
    saveTriggers.delete(model);
    // Keep onSaveOnly markers across tab deactivation (the model outlives the
    // active-tab feature attach); they are cleared when the model is disposed.
    if (!options.onSaveOnly && !model.isDisposed() && published !== "[]") {
      published = "[]";
      monaco.editor.setModelMarkers(model, ownerId, []);
    }
  };
}
