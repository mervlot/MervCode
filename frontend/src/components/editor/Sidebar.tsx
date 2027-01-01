import { memo } from "react";
import type { FileTab, WorkspaceRoot } from "../../types";
import type { RevealRequest } from "../../workbench/paths";
import AndroidPanel from "./AndroidPanel";
import CppPanel from "./CppPanel";
import ErrorBoundary from "./ErrorBoundary";
import ExplorerPanel from "./ExplorerPanel";
import GoPanel from "./GoPanel";
import JvmPanel from "./JvmPanel";
import PlaceholderPanel from "./PlaceHolderPanel";
import ProjectsPanel, { type ProjectsSidebarApi } from "./ProjectsPanel";
import RustPanel from "./RustPanel";
import SearchPanel from "./SearchPanel";
import SourceControlPanel from "./SourceControlPanel";

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  activeFile: FileTab | undefined;
  workspaceRoot: WorkspaceRoot | null;
  setWorkspaceRoot: (root: WorkspaceRoot | null) => void;
  openDirs: string[];
  onOpenDirsChange: (openDirs: string[]) => void;
  openFile: (file: FileTab, revealLine?: number) => void;
  openPathByString: (path: string, line?: number) => void;
  revealRequest: RevealRequest | null;
  openFolderRequest: number;
  onOpenFolderRequestHandled: () => void;
  /** Forwarded to the explorer: open a specific folder (project picker). */
  openRootRequest?: { path: string; nonce: number } | null;
  /** Forwarded to the explorer: "Exit project" closes the folder. */
  closeProjectRequest?: number;
  onCloseProjectHandled?: () => void;
  /** Forwarded to the explorer: is the workspace root being read right now? */
  onRootLoadingChange?: (loading: boolean) => void;
  /** Everything the Projects tab can do to the open project. */
  projects: ProjectsSidebarApi;
}

function Sidebar({
  activeTab,
  setActiveTab,
  activeFile,
  workspaceRoot,
  setWorkspaceRoot,
  openDirs,
  onOpenDirsChange,
  openFile,
  openPathByString,
  revealRequest,
  openFolderRequest,
  onOpenFolderRequestHandled,
  openRootRequest,
  closeProjectRequest,
  onCloseProjectHandled,
  onRootLoadingChange,
  projects,
}: SidebarProps) {
  return (
    <div className="merv-sidebar-panel flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-panel">
      <ErrorBoundary label={`${activeTab} panel`} resetKey={activeTab}>
        {activeTab === "explorer" ? (
          <ExplorerPanel
            activeFile={activeFile ?? null}
            onFileOpen={openFile}
            onRootChange={setWorkspaceRoot}
            openDirs={openDirs}
            onOpenDirsChange={onOpenDirsChange}
            openFolderRequest={openFolderRequest}
            onOpenFolderRequestHandled={onOpenFolderRequestHandled}
            openRootRequest={openRootRequest}
            closeProjectRequest={closeProjectRequest}
            onCloseProjectHandled={onCloseProjectHandled}
            onRootLoadingChange={onRootLoadingChange}
            revealRequest={revealRequest}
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
          <GoPanel rootPath={workspaceRoot?.path ?? null} onBack={() => setActiveTab("explorer")} />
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
        ) : activeTab === "projects" ? (
          <ProjectsPanel api={projects} />
        ) : (
          <PlaceholderPanel activeTab={activeTab} onBack={() => setActiveTab("explorer")} />
        )}
      </ErrorBoundary>
    </div>
  );
}

export default memo(Sidebar);
