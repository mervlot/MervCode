import { useCallback, useEffect, useMemo, useState } from "react";
import { GitStatus } from "../../../wailsjs/go/main/App";
import { useTheme } from "../../contexts/ThemeContext";
import type { FileTab } from "../../types";
import { AppIcon, navigationIcons } from "../icons";
import CommandPalette, { type Command } from "./CommandPalette";
import TopMenu from "./TopMenu";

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
  onOpenSettings: () => void;
  onOpenFolder: () => void;
  onToggleDevTools: () => void;
  rootPath: string | undefined;
}

function relativePath(path: string, rootPath: string | undefined): string {
  if (!rootPath) return path;
  const normalizedRoot = rootPath.replace(/[\\/]+$/, "");
  if (path.startsWith(normalizedRoot)) {
    const rel = path.slice(normalizedRoot.length).replace(/^[\\/]+/, "");
    if (rel) return rel;
  }
  return path;
}

function workspaceNameFromPath(rootPath: string | undefined): string | null {
  if (!rootPath) return null;
  const parts = rootPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? null;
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
  onOpenSettings,
  onOpenFolder,
  onToggleDevTools,
  rootPath,
}: HeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const [status, setStatus] = useState<GitStatusResult | null>(null);

  const commands: Command[] = useMemo(() => {
    const list: Command[] = [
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
        label: "Open Settings",
        category: "Navigate",
        shortcut: "Ctrl+,",
        icon: "gear",
        run: onOpenSettings,
      },
      {
        id: "open-folder",
        label: "Open Folder",
        category: "File",
        icon: "folder2-open",
        run: onOpenFolder,
      },
      {
        id: "toggle-lsp-inspector",
        label: "Toggle LSP Inspector",
        category: "Developer",
        shortcut: "Ctrl+Shift+L",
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
    setTerminalOpen,
    setSidebarCollapsed,
    toggleTheme,
    saveActiveFile,
    closeTab,
    closeAllTabs,
    setActiveTab,
    setActivePath,
    onOpenSettings,
    onOpenFolder,
    onToggleDevTools,
  ]);

  const refresh = useCallback(async () => {
    if (!rootPath) {
      setStatus(null);
      return;
    }
    try {
      const result = await GitStatus(rootPath);
      setStatus(result);
    } catch {
      setStatus(null);
    }
  }, [rootPath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activeTab = tabs.find((tab) => tab.path === activePath);
  const workspaceName = workspaceNameFromPath(rootPath);
  const title = activeTab ? relativePath(activeTab.path, rootPath) : "MervCode";

  return (
    <header className="relative flex h-9 w-full shrink-0 select-none items-center border-b border-subtle bg-panel">
      <TopMenu
        onOpenSettings={onOpenSettings}
        onOpenFolder={onOpenFolder}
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

      <div className="draggable pointer-events-none absolute inset-0 z-0 flex items-center justify-center px-14 sm:px-32 lg:px-44">
        <div className="pointer-events-auto flex min-w-0 max-w-full items-center gap-2 text-[12px]">
          <span className="truncate font-medium text-secondary">{title}</span>
          {workspaceName && (
            <>
              <span className="text-faint">—</span>
              <span className="hidden truncate text-tertiary sm:inline">{workspaceName}</span>
            </>
          )}
        </div>
      </div>

      <div className="no-drag relative z-10 ml-auto mr-2 flex items-center gap-1.5">
        {status?.isRepo && status.branch && (
          <span className="mr-1 hidden items-center gap-1.5 rounded px-2 py-1 text-[11px] text-tertiary md:flex">
            <AppIcon icon={navigationIcons["source-control"]} size={13} className="text-tertiary" />
            <span className="max-w-32 truncate">{status.branch}</span>
          </span>
        )}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          title="Command Palette (Ctrl+Shift+P)"
          className="flex h-7 items-center gap-2 rounded border border-subtle bg-surface px-2 text-[11.5px] text-tertiary transition-colors hover:border-subtle-strong hover:bg-hover hover:text-secondary"
        >
          <AppIcon icon={navigationIcons.search} size={13} />
          <span className="hidden sm:inline">Commands</span>
          <kbd className="hidden rounded border border-subtle-strong px-1 py-px font-mono text-[10px] text-faint lg:inline">
            Ctrl Shift P
          </kbd>
        </button>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />
    </header>
  );
}
