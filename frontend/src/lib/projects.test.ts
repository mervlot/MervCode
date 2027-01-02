import { describe, expect, it } from "vitest";
import { sideBarTabsFor } from "../vars/sideBarTabs";
import {
  GENERIC_PROJECT,
  normalizeProjectTypeId,
  PROJECT_TYPES,
  panelsForProjectType,
  projectTypeMeta,
  relativeTime,
  sanitizeProjectName,
  shouldShowPicker,
} from "./projects";

/**
 * Projects are folders with a type. The type picks the toolchain panels the
 * activity bar shows and the files a new project is scaffolded with, so the
 * id set, the panel mapping and the folder-name sanitising all have to agree
 * with `project_types.go` on the backend.
 */
describe("project types", () => {
  it("offers the predefined types, each with a panel and a file list", () => {
    expect(PROJECT_TYPES.map((meta) => meta.id)).toEqual(["go", "java", "kotlin", "android"]);
    for (const meta of PROJECT_TYPES) {
      expect(meta.panels.length).toBeGreaterThan(0);
      expect(meta.files.length).toBeGreaterThan(0);
      expect(meta.name.length).toBeGreaterThan(0);
      expect(meta.blurb.length).toBeGreaterThan(0);
    }
  });

  it("maps a type to the sidebar panels it needs", () => {
    expect(panelsForProjectType("go")).toEqual(["go"]);
    expect(panelsForProjectType("java")).toEqual(["jvm"]);
    expect(panelsForProjectType("kotlin")).toEqual(["jvm"]);
    // An Android app is a JVM project: it gets the Java & Kotlin panel too.
    expect(panelsForProjectType("android")).toEqual(["jvm", "android"]);
    // A plain folder has no toolchain attached, so no extra icon.
    expect(panelsForProjectType("generic")).toEqual([]);
    expect(panelsForProjectType(undefined)).toEqual([]);
    expect(panelsForProjectType("rust")).toEqual([]);
  });

  it("normalises anything unknown to a generic folder", () => {
    expect(normalizeProjectTypeId("go")).toBe("go");
    expect(normalizeProjectTypeId("android")).toBe("android");
    expect(normalizeProjectTypeId("rust")).toBe("generic");
    expect(normalizeProjectTypeId(undefined)).toBe("generic");
    expect(normalizeProjectTypeId(42)).toBe("generic");
    expect(projectTypeMeta("nope")).toBe(GENERIC_PROJECT);
    expect(projectTypeMeta("kotlin").name).toBe("Kotlin");
  });
});

describe("the activity bar follows the project type", () => {
  const ids = (type?: string | null) => sideBarTabsFor(type).map((tab) => tab.id);

  it("always shows explorer, search, source control and the projects tab", () => {
    for (const type of [undefined, null, "generic", "go", "android"]) {
      const tabs = ids(type);
      expect(tabs.slice(0, 4)).toEqual(["explorer", "search", "source-control", "projects"]);
    }
  });

  it("adds only the panels that belong to the project", () => {
    expect(ids("go")).toEqual(["explorer", "search", "source-control", "projects", "go"]);
    expect(ids("java")).toEqual(["explorer", "search", "source-control", "projects", "jvm"]);
    expect(ids("kotlin")).toEqual(["explorer", "search", "source-control", "projects", "jvm"]);
    expect(ids("android")).toEqual([
      "explorer",
      "search",
      "source-control",
      "projects",
      "jvm",
      "android",
    ]);
    // No project type, no toolchain icon - and never a column of languages.
    expect(ids("generic")).toEqual(["explorer", "search", "source-control", "projects"]);
    expect(ids(undefined)).toEqual(["explorer", "search", "source-control", "projects"]);
  });

  it("never shows a toolchain the project does not use", () => {
    for (const type of [undefined, "generic", "go", "java", "kotlin", "android"]) {
      const tabs = ids(type);
      expect(new Set(tabs).size).toBe(tabs.length);
      for (const unused of ["rust", "cpp"]) {
        expect(tabs).not.toContain(unused);
      }
    }
  });
});

describe("when the project window is up", () => {
  it("is up when it was raised, or when there is no project and nothing is loading", () => {
    expect(shouldShowPicker({ pickerOpen: true, hasWorkspace: true, rootLoading: false })).toBe(
      true,
    );
    expect(shouldShowPicker({ pickerOpen: true, hasWorkspace: false, rootLoading: false })).toBe(
      true,
    );
    expect(shouldShowPicker({ pickerOpen: false, hasWorkspace: false, rootLoading: false })).toBe(
      true,
    );
  });

  it("waits while a saved workspace is still being restored", () => {
    expect(shouldShowPicker({ pickerOpen: false, hasWorkspace: false, rootLoading: true })).toBe(
      false,
    );
  });

  it("stays down while a project is open and nobody raised it", () => {
    expect(shouldShowPicker({ pickerOpen: false, hasWorkspace: true, rootLoading: false })).toBe(
      false,
    );
    // Exit project raises it, and it stays up while the folder finishes closing.
    expect(shouldShowPicker({ pickerOpen: true, hasWorkspace: true, rootLoading: true })).toBe(
      true,
    );
  });
});

describe("sanitizeProjectName", () => {
  it("mirrors the backend's folder-name rules", () => {
    expect(sanitizeProjectName("hello world")).toBe("hello-world");
    expect(sanitizeProjectName("  My App  ")).toBe("My-App");
    expect(sanitizeProjectName("my.project")).toBe("my-project");
    expect(sanitizeProjectName("../escape")).toBe("escape");
    expect(sanitizeProjectName("a/b\\c")).toBe("abc");
    expect(sanitizeProjectName("...")).toBe("project");
    expect(sanitizeProjectName("")).toBe("project");
    expect(sanitizeProjectName("go-app_2")).toBe("go-app_2");
  });
});

describe("relativeTime", () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);

  it("reads like a recent list", () => {
    expect(relativeTime(new Date(now - 10_000).toISOString(), now)).toBe("just now");
    expect(relativeTime(new Date(now - 12 * 60_000).toISOString(), now)).toBe("12 min ago");
    expect(relativeTime(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe("3 h ago");
    expect(relativeTime(new Date(now - 4 * 86_400_000).toISOString(), now)).toBe("4 d ago");
    expect(relativeTime("", now)).toBe("");
    expect(relativeTime("not a date", now)).toBe("");
  });
});
