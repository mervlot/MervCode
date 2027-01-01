/**
 * Minimal stand-in for `monaco-editor` in unit tests.
 *
 * Several modules under test import Monaco for a handful of constants
 * (`MarkerSeverity`), a URI parser and `editor.getModel`. Loading the real
 * editor bundle in jsdom is slow and, worse, monaco-editor's package.json has
 * no `main`/`exports` entry so Vite's test resolver cannot even resolve it.
 * Vitest aliases the package to this file (see vitest.config.ts).
 */
export const MarkerSeverity = {
  Hint: 1,
  Info: 2,
  Warning: 4,
  Error: 8,
} as const;

export const Uri = {
  parse(value: string) {
    return { toString: () => value, scheme: "file", path: value };
  },
  file(value: string) {
    return { toString: () => `file://${value}`, scheme: "file", path: value };
  },
};

export const editor = {
  getModel: () => undefined,
  createModel: () => {
    throw new Error("monaco stub: createModel is not available in unit tests");
  },
};

export const languages = {
  register: () => ({ dispose: () => {} }),
  registerCompletionItemProvider: () => ({ dispose: () => {} }),
  registerHoverProvider: () => ({ dispose: () => {} }),
};

export default { MarkerSeverity, Uri, editor, languages };
