import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * A file used to open at line 1 every time.
 *
 * The cursor, selection and scroll offset lived only inside the Monaco
 * instance, so closing a tab - or restarting the app - threw away the place
 * the user was working. `editor/viewState.ts` captures that state, the
 * workspace registry stores it per path, and `Editor` puts it back when the
 * file opens. These tests pin the round trip through the real `Editor`
 * component (Monaco stubbed): restore on mount, restore the viewport once the
 * tab is laid out, coalesced reporting while moving, a flush on close, and a
 * cursor that survives a reload from disk.
 */
const calls = vi.hoisted(() => ({
  setValue: [] as string[],
  setPosition: [] as { lineNumber: number; column: number }[],
  setSelection: [] as unknown[],
  setScrollTop: [] as number[],
  setScrollLeft: [] as number[],
  layout: 0,
}));

const hooks = vi.hoisted(() => ({
  cursor: null as ((event: { position: { lineNumber: number; column: number } }) => void) | null,
  scroll: null as (() => void) | null,
  position: { lineNumber: 1, column: 1 },
  selections: null as unknown[] | null,
  scrollTop: 0,
  scrollLeft: 0,
  clearModels: null as (() => void) | null,
}));

vi.mock("./monaco-stub", () => {
  const models = new Map<string, unknown>();
  hooks.clearModels = () => models.clear();
  function makeModel(uri: { path: string }, value: string, lang: string) {
    const listeners = new Set<() => void>();
    const model = {
      uri,
      value,
      lang,
      getValue: () => model.value,
      setValue: (next: string) => {
        calls.setValue.push(uri.path);
        model.value = next;
        for (const listener of listeners) listener();
      },
      getLanguageId: () => model.lang,
      isDisposed: () => false,
      dispose: () => {},
      updateOptions: () => {},
      onDidChangeContent: (cb: () => void) => {
        listeners.add(cb);
        return { dispose: () => listeners.delete(cb) };
      },
    };
    return model;
  }
  const fireCursor = () => hooks.cursor?.({ position: hooks.position });
  const editorApi = {
    getModel: (uri: { path: string }) => models.get(uri.path),
    createModel: (value: string, lang: string, uri: { path: string }) => {
      const model = makeModel(uri, value, lang);
      models.set(uri.path, model);
      return model;
    },
    create: (_el: unknown, opts: { model: ReturnType<typeof makeModel> }) => {
      const model = opts.model;
      return {
        getModel: () => model,
        getValue: () => model.getValue(),
        addAction: () => ({ dispose: () => {} }),
        addCommand: () => {},
        onDidChangeCursorPosition: (cb: typeof hooks.cursor) => {
          hooks.cursor = cb;
          return { dispose: () => {} };
        },
        onDidScrollChange: (cb: () => void) => {
          hooks.scroll = cb;
          return { dispose: () => {} };
        },
        onDidBlurEditorWidget: () => ({ dispose: () => {} }),
        getAction: () => undefined,
        updateOptions: () => {},
        layout: () => {
          calls.layout += 1;
        },
        focus: () => {},
        revealLineInCenter: () => {},
        getPosition: () => hooks.position,
        getSelections: () => hooks.selections,
        getScrollTop: () => hooks.scrollTop,
        getScrollLeft: () => hooks.scrollLeft,
        setPosition: (position: { lineNumber: number; column: number }) => {
          calls.setPosition.push(position);
          hooks.position = position;
          fireCursor();
        },
        setSelection: (selection: unknown) => {
          calls.setSelection.push(selection);
          const range = selection as { endLineNumber: number; endColumn: number };
          hooks.selections = [range];
          hooks.position = { lineNumber: range.endLineNumber, column: range.endColumn };
          fireCursor();
        },
        setScrollTop: (value: number) => {
          calls.setScrollTop.push(value);
          hooks.scrollTop = value;
          hooks.scroll?.();
        },
        setScrollLeft: (value: number) => {
          calls.setScrollLeft.push(value);
          hooks.scrollLeft = value;
          hooks.scroll?.();
        },
        dispose: () => {},
      };
    },
    setTheme: () => {},
    setModelLanguage: () => {},
    setModelMarkers: () => {},
    defineTheme: () => {},
    remeasureFonts: () => {},
  };
  return {
    Uri: {
      file: (p: string) => ({ path: p, toString: () => `file://${p}`, scheme: "file" }),
      parse: (p: string) => ({ path: p, toString: () => p, scheme: "file" }),
    },
    editor: editorApi,
    languages: {
      register: () => ({ dispose: () => {} }),
      setLanguageConfiguration: () => {},
      setMonarchTokensProvider: () => {},
      registerDocumentFormattingEditProvider: () => ({ dispose: () => {} }),
      registerCompletionItemProvider: () => ({ dispose: () => {} }),
      registerHoverProvider: () => ({ dispose: () => {} }),
      typescript: {
        typescriptDefaults: { setDiagnosticsOptions: () => {}, setCompilerOptions: () => {} },
        javascriptDefaults: { setDiagnosticsOptions: () => {}, setCompilerOptions: () => {} },
        JsxEmit: { ReactJSX: 4 },
        ScriptTarget: { ESNext: 99 },
        ModuleKind: { ESNext: 99 },
        ModuleResolutionKind: { NodeJs: 2 },
      },
    },
    KeyMod: { CtrlCmd: 2048, Alt: 1024, Shift: 512 },
    KeyCode: { KeyF: 33 },
    MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  };
});

