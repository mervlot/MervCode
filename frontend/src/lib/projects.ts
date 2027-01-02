/**
 * Projects: a folder plus a type.
 *
 * The type decides two things in the UI: which files a new project is
 * scaffolded with, and which toolchain panels the activity bar shows. A type
 * lists the panels it needs - Go has one, Java and Kotlin share the JVM panel,
 * and an Android project is a JVM project too, so it gets both - and nothing
 * else is ever added to the rail.
 *
 * The metadata below mirrors `project_types.go` (templates, ids). Keep the two
 * in step: `normalizeProjectTypeId` only accepts the ids the backend knows.
 */

export type ProjectTypeId = "go" | "java" | "kotlin" | "android" | "generic";

export interface ProjectTypeMeta {
  id: ProjectTypeId;
  name: string;
  blurb: string;
  /** Sidebar panels this type needs, in rail order; empty = no extra icon. */
  panels: string[];
  /** Files a new project of this type starts with (relative paths). */
  files: string[];
  /** bootstrap-icons class used in the picker and the sidebar. */
  icon: string;
}

export const PROJECT_TYPES: ProjectTypeMeta[] = [
  {
    id: "go",
    name: "Go",
    blurb: "A small Go demo: a greeting you can run and a test that pins it.",
    panels: ["go"],
    files: ["go.mod", "main.go", "main_test.go", "README.md"],
    icon: "bi bi-code-slash",
  },
  {
    id: "java",
    name: "Java",
    blurb: "A two-class Java demo you can compile and run with a JDK.",
    panels: ["jvm"],
    files: ["Main.java", "Greeting.java", "README.md"],
    icon: "bi bi-cup-hot",
  },
  {
    id: "kotlin",
    name: "Kotlin",
    blurb: "A Kotlin demo with a greeting object, ready for the JVM toolchain.",
    panels: ["jvm"],
    files: ["Main.kt", "Greeting.kt", "README.md"],
    icon: "bi bi-braces",
  },
  {
    id: "android",
    name: "Android",
    blurb: "A small Gradle app: one activity that counts taps.",
    // An Android app is a JVM project: it needs the Java & Kotlin panel too.
    panels: ["jvm", "android"],
    files: [
      "settings.gradle.kts",
      "build.gradle.kts",
      "gradle.properties",
      "README.md",
      "app/build.gradle.kts",
      "app/src/main/AndroidManifest.xml",
      "app/src/main/java/com/example/<name>/MainActivity.kt",
    ],
    icon: "bi bi-phone",
  },
];

/** A plain folder: no toolchain attached, no extra activity-bar icon. */
export const GENERIC_PROJECT: ProjectTypeMeta = {
  id: "generic",
  name: "Folder",
  blurb: "Any folder. You can attach a type later from the Projects tab.",
  panels: [],
  files: [],
  icon: "bi bi-folder2",
};

export interface ProjectSummary {
  rootPath: string;
  name: string;
  type: string;
  updatedAt: string;
}

const BY_ID = new Map<string, ProjectTypeMeta>([
  ...PROJECT_TYPES.map((meta) => [meta.id as string, meta] as const),
  [GENERIC_PROJECT.id, GENERIC_PROJECT],
]);

export function normalizeProjectTypeId(value: unknown): ProjectTypeId {
  return typeof value === "string" && BY_ID.has(value) ? (value as ProjectTypeId) : "generic";
}

export function projectTypeMeta(id: string | null | undefined): ProjectTypeMeta {
  return BY_ID.get(id ?? "") ?? GENERIC_PROJECT;
}

/** The sidebar panels a project type needs, in rail order. */
export function panelsForProjectType(id: string | null | undefined): string[] {
  return projectTypeMeta(id).panels;
}

/**
 * When the project window is up.
 *
 * It is raised explicitly (sidebar's New project / Switch project, or Exit
 * project) or it is the app itself - no project open and nothing being
 * restored. While a saved workspace is still being read the window waits, so
 * it never flashes over a workspace that is about to appear.
 */
export function shouldShowPicker(state: {
  pickerOpen: boolean;
  hasWorkspace: boolean;
  rootLoading: boolean;
}): boolean {
  return state.pickerOpen || (!state.hasWorkspace && !state.rootLoading);
}

/**
 * Mirrors Go's `sanitizeFolderName`: what the new project's folder will
 * actually be called, so the picker can show it before anything is created.
 */
export function sanitizeProjectName(name: string): string {
  let out = "";
  let lastDash = false;
  for (const char of name.trim()) {
    if (/[\p{L}\p{N}_-]/u.test(char)) {
      out += char;
      lastDash = false;
    } else if (/\s|\./.test(char)) {
      if (out.length > 0 && !lastDash) {
        out += "-";
        lastDash = true;
      }
    }
  }
  out = out.replace(/^[-_.]+|[-_.]+$/g, "");
  return out || "project";
}

/** "just now", "12 min ago", "3 days ago" - enough for a recent list. */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(then).toLocaleDateString();
}

/** Where new projects are saved by default (last folder used, if any). */
const PARENT_KEY = "mervcode.projects.parent";

export function loadProjectsParent(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(PARENT_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveProjectsParent(dir: string) {
  if (typeof window === "undefined" || !dir) return;
  try {
    window.localStorage.setItem(PARENT_KEY, dir);
  } catch {
    // A blocked localStorage must not break project creation.
  }
}
