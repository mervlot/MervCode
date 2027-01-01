import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * A save must be invisible to the editor column.
 *
 * The Monaco editor is created once per tab and its model is owned by that
 * editor; anything that re-creates the editor, re-sets the model, re-applies
 * options or forces a layout on save reads to the user as the code pane
 * flickering (docs/AUDIT_SUGGESTIONS.md, "editor flickers on save"). These
 * tests pin the save path down: same editor instance, no model reset, no
 * option re-apply, and no DOM node added or removed in the tab strip.
 */
const calls = vi.hoisted(() => ({
  create: 0,
  createModel: 0,
  setValue: [] as string[],
  updateOptions: 0,
  modelUpdateOptions: 0,
  layout: 0,
  setTheme: [] as string[],
}));

vi.mock("./monaco-stub", () => {
  const models = new Map<string, unknown>();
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
      updateOptions: () => {
        calls.modelUpdateOptions += 1;
      },
      onDidChangeContent: (cb: () => void) => {
        listeners.add(cb);
        return { dispose: () => listeners.delete(cb) };
      },
    };
    return model;
  }
  const editorApi = {
    getModel: (uri: { path: string }) => models.get(uri.path),
    createModel: (value: string, lang: string, uri: { path: string }) => {
      calls.createModel += 1;
      const model = makeModel(uri, value, lang);
      models.set(uri.path, model);
      return model;
    },
    create: (_el: unknown, opts: { model: ReturnType<typeof makeModel> }) => {
      calls.create += 1;
      const model = opts.model;
      return {
        getModel: () => model,
        getValue: () => model.getValue(),
        addAction: () => ({ dispose: () => {} }),
        addCommand: () => {},
        onDidChangeCursorPosition: () => ({ dispose: () => {} }),
        onDidBlurEditorWidget: () => ({ dispose: () => {} }),
        getAction: () => undefined,
        updateOptions: () => {
          calls.updateOptions += 1;
        },
        layout: () => {
          calls.layout += 1;
        },
        focus: () => {},
        revealLineInCenter: () => {},
        setPosition: () => {},
        dispose: () => {},
      };
    },
    setTheme: (theme: string) => {
      calls.setTheme.push(theme);
    },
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

import EditorArea from "../components/editor/EditorArea";
import { ThemeProvider } from "../contexts/ThemeContext";
import { defaultEditorSettings } from "../hooks/useEditorSettings";
import type { FileTab } from "../types";

const TAB: FileTab = { name: "a.ts", path: "/w/a.ts", isDir: false, content: "v1" };

function area(tabs: FileTab[], dirty: (path: string) => boolean) {
  return (
    <ThemeProvider>
      <EditorArea
        tabs={tabs}
        activePath="/w/a.ts"
        setActivePath={() => {}}
        language="typescript"
        settings={defaultEditorSettings}
        setCursor={() => {}}
        activeFile={tabs[0]}
        isDirty={dirty}
        closeTab={() => {}}
        closeOthers={() => {}}
        closeTabsToRight={() => {}}
        closeAllTabs={() => {}}
        copyTabPath={() => {}}
        revealTabInExplorer={() => {}}
        onReorderTabs={() => {}}
        onEditorReady={() => {}}
        onChange={() => {}}
        onSave={() => {}}
        getTabContent={(path) => (path === "/w/a.ts" ? "v2" : undefined)}
        onOpenFolder={() => {}}
        rootPath="/w"
      />
    </ThemeProvider>
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

describe("the editor column on save", () => {
  it("keeps one editor instance and never resets the model", async () => {
    const { rerender } = render(area([TAB], () => true));
    await settle();
    const atMount = { ...calls, setValue: [...calls.setValue] };
    expect(calls.create).toBe(1);
    expect(calls.createModel).toBe(1);

    // Exactly what useFileOps.saveByPath publishes after WriteFile resolves:
    // a new tabs array carrying the saved content, and the dirty flag cleared.
    rerender(area([{ ...TAB, content: "v2" }], () => false));
    await settle();

    expect(calls.create).toBe(atMount.create);
    expect(calls.createModel).toBe(atMount.createModel);
    expect(calls.setValue).toEqual(atMount.setValue);
    expect(calls.updateOptions).toBe(atMount.updateOptions);
    expect(calls.modelUpdateOptions).toBe(atMount.modelUpdateOptions);
    expect(calls.layout).toBe(atMount.layout);
    expect(calls.setTheme).toEqual(atMount.setTheme);
  });

  it("cross-fades the tab's unsaved dot and close button instead of swapping nodes", async () => {
    const { container, rerender } = render(area([TAB], () => true));
    // The unsaved dot is one of the few things that carries Ice Blue.
    const dot = () => container.querySelectorAll(".bg-ice.rounded-full").length;
    const close = () => container.querySelectorAll('[aria-label="Close a.ts"]').length;

    expect(dot()).toBe(1);
    expect(close()).toBe(1);

    rerender(area([{ ...TAB, content: "v2" }], () => false));
    await settle();

    // Both nodes are still there - only their opacity classes changed, so the
    // tab strip does not insert or remove a single element on save.
    expect(dot()).toBe(1);
    expect(close()).toBe(1);
  });
});
