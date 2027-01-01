import type { NavigationIconId } from "../components/icons";
import { panelsForProjectType } from "../lib/projects";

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

// One icon per toolchain panel. A type lists the panels it needs (Android is
// a JVM project too, so it gets both); a folder project needs none.
const PANEL_TABS: Record<string, SideBarTab> = {
  go: { id: "go", icon: "go", label: "Go" },
  jvm: { id: "jvm", icon: "jvm", label: "Java & Kotlin" },
  android: { id: "android", icon: "android", label: "Android" },
};

/**
 * The activity bar is built from the open project's type: four fixed tabs plus
 * the panels that project needs, and nothing else. A Go project shows Go, an
 * Android project shows Java & Kotlin and Android, a plain folder shows neither.
 */
export function sideBarTabsFor(projectType?: string | null): SideBarTab[] {
  const panels = panelsForProjectType(projectType)
    .map((panel) => PANEL_TABS[panel])
    .filter((tab): tab is SideBarTab => tab !== undefined);
  return [...BASE_TABS, ...panels];
}

export default sideBarTabsFor();
