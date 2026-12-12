import type { FileTab, WorkspaceRoot } from "../../types";
import AndroidPanel from "./AndroidPanel";
import ErrorBoundary from "./ErrorBoundary";
import ExplorerPanel from "./ExplorerPanel";
import JvmPanel from "./JvmPanel";
import LeftBar from "./LeftBar";
import PlaceholderPanel from "./PlaceHolderPanel";
import SearchPanel from "./SearchPanel";
import SourceControlPanel from "./SourceControlPanel";

interface SidebarProps {
  activeTab: string;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  dragging: boolean;
  startResize: () => void;
  activeFile: FileTab | undefined;
  workspaceRoot: WorkspaceRoot | null;
  setWorkspaceRoot: (root: WorkspaceRoot | null) => void;
  openDirs: string[];
  onOpenDirsChange: (openDirs: string[]) => void;
  openFile: (file: FileTab, revealLine?: number) => void;
  openPathByString: (path: string, line?: number) => void;
  onOpenSettingsTab: () => void;
}

export default function Sidebar({
  activeTab,
  setActiveTab,
  sidebarWidth,
  sidebarCollapsed,
  setSidebarCollapsed,
  dragging,
  startResize,
  activeFile,
  workspaceRoot,
  setWorkspaceRoot,
  openDirs,
  onOpenDirsChange,
  openFile,
  openPathByString,
  onOpenSettingsTab,
}: SidebarProps) {
  function handleTabChange(tab: string) {
    if (sidebarCollapsed && tab === activeTab) {
      setSidebarCollapsed(false);
    } else if (tab === activeTab) {
      setSidebarCollapsed((v) => !v);
    } else {
      setActiveTab(tab);
      setSidebarCollapsed(false);
    }
  }

  return (
    <>
      <LeftBar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onOpenSettingsTab={onOpenSettingsTab}
      />

      {!sidebarCollapsed && (
        <div
          style={{ width: sidebarWidth }}
          className="h-full shrink-0 relative border-r border-subtle"
        >
          <ErrorBoundary label={`${activeTab} panel`} resetKey={activeTab}>
            {activeTab === "explorer" ? (
              <ExplorerPanel
                activeFile={activeFile ? { ...activeFile, isDir: false } : null}
                onFileOpen={openFile}
                onRootChange={setWorkspaceRoot}
                restoredOpenDirs={openDirs}
                onOpenDirsChange={onOpenDirsChange}
              />
            ) : activeTab === "search" ? (
              <SearchPanel
                rootPath={workspaceRoot?.path ?? null}
                onResultOpen={(path, line) => openPathByString(path, line)}
              />
            ) : activeTab === "source-control" ? (
              <SourceControlPanel
                rootPath={workspaceRoot?.path ?? null}
                onFileOpen={(path) => openPathByString(path)}
              />
            ) : activeTab === "android" ? (
              <AndroidPanel
                rootPath={workspaceRoot?.path ?? null}
                onBack={() => setActiveTab("explorer")}
              />
            ) : activeTab === "jvm" ? (
              <JvmPanel
                rootPath={workspaceRoot?.path ?? null}
                onBack={() => setActiveTab("explorer")}
              />
            ) : (
              <PlaceholderPanel activeTab={activeTab} onBack={() => setActiveTab("explorer")} />
            )}
          </ErrorBoundary>
          <div
            onMouseDown={startResize}
            className={`absolute top-0 right-0 w-1 h-full cursor-col-resize transition-colors ${
              dragging ? "bg-accent-soft-strong" : "hover:bg-(--bg-hover)"
            }`}
          />
        </div>
      )}
    </>
  );
}
