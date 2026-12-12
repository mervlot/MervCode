import { useEffect, useMemo, useState, useCallback } from "react";
import CommandPalette, { type Command } from "./CommandPalette";
import TopMenu from "./TopMenu";
import { useTheme } from "../../contexts/ThemeContext";
import type { FileTab } from "../../types";
import { GitStatus } from "../../../wailsjs/go/main/App";
import { AppIcon, navigationIcons } from "../icons";

interface GitFileStatus {
  path: string;
  rel: string;
  status: string;
}

interface GitStatusResult {
  isRepo: boolean;
  branch: string;
  files: GitFileStatus[];
}
interface HeaderProps {
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  saveActiveFile: () => Promise<void>;
  activePath: string | null;
  closeTab: (path: string) => void;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  closeAllTabs: () => void;
  setActivePath: React.Dispatch<React.SetStateAction<string | null>>;
  tabs: FileTab[];
  paletteOpen: boolean;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenSettingsTab: () => void;
  onToggleDevTools: () => void;
  rootPath: string | undefined;
}

export default function Header({
  terminalOpen,
  setTerminalOpen,
  sidebarCollapsed,
  setSidebarCollapsed,
  saveActiveFile,
  activePath,
  closeTab,
  setActiveTab,
  closeAllTabs,
  setActivePath,
  tabs,
  paletteOpen,
  setPaletteOpen,
  onOpenSettingsTab,
  onToggleDevTools,
  rootPath,
}: HeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commands: Command[] = useMemo(() => {
    const list: Command[] = [
      {
        id: "toggle-terminal",
        label: terminalOpen ? "Close Terminal" : "Open Terminal",
        category: "View",
        shortcut: "Ctrl `",
        icon: "terminal",
        run: () => setTerminalOpen((v) => !v),
      },
      {
        id: "toggle-sidebar",
        label: sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar",
        category: "View",
        shortcut: "Ctrl B",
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
        shortcut: "Ctrl S",
        icon: "floppy",
        run: () => void saveActiveFile(),
      },
      {
        id: "close-tab",
        label: "Close Active Tab",
        category: "File",
        shortcut: "Ctrl W",
        icon: "x-lg",
        run: () => activePath && closeTab(activePath),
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
        run: () => {
          setSidebarCollapsed(false);
          setActiveTab("search");
        },
      },
      {
        id: "go-to-source-control",
        label: "Source Control",
        category: "Navigate",
        icon: "git",
        run: () => {
          setSidebarCollapsed(false);
          setActiveTab("source-control");
        },
      },
      {
        id: "open-settings",
        label: "Settings",
        category: "Navigate",
        shortcut: "Ctrl+,",
        icon: "gear",
        run: () => {
          onOpenSettingsTab();
        },
      },
      {
        id: "open-folder",
        label: "Open Folder",
        category: "File",
        icon: "folder2-open",
        run: () => {
          setSidebarCollapsed(false);
          setActiveTab("explorer");
          window.dispatchEvent(new CustomEvent("mervcode:open-folder"));
        },
      },
      {
        id: "toggle-lsp-inspector",
        label: "Developer: Toggle LSP Inspector",
        category: "Developer",
        shortcut: "Ctrl Shift L",
        icon: "bug",
        run: onToggleDevTools,
      },
    ];

    tabs.forEach((t: FileTab) => {
      list.push({
        id: `goto-${t.path}`,
        label: t.name,
        category: "Go to File",
        icon: "file-earmark",
        run: () => setActivePath(t.path),
      });
    });

    return list;
  }, [
    terminalOpen,
    sidebarCollapsed,
    theme,
    tabs,
    activePath,
    onOpenSettingsTab,
    onToggleDevTools,
  ]);

  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const refresh = useCallback(async () => {
    if (!rootPath) {
      setStatus(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await GitStatus(rootPath);
      setStatus(result);
    } catch {
      setError("Couldn't read git status.");
    } finally {
      setLoading(false);
    }
  }, [rootPath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  return (
    <header className="h-9 w-full bg-panel border-b border-subtle flex items-center select-none shrink-0">
      <TopMenu
        onOpenSettingsTab={onOpenSettingsTab}
        saveActiveFile={saveActiveFile}
        toggleTheme={toggleTheme}
        terminalOpen={terminalOpen}
        setTerminalOpen={setTerminalOpen}
        sidebarCollapsed={sidebarCollapsed}
        setSidebarCollapsed={setSidebarCollapsed}
        setPaletteOpen={setPaletteOpen}
        closeAllTabs={closeAllTabs}
        activePath={activePath}
        closeTab={closeTab}
      />
      <div className="draggable flex-1 h-full flex items-center ">
        <AppIcon
          icon={navigationIcons["source-control"]}
          size={20}
          className="text-faint tracking-wide select-none mr-2"
        />
        <span className="text-[12px] font-semibold text-faint tracking-wide select-none">
          {status?.branch}
        </span>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
    </header>
  );
}
