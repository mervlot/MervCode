import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The hook persists through the Wails bindings; the tests drive them directly
// so the file layer can be asserted without a backend.
const bindings = vi.hoisted(() => ({
  getSettings: vi.fn<() => Promise<string>>(async () => ""),
  saveSettings: vi.fn<(raw: string) => Promise<void>>(async () => undefined),
  getWorkspaceSettings: vi.fn<(root: string) => Promise<string>>(async () => ""),
}));

vi.mock("../../wailsjs/go/main/App", () => ({
  GetSettings: bindings.getSettings,
  SaveSettings: bindings.saveSettings,
  GetWorkspaceSettings: bindings.getWorkspaceSettings,
}));

import {
  defaultEditorSettings,
  mergeSettings,
  SETTINGS_SAVE_DEBOUNCE_MS,
  saveSettings,
  useEditorSettings,
} from "./useEditorSettings";

const STORAGE_KEY = "mervcode:editorSettings";

/** Lets the one-shot backend hydration settle before the test acts. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function readStored(): Record<string, unknown> | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

describe("mergeSettings", () => {
  it("keeps defaults for keys the saved object does not have", () => {
    const merged = mergeSettings(defaultEditorSettings, { fontSize: 20 });
    expect(merged.fontSize).toBe(20);
    expect(merged.tabSize).toBe(defaultEditorSettings.tabSize);
  });

  it("merges nested objects instead of replacing them", () => {
    const merged = mergeSettings(defaultEditorSettings, {
      minimap: { enabled: false },
    });
    const minimap = merged.minimap as Record<string, unknown>;
    expect(minimap.enabled).toBe(false);
    // sibling keys inside the nested object survive
    expect(minimap.side).toBe((defaultEditorSettings.minimap as Record<string, unknown>).side);
  });

  it("keeps unknown keys so a downgrade never destroys settings", () => {
    const merged = mergeSettings(defaultEditorSettings, {
      futureSetting: "x",
    }) as unknown as Record<string, unknown>;
    expect(merged.futureSetting).toBe("x");
  });

  it("falls back to defaults for a non-object payload", () => {
    expect(mergeSettings(defaultEditorSettings, "garbage")).toEqual(defaultEditorSettings);
    expect(mergeSettings(defaultEditorSettings, null)).toEqual(defaultEditorSettings);
    expect(mergeSettings(defaultEditorSettings, [1, 2, 3])).toEqual(defaultEditorSettings);
  });
});

describe("useEditorSettings persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    bindings.getSettings.mockResolvedValue("");
    bindings.saveSettings.mockResolvedValue(undefined);
    bindings.getWorkspaceSettings.mockResolvedValue("");
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it("hydrates from the backend file and seeds it from localStorage on first run", async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ fontSize: 21 }));
    bindings.getSettings.mockResolvedValue("");

    const { result } = renderHook(() => useEditorSettings());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.settings.fontSize).toBe(21);
    expect(bindings.saveSettings).toHaveBeenCalled();
    const seeded = bindings.saveSettings.mock.calls[0]?.[0] as string;
    expect(JSON.parse(seeded).fontSize).toBe(21);
  });

  it("prefers the backend file over localStorage", async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ fontSize: 11 }));
    bindings.getSettings.mockResolvedValue(JSON.stringify({ fontSize: 33 }));

    const { result } = renderHook(() => useEditorSettings());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.settings.fontSize).toBe(33);
  });

  it("merges the workspace layer over the user layer without editing the project", async () => {
    bindings.getSettings.mockResolvedValue(JSON.stringify({ fontSize: 14, tabSize: 2 }));
    bindings.getWorkspaceSettings.mockResolvedValue(JSON.stringify({ tabSize: 8 }));

    const { result } = renderHook(() => useEditorSettings("/workspace/project"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.settings.tabSize).toBe(8); // workspace wins
    expect(result.current.settings.fontSize).toBe(14); // user value survives
    expect(result.current.hasWorkspaceOverrides).toBe(true);

    // An edit goes to the user layer, never to the project.
    act(() => {
      result.current.updateSettings({ fontSize: 16 });
    });
    await act(async () => {
      vi.advanceTimersByTime(SETTINGS_SAVE_DEBOUNCE_MS);
    });
    const written = JSON.parse(bindings.saveSettings.mock.calls.at(-1)?.[0] as string);
    expect(written.fontSize).toBe(16);
    expect(written.tabSize).toBe(2);
  });

  it("drops the workspace layer when no workspace is open", async () => {
    bindings.getWorkspaceSettings.mockResolvedValue(JSON.stringify({ tabSize: 8 }));
    const { result, rerender } = renderHook(({ root }) => useEditorSettings(root), {
      initialProps: { root: "/workspace/project" as string | null },
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.hasWorkspaceOverrides).toBe(true);

    rerender({ root: null });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.hasWorkspaceOverrides).toBe(false);
    expect(result.current.settings.tabSize).toBe(defaultEditorSettings.tabSize);
  });

  it("coalesces a burst of changes into one write", async () => {
    // Slider drags fire dozens of change events; each used to synchronously
    // stringify ~200 fields and write to localStorage (AUDIT B3).
    const { result } = renderHook(() => useEditorSettings());
    await settle();

    act(() => {
      for (let size = 12; size <= 30; size += 1) {
        result.current.updateSettings({ fontSize: size });
      }
    });

    expect(readStored()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(SETTINGS_SAVE_DEBOUNCE_MS);
    });

    const stored = readStored();
    expect(stored?.fontSize).toBe(30);
  });

  it("flush() writes immediately, for the close guard to call", () => {
    const { result } = renderHook(() => useEditorSettings());
    act(() => {
      result.current.updateSettings({ tabSize: 8 });
    });
    expect(readStored()).toBeNull();

    act(() => {
      result.current.flush();
    });
    expect(readStored()?.tabSize).toBe(8);
  });

  it("writes the last pending change when the component unmounts", async () => {
    const { result, unmount } = renderHook(() => useEditorSettings());
    await settle();
    act(() => {
      result.current.updateSettings({ wordWrap: "on" });
    });
    expect(readStored()).toBeNull();

    unmount();
    expect(readStored()?.wordWrap).toBe("on");
  });

  it("saveSettings is a no-op instead of throwing when storage is full", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    // jsdom's localStorage is a getter-backed proxy, so the method is stubbed
    // on the prototype that every Storage instance shares.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => saveSettings(defaultEditorSettings)).not.toThrow();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
