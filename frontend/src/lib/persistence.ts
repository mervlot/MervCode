import {
  ListRecentProjects,
  LoadProjectWorkspaceState,
  SaveProjectWorkspaceState,
} from "../../wailsjs/go/main/App";
import { main } from "../../wailsjs/go/models";
import { type EditorViewState, normalizeViewStateMap } from "../editor/viewState";
import type { FileTab } from "../types";
import { normalizeProjectTypeId } from "./projects";

const LAST_ROOT_KEY = "mervcode.last-root-path";
const LEGACY_STORAGE_KEY = "mervcode.workspace-state";

export interface ProjectWorkspaceState {
  rootPath: string;
  name: string;
  activePath?: string;
  tabs: FileTab[];
  openDirs: string[];
  toolchains?: Record<
    string,
    {
      language: string;
      lsp?: string;
      formatter?: string;
      linter?: string;
      markers?: string[];
    }
  >;
  updatedAt?: string;
  /** Cursor/selection/scroll per file path, so reopening a file (or the app)
   *  lands where the user left off instead of at line 1. */
  editorState?: Record<string, EditorViewState>;
  /** Predefined project type ("go", "java", "kotlin", "android") or generic. */
  projectType?: string;
}

export interface RecentProject {
  rootPath: string;
  name: string;
  updatedAt: string;
}

export function loadLastRootPath(): string | null {
  if (typeof window === "undefined") return null;

  try {
    const rootPath = window.localStorage.getItem(LAST_ROOT_KEY);
    if (rootPath) return rootPath;

    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacyRaw) return null;
    const legacy = JSON.parse(legacyRaw);
    return typeof legacy.rootPath === "string" ? legacy.rootPath : null;
  } catch (error) {
    console.warn("Failed to restore last workspace root", error);
    return null;
  }
}

export function saveLastRootPath(rootPath: string | null) {
  if (typeof window === "undefined") return;

  try {
    if (rootPath) {
      window.localStorage.setItem(LAST_ROOT_KEY, rootPath);
    } else {
      window.localStorage.removeItem(LAST_ROOT_KEY);
    }
  } catch (error) {
    console.warn("Failed to persist last workspace root", error);
  }
}

export async function loadProjectState(rootPath: string): Promise<ProjectWorkspaceState> {
  const state = (await LoadProjectWorkspaceState(rootPath)) as ProjectWorkspaceState;
  const normalized: ProjectWorkspaceState = {
    rootPath: state.rootPath,
    name: state.name || projectNameFromPath(state.rootPath),
    tabs: Array.isArray(state.tabs) ? state.tabs : [],
    openDirs: Array.isArray(state.openDirs) ? state.openDirs : [],
    toolchains: state.toolchains || {},
  };
  if (state.activePath) normalized.activePath = state.activePath;
  if (state.updatedAt) normalized.updatedAt = state.updatedAt;
  normalized.editorState = normalizeViewStateMap(state.editorState);
  normalized.projectType = normalizeProjectTypeId(state.projectType);
  return normalized;
}

let pendingSave: Promise<void> = Promise.resolve();

export function saveProjectState(
  state: ProjectWorkspaceState,
  options: { updateLastRoot?: boolean } = {},
): Promise<void> {
  if (options.updateLastRoot !== false) saveLastRootPath(state.rootPath);
  const snapshot = new main.ProjectWorkspaceState({
    ...state,
    name: state.name || projectNameFromPath(state.rootPath),
    tabs: state.tabs ?? [],
    openDirs: state.openDirs ?? [],
    editorState: state.editorState ?? {},
    projectType: state.projectType ?? "generic",
  });
  // Serialize saves so an older snapshot can never land after a newer one.
  const next = pendingSave.catch(() => {}).then(() => SaveProjectWorkspaceState(snapshot));
  pendingSave = next.catch(() => {});
  return next;
}

export async function listRecentProjects(): Promise<RecentProject[]> {
  const projects = (await ListRecentProjects()) as RecentProject[];
  return Array.isArray(projects) ? projects : [];
}

export function projectNameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}