vi.mock("../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(() => () => {}),
  WindowSetBackgroundColour: vi.fn(),
}));
vi.mock("../../wailsjs/go/main/App", () => ({
  CheckLanguageTools: vi.fn(async () => ({ languageInstalled: true, toolsInstalled: true })),
}));
vi.mock("../editor/lint", () => ({ lintOnSave: () => {} }));
vi.mock("../editor/monaco/setup", () => ({ setupMonaco: () => {} }));
vi.mock("../editor/keybinding", () => ({ getCustomActions: () => [] }));
vi.mock("../editor/monaco/apply", () => ({ applyLanguageFeatures: () => () => {} }));

import { ThemeProvider } from "../contexts/ThemeContext";
import type { EditorViewState } from "../editor/viewState";
import Editor from "../pages/Editor";

function reset() {
  calls.setValue.length = 0;
  calls.setPosition.length = 0;
  calls.setSelection.length = 0;
  calls.setScrollTop.length = 0;
  calls.setScrollLeft.length = 0;
  calls.layout = 0;
  hooks.cursor = null;
  hooks.scroll = null;
  hooks.position = { lineNumber: 1, column: 1 };
  hooks.selections = null;
  hooks.scrollTop = 0;
  hooks.scrollLeft = 0;
  hooks.clearModels?.();
}

function editor(props: {
  doc?: string;
  active?: boolean;
  initialViewState?: EditorViewState;
  onViewStateChange?: (state: EditorViewState) => void;
}) {
  return (
    <ThemeProvider>
      <Editor
        doc={props.doc ?? "v1"}
        langKey="typescript"
        path="/w/a.ts"
        active={props.active ?? true}
        {...(props.initialViewState ? { initialViewState: props.initialViewState } : {})}
        {...(props.onViewStateChange ? { onViewStateChange: props.onViewStateChange } : {})}
      />
    </ThemeProvider>
  );
}

/** Lets effects, the activation rAF and the 250ms view-state debounce run. */
async function settle(ms = 320) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("the editor's view state", () => {
  it("puts the cursor and selection back when a file opens", async () => {
    reset();
    render(
      editor({
        initialViewState: {
          line: 42,
          column: 7,
          selection: { startLineNumber: 40, startColumn: 2, endLineNumber: 44, endColumn: 9 },
        },
      }),
    );
    await settle();

    expect(calls.setSelection).toEqual([
      { startLineNumber: 40, startColumn: 2, endLineNumber: 44, endColumn: 9 },
    ]);
    expect(calls.setPosition).toEqual([]);
    expect(hooks.position).toEqual({ lineNumber: 44, column: 9 });
  });

  it("restores the viewport only once the tab has been laid out", async () => {
    reset();
    const saved: EditorViewState = { line: 12, column: 3, scrollTop: 312.5, scrollLeft: 16 };
    const { rerender } = render(editor({ active: false, initialViewState: saved }));
    await settle();

    // A hidden tab cannot scroll: the cursor is restored, the viewport waits.
    expect(calls.setPosition).toEqual([{ lineNumber: 12, column: 3 }]);
    expect(calls.setScrollTop).toEqual([]);
    expect(calls.setScrollLeft).toEqual([]);

    rerender(editor({ active: true, initialViewState: saved }));
    await settle();

    expect(calls.layout).toBeGreaterThan(0);
    expect(calls.setScrollTop).toEqual([312.5]);
    expect(calls.setScrollLeft).toEqual([16]);
  });

  it("reports cursor and scroll moves once per burst, not per event", async () => {
    reset();
    const onViewStateChange = vi.fn();
    render(editor({ onViewStateChange }));
    await settle();

    await act(async () => {
      hooks.position = { lineNumber: 12, column: 3 };
      hooks.cursor?.({ position: hooks.position });
      hooks.scrollTop = 120;
      hooks.scroll?.();
      hooks.position = { lineNumber: 13, column: 5 };
      hooks.cursor?.({ position: hooks.position });
    });
    await settle();

    expect(onViewStateChange).toHaveBeenCalledTimes(1);
    expect(onViewStateChange).toHaveBeenCalledWith({ line: 13, column: 5, scrollTop: 120 });
  });

  it("stays quiet when nothing moved (a save or a re-render is not a move)", async () => {
    reset();
    const onViewStateChange = vi.fn();
    const { rerender } = render(editor({ onViewStateChange }));
    await settle();

    rerender(editor({ doc: "v2", onViewStateChange }));
    await settle();

    expect(onViewStateChange).not.toHaveBeenCalled();
  });

  it("flushes the last position when the tab is closed", async () => {
    reset();
    const onViewStateChange = vi.fn();
    const { unmount } = render(editor({ onViewStateChange }));
    await settle();

    await act(async () => {
      hooks.position = { lineNumber: 77, column: 9 };
      hooks.cursor?.({ position: hooks.position });
    });
    // Closed before the debounce fires: the position must still be reported.
    unmount();

    expect(onViewStateChange).toHaveBeenCalledWith({ line: 77, column: 9 });
  });

  it("keeps the cursor when the buffer is reloaded from disk", async () => {
    reset();
    const { rerender } = render(editor({ initialViewState: { line: 5, column: 2 } }));
    await settle();
    expect(calls.setPosition).toEqual([{ lineNumber: 5, column: 2 }]);

    // A file changed outside the editor: Home republishes `doc` and the model
    // is replaced wholesale, which used to drop the cursor back to line 1.
    rerender(editor({ doc: "v2", initialViewState: { line: 5, column: 2 } }));
    await settle();

    expect(calls.setValue).toEqual(["/w/a.ts"]);
    expect(calls.setPosition).toEqual([
      { lineNumber: 5, column: 2 },
      { lineNumber: 5, column: 2 },
    ]);
  });
});
