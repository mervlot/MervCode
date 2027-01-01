/**
 * Projects: a folder plus a type.
 *
 * The type decides two things in the UI: which files a new project is
 * scaffolded with, and which single toolchain panel the activity bar shows
 * (one icon, dedicated to the open project - no column of language icons).
 *
 * The metadata below mirrors `project_types.go` (templates, ids). Keep the two
 * in step: `normalizeProjectTypeId` only accepts the ids the backend knows.
 */

export type ProjectTypeId = "go" | "java" | "kotlin" | "android" | "generic";

export interface ProjectTypeMeta {
  id: ProjectTypeId;
  name: string;
  blurb: string;
  /** Sidebar panel dedicated to this type; null = no extra activity-bar icon. */
  panel: string | null;
  /** Files a new project of this type starts with (relative paths). */
  files: string[];
  /** bootstrap-icons class used in the picker and the sidebar. */
  icon: string;
}

export const PROJECT_TYPES: ProjectTypeMeta[] = [
  {
    id: "go",
    name: "Go",
    blurb: "A main package with a go.mod, ready for the Go panel.",
    panel: "go",
    files: ["go.mod", "main.go"],
    icon: "bi bi-code-slash",
  },
  {
    id: "java",
    name: "Java",
    blurb: "A Main class you can compile and run with a JDK.",
    panel: "jvm",
    files: ["Main.java"],
    icon: "bi bi-cup-hot",
  },
  {
    id: "kotlin",
    name: "Kotlin",
    blurb: "A Main.kt entry point for the JVM toolchain.",
    panel: "jvm",
    files: ["Main.kt"],
    icon: "bi bi-braces",
  },
  {
    id: "android",
    name: "Android",
    blurb: "A minimal Gradle app with one activity.",
    panel: "android",
    files: [
      "settings.gradle.kts",
      "build.gradle.kts",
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
  panel: null,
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

/** The sidebar panel dedicated to a project type, if it has one. */
export function panelForProjectType(id: string | null | undefined): string | null {
  return projectTypeMeta(id).panel;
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
