import type { NavigationIconId } from "../components/icons";
import { panelForProjectType } from "../lib/projects";

export interface SideBarTab {
  id: string;
  icon: NavigationIconId;
  label: string;
}

// Always there: the file tree, search, git, and the tab that manages the
// project you are in.
const BASE_TABS: SideBarTab[] = [
  { id: "explorer", icon: "explorer", label: "Explorer" },
  { id: "search", icon: "search", label: "Search" },
  { id: "source-control", icon: "source-control", label: "Source Control" },
  { id: "projects", icon: "projects", label: "Projects" },
];

// One icon per project type - the panel dedicated to that toolchain. A project
// without a type shows no extra icon at all.
const PANEL_TABS: Record<string, SideBarTab> = {
  go: { id: "go", icon: "go", label: "Go" },
  jvm: { id: "jvm", icon: "jvm", label: "Java & Kotlin" },
  android: { id: "android", icon: "android", label: "Android" },
};

/**
 * The activity bar is built from the open project's type: four fixed tabs plus
 * the single panel that belongs to this project. Language icons for toolchains
 * the project does not use are not shown.
 */
export function sideBarTabsFor(projectType?: string | null): SideBarTab[] {
  const panel = panelForProjectType(projectType);
  const tab = panel ? PANEL_TABS[panel] : undefined;
  return tab ? [...BASE_TABS, tab] : [...BASE_TABS];
}

export default sideBarTabsFor();
