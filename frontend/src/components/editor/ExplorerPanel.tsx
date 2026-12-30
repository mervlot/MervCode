import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  CreateFile,
  CreateFolder,
  Delete,
  FolderDialog,
  ReadDir,
  Rename,
  StartWatcher,
  StopWatcher,
} from "../../../wailsjs/go/main/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  listRecentProjects,
  loadLastRootPath,
  type RecentProject,
  saveLastRootPath,
} from "../../lib/persistence";
import iconRegistry from "../../vars/icon.json";
import type { RevealRequest } from "../../workbench/paths";

// ⚡ Optimization: Extract lookup tables outside the component scope
// to ensure an O(1) object lookup reference that doesn't trigger object allocations on render.
const folderNames = (iconRegistry as any).folderNames || {};
const folderNamesExpanded = (iconRegistry as any).folderNamesExpanded || {};
const fileNames = (iconRegistry as any).fileNames || {};
const fileExtensions = (iconRegistry as any).fileExtensions || {};
const iconDefinitions = (iconRegistry as any).iconDefinitions || {};
const defaultFolder = (iconRegistry as any).folder || "folder";
const defaultFolderExpanded =
  (iconRegistry as any).folderExpanded || "folder-open";
const defaultFile = (iconRegistry as any).file || "file";

interface FileItem {
  path: string;
  name: string;
  isDir: boolean;
  children?: FileItem[];
}

interface RootNode extends FileItem {
  children: FileItem[];
}

interface ExplorerProps {
  activeFile?: FileItem | null;
  // Made content optional so cloud-files don't break the type contract
  onFileOpen?: (file: FileItem & { content?: string }) => void;
  onRootChange?: (root: RootNode | null) => void;
  openDirs?: string[];
  onOpenDirsChange?: (openDirs: string[]) => void;
  openFolderRequest?: number;
  onOpenFolderRequestHandled?: () => void;
  revealRequest?: RevealRequest | null;
}

function dirname(path: string) {
  return path.replace(/[\\/][^\\/]+$/, "");
}

function sortItems(items: FileItem[]): FileItem[] {
  if (!items) return [];
  return [...items].sort((a, b) => {
    if (a.isDir && !b.isDir) return -1;
    if (!a.isDir && b.isDir) return 1;
    return a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
      numeric: true,
    });
  });
}

// ⚡ Optimized SafeIcon: Resolves assets statically via public/ with fallback state handling
function SafeIcon({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <img src='/icons/file.svg' className={className} alt='' />;
  }

  return (
    <img
      src={src}
      className={className}
      alt=''
      onError={() => setFailed(true)}
      loading='lazy'
      draggable={false}
    />
  );
}

