import type { FileTab, WorkspaceRoot } from "../../types";
import AndroidPanel from "./AndroidPanel";
import CppPanel from "./CppPanel";
import ErrorBoundary from "./ErrorBoundary";
import ExplorerPanel from "./ExplorerPanel";
import GoPanel from "./GoPanel";
import JvmPanel from "./JvmPanel";
import LeftBar from "./LeftBar";
import PlaceholderPanel from "./PlaceHolderPanel";
import RustPanel from "./RustPanel";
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
  onOpenSettings: () => void;
  openFolderRequest: number;
  onOpenFolderRequestHandled: () => void;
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
  onOpenSettings,
  openFolderRequest,
  onOpenFolderRequestHandled,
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
        onOpenSettings={onOpenSettings}
      />

      {!sidebarCollapsed && (
        <div
          style={{ width: sidebarWidth }}
          className="relative h-full min-w-0 shrink-0 overflow-hidden border-r border-subtle bg-panel"
        >
          <ErrorBoundary label={`${activeTab} panel`} resetKey={activeTab}>
            {activeTab === "explorer" ? (
              <ExplorerPanel
                activeFile={activeFile ? { ...activeFile, isDir: false } : null}
                onFileOpen={openFile}
                onRootChange={setWorkspaceRoot}
                restoredOpenDirs={openDirs}
                onOpenDirsChange={onOpenDirsChange}
                openFolderRequest={openFolderRequest}
                onOpenFolderRequestHandled={onOpenFolderRequestHandled}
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
            ) : activeTab === "go" ? (
              <GoPanel
                rootPath={workspaceRoot?.path ?? null}
                onBack={() => setActiveTab("explorer")}
              />
            ) : activeTab === "cpp" ? (
              <CppPanel
                rootPath={workspaceRoot?.path ?? null}
                onBack={() => setActiveTab("explorer")}
              />
            ) : activeTab === "rust" ? (
              <RustPanel
                rootPath={workspaceRoot?.path ?? null}
                onBack={() => setActiveTab("explorer")}
              />
            ) : (
              <PlaceholderPanel activeTab={activeTab} onBack={() => setActiveTab("explorer")} />
            )}
          </ErrorBoundary>
          <button
            type="button"
            aria-label="Resize sidebar"
            onMouseDown={startResize}
            className={`absolute top-0 right-0 h-full w-1 cursor-col-resize border-0 p-0 transition-colors ${
              dragging ? "bg-accent-soft-strong" : "hover:bg-hover"
            }`}
          />
        </div>
      )}
    </>
  );
}
