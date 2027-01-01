import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadLastRootPath, projectNameFromPath, saveLastRootPath } from "./persistence";

const LAST_ROOT_KEY = "mervcode.last-root-path";
const LEGACY_KEY = "mervcode.workspace-state";

describe("projectNameFromPath", () => {
  it("takes the last segment on both path styles", () => {
    expect(projectNameFromPath("/home/user/projects/mervcode")).toBe("mervcode");
    expect(projectNameFromPath("C:\\Users\\a\\projects\\mervcode")).toBe("mervcode");
  });

  it("ignores a trailing separator", () => {
    expect(projectNameFromPath("/home/user/projects/mervcode/")).toBe("mervcode");
  });

  it("falls back to the input when there is no separator", () => {
    expect(projectNameFromPath("mervcode")).toBe("mervcode");
    expect(projectNameFromPath("")).toBe("");
  });
});

describe("last workspace root", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips the current key", () => {
    expect(loadLastRootPath()).toBeNull();
    saveLastRootPath("/home/user/projects/mervcode");
    expect(loadLastRootPath()).toBe("/home/user/projects/mervcode");
    expect(window.localStorage.getItem(LAST_ROOT_KEY)).toBe("/home/user/projects/mervcode");
  });

  it("clears the key when saving null", () => {
    saveLastRootPath("/home/user/projects/mervcode");
    saveLastRootPath(null);
    expect(loadLastRootPath()).toBeNull();
  });

  it("migrates the legacy workspace-state blob", () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify({ rootPath: "/legacy/root", tabs: [] }));
    expect(loadLastRootPath()).toBe("/legacy/root");
  });

  it("survives a corrupt legacy blob", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    window.localStorage.setItem(LEGACY_KEY, "{not json");
    expect(loadLastRootPath()).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
