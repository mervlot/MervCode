/**
 * Per-file editor view state: where the cursor was, what was selected and how
 * far the viewport was scrolled.
 *
 * Without this every file opened at line 1, column 1 - closing a tab and
 * reopening it, or restarting the app, threw away the place the user was
 * working. The state is small and plain JSON, so it rides along in the
 * workspace registry (`.mervcode/workspaces.json`, `editorState` keyed by
 * absolute path) next to the open tabs and expanded folders.
 *
 * The helpers take a structural `ViewStateEditor` instead of Monaco's
 * `IStandaloneCodeEditor` so they can be unit-tested without loading Monaco.
 * Only the primary cursor/selection is restored; extra cursors are a
 * per-session convenience and are not worth persisting.
 */

export interface EditorSelection {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface EditorViewState {
  /** Primary cursor position (1-based, like Monaco and the status bar). */
  line: number;
  column: number;
  /** The primary selection when it is not collapsed onto the cursor. */
  selection?: EditorSelection;
  scrollTop?: number;
  scrollLeft?: number;
}

/** The slice of a Monaco editor these helpers need. */
export interface ViewStateEditor {
  getPosition(): { lineNumber: number; column: number } | null;
  getSelections(): ReadonlyArray<EditorSelection | null> | null;
  getScrollTop(): number;
  getScrollLeft(): number;
  setPosition(position: { lineNumber: number; column: number }): void;
  setSelection(selection: EditorSelection): void;
  setScrollTop(scrollTop: number): void;
  setScrollLeft(scrollLeft: number): void;
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.trunc(value)
    : fallback;
}

function finitePositive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isSelection(value: unknown): value is EditorSelection {
  if (typeof value !== "object" || value === null) return false;
  const range = value as Record<string, unknown>;
  return (
    typeof range.startLineNumber === "number" &&
    typeof range.startColumn === "number" &&
    typeof range.endLineNumber === "number" &&
    typeof range.endColumn === "number"
  );
}

function cleanSelection(range: EditorSelection): EditorSelection {
  return {
    startLineNumber: positiveInt(range.startLineNumber, 1),
    startColumn: positiveInt(range.startColumn, 1),
    endLineNumber: positiveInt(range.endLineNumber, 1),
    endColumn: positiveInt(range.endColumn, 1),
  };
}

function isCollapsed(range: EditorSelection): boolean {
  return range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn;
}

/** Reads cursor, primary selection and scroll offsets off a live editor. */
export function captureViewState(editor: ViewStateEditor): EditorViewState {
  const position = editor.getPosition();
  const state: EditorViewState = {
    line: positiveInt(position?.lineNumber, 1),
    column: positiveInt(position?.column, 1),
  };

  // Monaco lists the primary selection last.
  const selections = editor.getSelections();
  const primary = selections?.[selections.length - 1];
  if (primary && !isCollapsed(primary)) state.selection = cleanSelection(primary);

  const scrollTop = finitePositive(editor.getScrollTop());
  if (scrollTop !== undefined) state.scrollTop = scrollTop;
  const scrollLeft = finitePositive(editor.getScrollLeft());
  if (scrollLeft !== undefined) state.scrollLeft = scrollLeft;

  return state;
}

/**
 * Puts the cursor (and its selection) back. Scroll is applied separately by
 * `applyScrollState` once the editor has been laid out - a hidden tab cannot
 * scroll, and scrolling before `layout()` is a no-op.
 */
export function applyCursorState(editor: ViewStateEditor, state: EditorViewState): void {
  if (state.selection) {
    editor.setSelection(cleanSelection(state.selection));
    return;
  }
  editor.setPosition({
    lineNumber: positiveInt(state.line, 1),
    column: positiveInt(state.column, 1),
  });
}

/** Restores the viewport offset. Only call this on a laid-out editor. */
export function applyScrollState(editor: ViewStateEditor, state: EditorViewState): void {
  const scrollTop = finitePositive(state.scrollTop);
  if (scrollTop !== undefined) editor.setScrollTop(scrollTop);
  const scrollLeft = finitePositive(state.scrollLeft);
  if (scrollLeft !== undefined) editor.setScrollLeft(scrollLeft);
}

export function applyViewState(editor: ViewStateEditor, state: EditorViewState): void {
  applyCursorState(editor, state);
  applyScrollState(editor, state);
}

function sameSelection(a: EditorSelection | undefined, b: EditorSelection | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.startLineNumber === b.startLineNumber &&
    a.startColumn === b.startColumn &&
    a.endLineNumber === b.endLineNumber &&
    a.endColumn === b.endColumn
  );
}

function near(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return Math.abs(a - b) < 0.5;
}

/** True when two states would restore to the same place (scroll is sub-pixel). */
export function sameViewState(
  a: EditorViewState | undefined,
  b: EditorViewState | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.line === b.line &&
    a.column === b.column &&
    sameSelection(a.selection, b.selection) &&
    near(a.scrollTop, b.scrollTop) &&
    near(a.scrollLeft, b.scrollLeft)
  );
}

/**
 * Validates a state read back from JSON (an older or hand-edited registry may
 * hold anything). Returns undefined when there is nothing usable in it.
 */
export function normalizeViewState(raw: unknown): EditorViewState | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  const line = positiveInt(value.line, 0);
  const column = positiveInt(value.column, 0);
  if (line < 1 || column < 1) return undefined;

  const state: EditorViewState = { line, column };
  if (isSelection(value.selection)) {
    const selection = cleanSelection(value.selection);
    if (!isCollapsed(selection)) state.selection = selection;
  }
  const scrollTop = finitePositive(value.scrollTop);
  if (scrollTop !== undefined) state.scrollTop = scrollTop;
  const scrollLeft = finitePositive(value.scrollLeft);
  if (scrollLeft !== undefined) state.scrollLeft = scrollLeft;
  return state;
}

/** Validates the whole per-file map, dropping entries that are not usable. */
export function normalizeViewStateMap(raw: unknown): Record<string, EditorViewState> {
  const out: Record<string, EditorViewState> = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const [path, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!path) continue;
    const state = normalizeViewState(value);
    if (state) out[path] = state;
  }
  return out;
}
