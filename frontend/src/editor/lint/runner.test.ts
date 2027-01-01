import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Monaco keys marker decorations by marker *identity*: re-publishing an
 * unchanged set still destroys and recreates every squiggle, minimap mark and
 * overview-ruler lane, which reads as the editor's decoration layer blinking
 * on every save. The runner therefore publishes only when the set changed.
 */
const lintDocument = vi.hoisted(() => vi.fn<() => Promise<unknown[]>>(async () => []));
const setModelMarkers = vi.hoisted(() => vi.fn());

vi.mock("../../../wailsjs/go/main/App", () => ({ LintDocument: lintDocument }));
vi.mock("../../test/monaco-stub", () => ({
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  Uri: { parse: (v: string) => v, file: (v: string) => v },
  editor: { setModelMarkers, getModelMarkers: () => [] },
}));

import { registerLinter } from "./runner";

interface FakeModel {
  uri: { fsPath: string };
  getValue: () => string;
  getLanguageId: () => string;
  isDisposed: () => boolean;
  onDidChangeContent: (cb: () => void) => { dispose: () => void };
  emitChange: () => void;
}

function makeModel(): FakeModel {
  const listeners = new Set<() => void>();
  return {
    uri: { fsPath: "/w/a.ts" },
    getValue: () => "const a = 1;",
    getLanguageId: () => "typescript",
    isDisposed: () => false,
    onDidChangeContent: (cb) => {
      listeners.add(cb);
      return { dispose: () => listeners.delete(cb) };
    },
    emitChange: () => {
      for (const listener of listeners) listener();
    },
  };
}

const diagnostics = [
  { severity: "warning", message: "no-unused-vars", line: 1, column: 7, ruleId: "no-unused-vars" },
];

async function flushTimers(ms = 600) {
  await vi.advanceTimersByTimeAsync(ms);
  // let the awaited LintDocument promise settle
  await vi.advanceTimersByTimeAsync(0);
}

describe("registerLinter marker publishing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    lintDocument.mockReset();
    lintDocument.mockResolvedValue(diagnostics);
    setModelMarkers.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("publishes once for an unchanged diagnostic set, and again when it changes", async () => {
    const model = makeModel();
    const cleanup = registerLinter("typescript", model as never);

    await flushTimers();
    expect(setModelMarkers).toHaveBeenCalledTimes(1);

    // A save re-runs the linter against the same content: same markers, and
    // Monaco must not be asked to rebuild its decorations.
    model.emitChange();
    await flushTimers();
    expect(setModelMarkers).toHaveBeenCalledTimes(1);

    // A genuinely different result is published.
    lintDocument.mockResolvedValue([
      { severity: "error", message: "boom", line: 2, column: 1, ruleId: "boom" },
    ]);
    model.emitChange();
    await flushTimers();
    expect(setModelMarkers).toHaveBeenCalledTimes(2);

    cleanup();
    // Disposing clears the markers exactly once.
    expect(setModelMarkers).toHaveBeenCalledTimes(3);
  });
});
