import type { Dispatch, SetStateAction } from "react";

import type { ThemeMode } from "../contexts/ThemeContext";
import type { FileTab } from "../types";

export interface ShellCommand {
  id: string;
  label: string;
  category?: string;
  shortcut?: string;
  icon?: string;
  run: () => void;
}

export interface ShellMenuLayoutItem {
  id: string;
  separatorBefore?: boolean;
}

export interface ShellMenuLayout {
  id: "file" | "view" | "navigate" | "developer";
  label: string;
  items: ShellMenuLayoutItem[];
}

export const SHELL_MENU_LAYOUT: readonly ShellMenuLayout[] = [
  {
    id: "file",
    label: "File",
    items: [
      { id: "open-folder" },
      { id: "save-file" },
      { id: "close-tab", separatorBefore: true },
      { id: "close-all-tabs" },
      { id: "quit", separatorBefore: true },
    ],
  },
  {
    id: "view",
    label: "View",
    items: [
      { id: "command-palette" },
      { id: "toggle-sidebar", separatorBefore: true },
      { id: "toggle-terminal" },
      { id: "toggle-theme", separatorBefore: true },
    ],
  },
  {
    id: "navigate",
    label: "Navigate",
    items: [
      { id: "show-explorer" },
      { id: "go-to-search" },
      { id: "go-to-source-control" },
      { id: "open-settings", separatorBefore: true },
    ],
  },
  {
    id: "developer",
    label: "Developer",
    items: [
      { id: "toggle-lsp-inspector" },
      { id: "show-android", separatorBefore: true },
      { id: "show-jvm" },
      { id: "show-go" },
      { id: "show-rust" },
      { id: "show-cpp" },
    ],
  },
];

export interface ShellCommandParams {
  tabs: FileTab[];
  activePath: string | null;
  sidebarCollapsed: boolean;
  terminalOpen: boolean;
  theme: ThemeMode;
  setActiveTab: Dispatch<SetStateAction<string>>;
  setActivePath: Dispatch<SetStateAction<string | null>>;
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>;
  setTerminalOpen: Dispatch<SetStateAction<boolean>>;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  toggleTheme: () => void;
  saveActiveFile: () => Promise<void>;
  closeTab: (path: string) => void;
  closeAllTabs: () => void;
  openSettings: () => void;
  openFolder: () => void;
  toggleDevTools: () => void;
}

export function buildShellCommands(params: ShellCommandParams): ShellCommand[] {
  const {
    tabs,
    activePath,
    sidebarCollapsed,
    terminalOpen,
    theme,
    setActiveTab,
    setActivePath,
    setSidebarCollapsed,
    setTerminalOpen,
    setPaletteOpen,
    toggleTheme,
    saveActiveFile,
    closeTab,
    closeAllTabs,
    openSettings,
    openFolder,
    toggleDevTools,
  } = params;

  const showSidebarTab = (tab: string) => {
    setSidebarCollapsed(false);
    setActiveTab(tab);
  };

  const list: ShellCommand[] = [
    {
      id: "toggle-terminal",
      label: terminalOpen ? "Close Terminal" : "Open Terminal",
      category: "View",
      shortcut: "Ctrl+`",
      icon: "terminal",
      run: () => setTerminalOpen((v) => !v),
    },
    {
      id: "toggle-sidebar",
      label: sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar",
      category: "View",
      shortcut: "Ctrl+B",
      icon: "layout-sidebar",
      run: () => setSidebarCollapsed((v) => !v),
    },
    {
      id: "toggle-theme",
      label: theme === "dark" ? "Switch to Light" : "Switch to Dark",
      category: "Appearance",
      icon: "circle-half",
      run: toggleTheme,
    },
    {
      id: "save-file",
      label: "Save Active File",
      category: "File",
      shortcut: "Ctrl+S",
      icon: "floppy",
      run: () => void saveActiveFile(),
    },
    {
      id: "close-tab",
      label: "Close Active Tab",
      category: "File",
      shortcut: "Ctrl+W",
      icon: "x-lg",
      run: () => {
        if (activePath) closeTab(activePath);
      },
    },
    {
      id: "close-all-tabs",
      label: "Close All Tabs",
      category: "File",
      icon: "x-lg",
      run: closeAllTabs,
    },
    {
      id: "go-to-search",
      label: "Search in Workspace",
      category: "Navigate",
      icon: "search",
      run: () => showSidebarTab("search"),
    },
    {
      id: "go-to-source-control",
      label: "Source Control",
      category: "Navigate",
      icon: "git",
      run: () => showSidebarTab("source-control"),
    },
    {
      id: "open-settings",
      label: "Open Settings",
      category: "Navigate",
      shortcut: "Ctrl+,",
      icon: "gear",
      run: openSettings,
    },
    {
      id: "open-folder",
      label: "Open Folder",
      category: "File",
      icon: "folder2-open",
      run: openFolder,
    },
    {
      id: "toggle-lsp-inspector",
      label: "Toggle LSP Inspector",
      category: "Developer",
      shortcut: "Ctrl+Shift+L",
      icon: "bug",
      run: toggleDevTools,
    },
    {
      id: "command-palette",
      label: "Command Palette",
      category: "View",
      shortcut: "Ctrl+Shift+P",
      icon: "search",
      run: () => setPaletteOpen(true),
    },
    {
      id: "quit",
      label: "Quit",
      category: "File",
      icon: "box-arrow-right",
      run: () => window.dispatchEvent(new CustomEvent("mervcode:quit")),
    },
    {
      id: "show-explorer",
      label: "Explorer",
      category: "Navigate",
      icon: "files",
      run: () => showSidebarTab("explorer"),
    },
    {
      id: "show-android",
      label: "Android",
      category: "Developer",
      icon: "phone",
      run: () => showSidebarTab("android"),
    },
    {
      id: "show-jvm",
      label: "Java & Kotlin",
      category: "Developer",
      icon: "braces",
      run: () => showSidebarTab("jvm"),
    },
    {
      id: "show-go",
      label: "Go",
      category: "Developer",
      icon: "gear-wide-connected",
      run: () => showSidebarTab("go"),
    },
    {
      id: "show-rust",
      label: "Rust",
      category: "Developer",
      icon: "gear",
      run: () => showSidebarTab("rust"),
    },
    {
      id: "show-cpp",
      label: "C/C++",
      category: "Developer",
      icon: "cpu",
      run: () => showSidebarTab("cpp"),
    },
  ];

  for (const t of tabs) {
    list.push({
      id: `goto-${t.path}`,
      label: t.name,
      category: "Go to File",
      icon: "file-earmark",
      run: () => setActivePath(t.path),
    });
  }

  return list;
}
