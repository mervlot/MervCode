import { describe, expect, it } from "vitest";
import {
  applyCursorState,
  applyScrollState,
  captureViewState,
  type EditorViewState,
  normalizeViewState,
  normalizeViewStateMap,
  sameViewState,
  type ViewStateEditor,
} from "./viewState";

/**
 * A file used to open at line 1 every time: the cursor, selection and scroll
 * offset lived only in the Monaco instance, so closing a tab or restarting the
 * app threw them away. These helpers are the whole persistence contract -
 * what gets captured, what gets restored, and what a registry read from disk
 * is allowed to contain.
 */
function fakeEditor(overrides: Partial<ViewStateEditor> = {}) {
  const calls = {
    position: [] as { lineNumber: number; column: number }[],
    selection: [] as unknown[],
    scrollTop: [] as number[],
    scrollLeft: [] as number[],
  };
  const editor: ViewStateEditor = {
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getSelections: () => null,
    getScrollTop: () => 0,
    getScrollLeft: () => 0,
    setPosition: (position) => calls.position.push(position),
    setSelection: (selection) => calls.selection.push(selection),
    setScrollTop: (value) => calls.scrollTop.push(value),
    setScrollLeft: (value) => calls.scrollLeft.push(value),
    ...overrides,
  };
  return { editor, calls };
}

describe("captureViewState", () => {
  it("records the cursor, the primary selection and the scroll offset", () => {
    const { editor } = fakeEditor({
      getPosition: () => ({ lineNumber: 42, column: 7 }),
      // Monaco lists the primary selection last.
      getSelections: () => [
        { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
        { startLineNumber: 40, startColumn: 2, endLineNumber: 44, endColumn: 9 },
      ],
      getScrollTop: () => 312.5,
      getScrollLeft: () => 12,
    });

    expect(captureViewState(editor)).toEqual({
      line: 42,
      column: 7,
      selection: { startLineNumber: 40, startColumn: 2, endLineNumber: 44, endColumn: 9 },
      scrollTop: 312.5,
      scrollLeft: 12,
    });
  });

  it("leaves a collapsed selection and a zero scroll out of the state", () => {
    const { editor } = fakeEditor({
      getPosition: () => ({ lineNumber: 3, column: 1 }),
      getSelections: () => [{ startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 }],
    });

    const state = captureViewState(editor);
    expect(state).toEqual({ line: 3, column: 1 });
    expect("selection" in state).toBe(false);
    expect("scrollTop" in state).toBe(false);
  });

  it("falls back to 1:1 when the editor reports no position at all", () => {
    const { editor } = fakeEditor({ getPosition: () => null });
    expect(captureViewState(editor)).toEqual({ line: 1, column: 1 });
  });
});

describe("applyCursorState", () => {
  it("restores the selection when there is one, the cursor otherwise", () => {
    const withSelection = fakeEditor();
    applyCursorState(withSelection.editor, {
      line: 9,
      column: 2,
      selection: { startLineNumber: 4, startColumn: 1, endLineNumber: 6, endColumn: 3 },
    });
    expect(withSelection.calls.selection).toEqual([
      { startLineNumber: 4, startColumn: 1, endLineNumber: 6, endColumn: 3 },
    ]);
    expect(withSelection.calls.position).toEqual([]);

    const cursorOnly = fakeEditor();
    applyCursorState(cursorOnly.editor, { line: 12, column: 5 });
    expect(cursorOnly.calls.position).toEqual([{ lineNumber: 12, column: 5 }]);
    expect(cursorOnly.calls.selection).toEqual([]);
  });

  it("clamps a hand-edited position instead of asking Monaco for line 0", () => {
    const { editor, calls } = fakeEditor();
    applyCursorState(editor, { line: 0, column: -3 });
    expect(calls.position).toEqual([{ lineNumber: 1, column: 1 }]);
  });
});

describe("applyScrollState", () => {
  it("scrolls only where the saved state has a positive offset", () => {
    const both = fakeEditor();
    applyScrollState(both.editor, { line: 1, column: 1, scrollTop: 80, scrollLeft: 16 });
    expect(both.calls.scrollTop).toEqual([80]);
    expect(both.calls.scrollLeft).toEqual([16]);

    const none = fakeEditor();
    applyScrollState(none.editor, { line: 1, column: 1 });
    expect(none.calls.scrollTop).toEqual([]);
    expect(none.calls.scrollLeft).toEqual([]);
  });
});

describe("sameViewState", () => {
  const base: EditorViewState = { line: 10, column: 4, scrollTop: 100 };

  it("treats sub-pixel scroll drift as the same place", () => {
    expect(sameViewState(base, { line: 10, column: 4, scrollTop: 100.4 })).toBe(true);
    expect(sameViewState(base, { line: 10, column: 4, scrollTop: 130 })).toBe(false);
  });

  it("notices a moved cursor or a changed selection", () => {
    expect(sameViewState(base, { line: 10, column: 5, scrollTop: 100 })).toBe(false);
    expect(
      sameViewState(
        {
          ...base,
          selection: { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 2 },
        },
        {
          ...base,
          selection: { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 3 },
        },
      ),
    ).toBe(false);
    expect(sameViewState(undefined, undefined)).toBe(true);
    expect(sameViewState(base, undefined)).toBe(false);
  });
});

describe("normalizeViewState(…Map)", () => {
  it("keeps a usable entry and repairs what it can", () => {
    expect(normalizeViewState({ line: 8, column: 3, scrollTop: 20 })).toEqual({
      line: 8,
      column: 3,
      scrollTop: 20,
    });
    // A collapsed selection carries nothing the cursor does not.
    expect(
      normalizeViewState({
        line: 8,
        column: 3,
        selection: { startLineNumber: 8, startColumn: 3, endLineNumber: 8, endColumn: 3 },
      }),
    ).toEqual({ line: 8, column: 3 });
    // Fractional coordinates are truncated and a negative scroll is dropped,
    // but a missing or non-numeric column makes the entry unusable.
    expect(normalizeViewState({ line: 8.9, column: 3.7, scrollTop: -5 })).toEqual({
      line: 8,
      column: 3,
    });
    expect(normalizeViewState({ line: 8.9, column: "x", scrollTop: -5 })).toBeUndefined();
  });

  it("drops entries that could not restore anywhere", () => {
    expect(normalizeViewState(null)).toBeUndefined();
    expect(normalizeViewState("nonsense")).toBeUndefined();
    expect(normalizeViewState({ line: 0, column: 0 })).toBeUndefined();
    expect(normalizeViewState({ column: 4 })).toBeUndefined();
  });

  it("filters a whole map down to the entries that are usable", () => {
    const map = normalizeViewStateMap({
      "/w/a.ts": { line: 4, column: 2 },
      "/w/b.ts": { line: 0, column: 0 },
      "": { line: 1, column: 1 },
      "/w/c.ts": null,
    });
    expect(Object.keys(map)).toEqual(["/w/a.ts"]);
    expect(normalizeViewStateMap(undefined)).toEqual({});
  });
});