// ⚡ Optimized FileIconComponent: Performs lightweight key evaluation from lookups
function FileIconComponent({
  item,
  isOpen,
}: {
  item: FileItem;
  isOpen: boolean;
}) {
  let iconName: string | undefined;
  const normalizedName = item.name.toLowerCase();

  if (item.isDir) {
    if (isOpen) {
      iconName =
        folderNamesExpanded[normalizedName] ||
        folderNamesExpanded[item.name] ||
        defaultFolderExpanded;
    } else {
      iconName =
        folderNames[normalizedName] || folderNames[item.name] || defaultFolder;
    }
  } else {
    iconName = fileNames[normalizedName] || fileNames[item.name];

    if (!iconName) {
      const ext = item.name.split(".").pop()?.toLowerCase();
      if (ext) {
        iconName = fileExtensions[ext];
      }
    }

    if (!iconName) {
      iconName = defaultFile;
    }
  }

  const iconDef = iconDefinitions[iconName || ""];
  let iconSrc = "/icons/file.svg";

  if (iconDef?.iconPath) {
    iconSrc = `/icons/${iconDef.iconPath.split("/").pop()}`;
  } else if (item.isDir) {
    iconSrc = isOpen ? "/icons/folder-open.svg" : "/icons/folder.svg";
  }

  return <SafeIcon src={iconSrc} className='h-4 w-4 shrink-0' />;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export default function ExplorerPanel({
  activeFile,
  onFileOpen,
  onRootChange,
  openDirs = [],
  onOpenDirsChange,
  openFolderRequest = 0,
  onOpenFolderRequestHandled,
  revealRequest = null,
}: ExplorerProps) {
  const [root, setRoot] = useState<RootNode | null>(null);
  const [rootError, setRootError] = useState<string | null>(null);
  const [failedRootPath, setFailedRootPath] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [loadingRoot, setLoadingRoot] = useState(false);
  const [cache, setCache] = useState<Record<string, FileItem[]>>({});
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [dragOverItem, setDragOverItem] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: FileItem;
  } | null>(null);
  const [nameDialog, setNameDialog] = useState<{
    mode: "new-file" | "new-folder" | "rename";
    targetPath: string;
    value: string;
    title: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileItem | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<RootNode | null>(null);
  const openDirsRef = useRef<string[]>(openDirs);
  const cacheRef = useRef<Record<string, FileItem[]>>({});
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRunningRef = useRef(false);
  const refreshQueuedPathRef = useRef<string | null>(null);
  const lastRevealNonceRef = useRef<number | null>(null);
  const loadingDirsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    rootRef.current = root;
  }, [root]);

  useEffect(() => {
    openDirsRef.current = openDirs;
  }, [openDirs]);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  function commitOpenDirs(next: string[]) {
    openDirsRef.current = next;
    onOpenDirsChange?.(next);
  }

  function setDirOpen(path: string, open: boolean) {
    const current = openDirsRef.current;
    const isOpen = current.includes(path);
    if (open === isOpen) return;
    commitOpenDirs(open ? [...current, path] : current.filter((p) => p !== path));
  }

  useEffect(() => {
    void refreshRecentProjects();
    const rootPath = loadLastRootPath();
    if (rootPath) {
      void loadRoot(rootPath);
    }
  }, []);

  // Restored folders must also load their children again; otherwise they
  // render as expanded but empty until the user collapses and reopens them.
  useEffect(() => {
    const currentRoot = root;
    if (!currentRoot) return;

    const openPaths = openDirs.filter(
      (path) => path !== currentRoot.path && path.startsWith(currentRoot.path),
    );
    if (openPaths.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const dirPath of openPaths) {
        if (cancelled) return;
        if (cacheRef.current[dirPath]) continue;
        if (loadingDirsRef.current.has(dirPath)) continue;
        loadingDirsRef.current.add(dirPath);
        try {
          const children = await ReadDir(dirPath);
          if (cancelled) return;
          const sorted = children ? sortItems(children) : [];
          cacheRef.current = { ...cacheRef.current, [dirPath]: sorted };
          setCache((prev) => ({ ...prev, [dirPath]: sorted }));
        } catch (error) {
          console.warn(`Could not restore directory ${dirPath}:`, error);
        } finally {
          loadingDirsRef.current.delete(dirPath);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [openDirs, root?.path]);

  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  useEffect(() => {
    if (!root) return;

    const unsubscribe = EventsOn("workspace-changed", (data) => {
      console.log("File system event caught:", data);
      scheduleRefreshForPath(data?.path);
    });

    return () => {
      if (unsubscribe) unsubscribe();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [root?.path]);

  useEffect(() => {
    lastRevealNonceRef.current = null;
  }, [root?.path]);

  useEffect(() => {
    if (!root || !revealRequest) return;
    if (lastRevealNonceRef.current === revealRequest.nonce) return;
    lastRevealNonceRef.current = revealRequest.nonce;

    let cancelled = false;
    const targetPath = revealRequest.path;

    async function reveal() {
      const currentRoot = rootRef.current;
      if (!currentRoot) return;

      const ancestors: string[] = [];
      let current = dirname(targetPath);
      while (current && current.length >= currentRoot.path.length) {
        ancestors.unshift(current);
        if (current === currentRoot.path) break;
        current = dirname(current);
      }

      for (const dirPath of ancestors) {
        if (cancelled) return;
        if (!cacheRef.current[dirPath]) {
          try {
            const children = await ReadDir(dirPath);
            if (cancelled) return;
            setCache((prev) => ({ ...prev, [dirPath]: children ? sortItems(children) : [] }));
            cacheRef.current = {
              ...cacheRef.current,
              [dirPath]: children ? sortItems(children) : [],
            };
          } catch {
            // directory may no longer exist — ignore and keep revealing what we can
          }
        }
      }

      if (cancelled) return;
      const next = [...openDirsRef.current];
      for (const dirPath of ancestors) {
        if (!next.includes(dirPath)) next.push(dirPath);
      }
      commitOpenDirs(next);

      requestAnimationFrame(() => {
        if (cancelled) return;
        const el = containerRef.current?.querySelector(
          `[data-path="${CSS.escape(targetPath)}"]`,
        );
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }

    void reveal();
    return () => {
      cancelled = true;
    };
  }, [root?.path, revealRequest?.nonce]);

  function scheduleRefreshForPath(path?: string) {
    const root = rootRef.current;
    if (!root) return;

    const targetPath = path ? dirname(path) : root.path;
    refreshQueuedPathRef.current = targetPath.startsWith(root.path)
      ? targetPath
      : root.path;

    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      void flushRefreshQueue();
    }, 250);
  }

  async function flushRefreshQueue() {
    if (refreshRunningRef.current) return;

    const path = refreshQueuedPathRef.current;
    refreshQueuedPathRef.current = null;
    if (!path) return;

    refreshRunningRef.current = true;
    try {
      await refreshPath(path);
    } finally {
      refreshRunningRef.current = false;
      if (refreshQueuedPathRef.current) {
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = setTimeout(() => {
          void flushRefreshQueue();
        }, 100);
      }
    }
  }

  async function refreshPath(path: string) {
    const root = rootRef.current;
    if (!root) return;

    if (path === root.path || !cacheRef.current[path]) {
      await refreshExplorer();
      return;
    }

    await refreshDir(path);
  }

  async function refreshDir(path: string) {
    try {
      const items = await ReadDir(path);
      if (!items) return;
      const sortedItems = sortItems(items);

      setCache((prev) => ({
        ...prev,
        [path]: sortedItems,
      }));

      await Promise.all(
        sortedItems
          .filter((item) => item.isDir && openDirsRef.current.includes(item.path))
          .map((item) => refreshDir(item.path)),
      );
    } catch (error) {
      console.error(`Failed to refresh directory ${path}:`, error);
    }
  }

  async function refreshExplorer() {
    const root = rootRef.current;
    if (!root) return;
    setRefreshError(null);

    try {
      const items = await ReadDir(root.path);
      if (!items) return;
      const sortedItems = sortItems(items);

      setRoot((prev) =>
        prev
          ? {
              ...prev,
              children: sortedItems,
            }
          : null,
      );

      setCache((prev) => ({
        ...prev,
        [root.path]: sortedItems,
      }));

      await Promise.all(
        sortedItems
          .filter((item) => item.isDir && openDirsRef.current.includes(item.path))
          .map((item) => refreshDir(item.path)),
      );
    } catch (error) {
      console.error("Failed to refresh explorer:", error);
      setRefreshError(errorMessage(error));
    }
  }

  async function refreshRecentProjects() {
    try {
      const projects = await listRecentProjects();
      setRecentProjects(projects);
    } catch (error) {
      console.warn("Failed to load recent projects", error);
    }
  }

  async function loadRoot(path: string) {
    setLoadingRoot(true);
    setRootError(null);
    setFailedRootPath(null);
    try {
      const items = await ReadDir(path);
      if (!items) {
        throw new Error(`No readable entries returned for ${path}`);
      }
      const sortedItems = sortItems(items);
      const nextRoot: RootNode = {
        path,
        name: path.split(/[\\/]/).pop() || path,
        isDir: true,
        children: sortedItems,
      };
      setRoot(nextRoot);
      setCache((prev) => ({ ...prev, [path]: sortedItems }));
      setRefreshError(null);
      saveLastRootPath(path);
      onRootChange?.(nextRoot);

      await StartWatcher(path);
      await refreshRecentProjects();
    } catch (error) {
      console.error("Failed to load workspace root", error);
      setRootError(errorMessage(error));
      setFailedRootPath(path);
    } finally {
      setLoadingRoot(false);
    }
  }

  async function closeFolder() {
    setRoot(null);
    setRootError(null);
    setFailedRootPath(null);
    setRefreshError(null);
    setCache({});
    openDirsRef.current = [];
    loadingDirsRef.current.clear();
    saveLastRootPath(null);
    onRootChange?.(null);
    try {
      await StopWatcher();
    } catch (error) {
      console.warn("Failed to stop workspace watcher", error);
    }
  }

  async function handleOpenFolder() {
    const folder = await FolderDialog();
    if (!folder) return;
    await loadRoot(folder);
  }

  async function runFileAction(action: () => Promise<unknown>) {
    setRefreshError(null);
    try {
      await action();
      await refreshExplorer();
    } catch (error) {
      console.error("Explorer file action failed:", error);
      setRefreshError(errorMessage(error));
    }
  }

  // Lets the app menu / command palette request the folder picker even when
  // the Explorer panel is not mounted yet (sidebar collapsed or another panel
  // active). Home reliably switches to Explorer first, then passes this token.
  useEffect(() => {
    if (!openFolderRequest) return;
    onOpenFolderRequestHandled?.();
    void handleOpenFolder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFolderRequest]);

  async function toggleDir(item: FileItem) {
    if (!item.isDir) return;
    const isOpen = openDirsRef.current.includes(item.path);
    if (!isOpen) {
      try {
        const children = await ReadDir(item.path);
        setCache((prev) => ({ ...prev, [item.path]: children ? sortItems(children) : [] }));
      } catch (err) {
        console.warn(
          `Could not read directory (possibly cloud placeholder): ${item.path}`,
          err,
        );
      }
    }
    setDirOpen(item.path, !isOpen);
  }

  async function handleOpenFile(item: FileItem) {
    if (item.isDir) return;

    onFileOpen?.(item);
  }

  async function handleMoveItem(sourcePath: string, targetItem: FileItem) {
    if (!sourcePath || sourcePath === targetItem.path) return;

    const destinationDir = targetItem.isDir
      ? targetItem.path
      : dirname(targetItem.path);

    if (
      destinationDir.startsWith(sourcePath + "/") ||
      destinationDir === sourcePath
    ) {
      return;
    }

    const fileName = sourcePath.split(/[\\/]/).pop();
    const destinationPath = `${destinationDir}/${fileName}`;

    try {
      await Rename(sourcePath, destinationPath);

      const sourceParent = dirname(sourcePath);
      setCache((prev) => {
        const updated = { ...prev };
        delete updated[sourceParent];
        delete updated[destinationDir];
        return updated;
      });

      if (targetItem.isDir) {
        setDirOpen(targetItem.path, true);
      }

      await refreshExplorer();
    } catch (error) {
      console.error("Failed to commit absolute drag move cycle:", error);
      setRefreshError(errorMessage(error));
    }
  }

  function Node({ item, depth = 0 }: { item: FileItem; depth?: number }) {
    const isOpen = openDirs.includes(item.path);
    const children = cache[item.path] || item.children || [];
    const isActive = activeFile?.path === item.path;
    const isRootNode = root?.path === item.path;

    return (
      <div
        draggable={!isRootNode}
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData("text/plain", item.path);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!isRootNode && dragOverItem !== item.path) {
            setDragOverItem(item.path);
          }
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (dragOverItem === item.path) {
            setDragOverItem(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOverItem(null);
          const sourcePath = e.dataTransfer.getData("text/plain");
          void handleMoveItem(sourcePath, item);
        }}
      >
        <div
          role='button'
          tabIndex={0}
          data-path={item.path}
          onClick={() => (item.isDir ? toggleDir(item) : handleOpenFile(item))}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              item,
            });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              item.isDir ? toggleDir(item) : handleOpenFile(item);
            }
          }}
          style={{ paddingLeft: depth * 12 + 6 }}
          className={`group flex h-[22px] cursor-pointer select-none items-center gap-1.5 rounded-[3px] pr-2 text-[12.5px] outline-none transition-colors duration-75 focus-visible:bg-hover ${
            dragOverItem === item.path
              ? "bg-accent-soft ring-1 ring-inset ring-(--accent-border)"
              : ""
          } ${
            isActive
              ? "bg-active text-primary"
              : "text-secondary hover:bg-hover hover:text-primary"
          }`}
        >
          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-tertiary">
            {item.isDir && (
              <i
                className={`bi bi-chevron-right text-[10px] transition-transform duration-100 ${
                  isOpen ? "rotate-90" : ""
                }`}
              />
            )}
          </span>
          <FileIconComponent item={item} isOpen={isOpen} />
          <span className="truncate">{item.name}</span>
        </div>
        {item.isDir && isOpen && (
          <div className="mt-px">
            {children.map((child: FileItem) => (
              <Node key={child.path} item={child} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    );
  }

  async function submitNameDialog() {
    if (!nameDialog || !root) return;
    const name = nameDialog.value.trim();
    if (!name) return;
    const { mode, targetPath } = nameDialog;
    setNameDialog(null);
    if (mode === "new-file") {
      await runFileAction(() => CreateFile(`${targetPath}/${name}`));
    } else if (mode === "new-folder") {
      await runFileAction(() => CreateFolder(`${targetPath}/${name}`));
    } else if (mode === "rename") {
      await runFileAction(() => Rename(targetPath, `${dirname(targetPath)}/${name}`));
    }
  }

  return (
    <div
      ref={containerRef}
      className='h-full flex flex-col overflow-hidden relative bg-panel'
    >
      <div className='flex h-9 shrink-0 select-none items-center justify-between border-b border-subtle bg-panel pl-3 pr-1.5'>
        <span className='text-[11px] font-semibold uppercase tracking-[0.06em] text-tertiary'>
          Explorer
        </span>

        <div className='flex items-center gap-0.5'>
          {root && (
            <Button
              type='button'
              variant="ghost"
              size="icon-xs"
              className='text-tertiary hover:text-primary'
              onClick={() => void closeFolder()}
              title='Close Folder'
            >
              <i className='bi bi-folder-x' />
            </Button>
          )}
          <Button
            type='button'
            variant="ghost"
            size="icon-xs"
            className='text-tertiary hover:text-primary'
            onClick={() => void refreshExplorer()}
            title='Refresh Explorer'
          >
            <i className='bi bi-arrow-clockwise' />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type='button'
                variant="ghost"
                size="icon-xs"
                className='text-tertiary hover:text-primary'
                title='More Actions'
              >
                <i className='bi bi-three-dots' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4} className="min-w-48">
              {root && (
                <>
                  <DropdownMenuItem
                    onSelect={() =>
                      setNameDialog({
                        mode: "new-file",
                        targetPath: root.path,
                        value: "",
                        title: "New File",
                      })
                    }
                  >
                    <i className='bi bi-file-earmark-plus' /> New File
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setNameDialog({
                        mode: "new-folder",
                        targetPath: root.path,
                        value: "",
                        title: "New Folder",
                      })
                    }
                  >
                    <i className='bi bi-folder-plus' /> New Folder
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => commitOpenDirs([])}>
                    <i className='bi bi-arrows-collapse' /> Collapse All
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void closeFolder()}>
                    <i className='bi bi-folder-x' /> Close Folder
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onSelect={() => void handleOpenFolder()}>
                <i className='bi bi-folder2-open' /> Open Folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <i className='bi bi-clock-history' /> Recent
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-52 max-w-72">
                  {recentProjects.length === 0 ? (
                    <DropdownMenuItem disabled>No recent folders</DropdownMenuItem>
                  ) : (
                    recentProjects.slice(0, 12).map((project) => (
                      <DropdownMenuItem
                        key={project.rootPath}
                        title={project.rootPath}
                        onSelect={() => void loadRoot(project.rootPath)}
                      >
                        <i className='bi bi-clock-history' />
                        <span className='truncate'>{project.name}</span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className='flex-1 overflow-auto px-1.5 py-1.5'>
        {root && (refreshError || rootError) && (
          <div className='mx-1 mb-1 flex items-start gap-2 rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-[11.5px] break-words text-danger'>
            <i className='bi bi-exclamation-triangle mt-0.5 shrink-0' />
            <span className='min-w-0 flex-1'>{rootError || refreshError}</span>
            <Button
              type='button' variant="destructive-outline" size="xs"
              className='h-auto shrink-0 px-1.5 py-0.5 text-[10.5px]'
              onClick={() => {
                if (rootError && failedRootPath) {
                  void loadRoot(failedRootPath);
                } else {
                  void refreshExplorer();
                }
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {!root && rootError ? (
          <div className='flex h-full flex-col items-center justify-center gap-3 px-6 text-center'>
            <i className='bi bi-exclamation-triangle text-3xl text-warning' />
            <div>
              <p className='text-[13px] text-secondary'>Couldn&apos;t open workspace</p>
              {failedRootPath && (
                <p className='mt-1 break-all font-mono text-[10.5px] text-tertiary'>
                  {failedRootPath}
                </p>
              )}
            </div>
            <div className='max-w-full rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-left text-[11.5px] break-words text-danger'>
              {rootError}
            </div>
            <div className='flex items-center gap-2'>
              {failedRootPath && (
                <Button
                  type='button' variant="outline" size="sm"
                  className='px-3 text-[12px]'
                  onClick={() => void loadRoot(failedRootPath)}
                >
                  Retry
                </Button>
              )}
              <Button
                type='button' variant="outline" size="sm"
                className='px-3 text-[12px]'
                onClick={handleOpenFolder}
              >
                Open Folder
              </Button>
            </div>
            {recentProjects.length > 0 && (
              <div className='mt-3 w-full max-w-56 text-left'>
                <p className='mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary'>
                  Recent
                </p>
                <div className='space-y-0.5'>
                  {recentProjects.slice(0, 5).map((project) => (
                    <Button
                      type='button' variant="ghost" size="sm"
                      key={project.rootPath}
                      className='h-auto w-full justify-start gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary'
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className='bi bi-folder2' />
                      <span className='truncate'>{project.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : !root && loadingRoot ? (
          <div className='flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[11.5px] text-tertiary'>
            <i className='bi bi-arrow-repeat animate-spin text-[16px]' />
            Opening workspace…
          </div>
        ) : !root ? (
          <div className='flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-faint'>
            <i className='bi bi-folder2-open text-3xl' />
            <div>
              <p className='text-[13px] text-secondary'>No workspace opened</p>
              <p className='mt-1 text-[11px] text-tertiary'>
                Open a folder to start working.
              </p>
            </div>
            <Button
              type='button' variant="outline" size="sm"
              className='px-3 text-[12px]'
              onClick={handleOpenFolder}
            >
              Open Folder
            </Button>
            {recentProjects.length > 0 && (
              <div className='mt-3 w-full max-w-56 text-left'>
                <p className='mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary'>
                  Recent
                </p>
                <div className='space-y-0.5'>
                  {recentProjects.slice(0, 5).map((project) => (
                    <Button
                      type='button' variant="ghost" size="sm"
                      key={project.rootPath}
                      className='h-auto w-full justify-start gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary'
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className='bi bi-folder2' />
                      <span className='truncate'>{project.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
        {root && <Node item={root} />}
      </div>

      {contextMenu && (
        <div
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
          }}
          className='fixed z-50 flex min-w-44 flex-col rounded border border-subtle-strong bg-surface p-1 shadow-app'
        >
          <Button
            type='button' variant="ghost" size="sm"
            className='h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary'
            onClick={() => {
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              setContextMenu(null);
              setNameDialog({ mode: "new-file", targetPath: targetDir, value: "", title: "New File" });
            }}
          >
            <i className='bi bi-file-earmark-plus' /> New File
          </Button>

          <Button
            type='button' variant="ghost" size="sm"
            className='h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary'
            onClick={() => {
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              if (contextMenu.item.isDir) {
                setDirOpen(contextMenu.item.path, true);
              }
              setContextMenu(null);
              setNameDialog({ mode: "new-folder", targetPath: targetDir, value: "", title: "New Folder" });
            }}
          >
            <i className='bi bi-folder-plus' /> New Folder
          </Button>

          <div className='my-1 border-t border-subtle' />

          <Button
            type='button' variant="ghost" size="sm"
            className='h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary'
            onClick={() => {
              const item = contextMenu.item;
              setContextMenu(null);
              setNameDialog({ mode: "rename", targetPath: item.path, value: item.name, title: "Rename" });
            }}
          >
            <i className='bi bi-pencil' /> Rename
          </Button>

          <Button
            type='button' variant="ghost" size="sm"
            className='h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] text-danger hover:bg-danger-soft hover:text-danger'
            onClick={() => {
              const item = contextMenu.item;
              setContextMenu(null);
              setDeleteTarget(item);
            }}
          >
            <i className='bi bi-trash' /> Delete
          </Button>
        </div>
      )}

      <Dialog open={nameDialog !== null} onOpenChange={(open) => !open && setNameDialog(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{nameDialog?.title ?? ""}</DialogTitle>
            <DialogDescription>Enter a name.</DialogDescription>
          </DialogHeader>
          <Input
            value={nameDialog?.value ?? ""}
            onChange={(e) => setNameDialog((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitNameDialog();
              }
            }}
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNameDialog(null)}>Cancel</Button>
            <Button type="button" variant="default" onClick={() => void submitNameDialog()}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.name ?? ""}"?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteTarget(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                const target = deleteTarget;
                setDeleteTarget(null);
                if (target) void runFileAction(() => Delete(target.path));
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
