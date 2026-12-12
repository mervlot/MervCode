import type { NavigationIconId } from "../components/icons";

export interface SideBarTab {
  id: string;
  icon: NavigationIconId;
  label: string;
}

const tabs: SideBarTab[] = [
  {
    id: "explorer",
    icon: "explorer",
    label: "Explorer",
  },
  {
    id: "search",
    icon: "search",
    label: "Search",
  },
  {
    id: "source-control",
    icon: "source-control",
    label: "Source Control",
  },
  {
    id: "android",
    icon: "android",
    label: "Android",
  },
  {
    id: "jvm",
    icon: "jvm",
    label: "Java & Kotlin",
  },
];
export default tabs;
