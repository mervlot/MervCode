import { useEffect, useRef, useState } from "react";
import {
  listRecentProjects,
  loadLastRootPath,
  saveLastRootPath,
  type RecentProject,
} from "../../lib/persistence";
import iconRegistry from "../../vars/icon.json";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  FolderDialog,
  ReadDir,
  CreateFile,
  CreateFolder,
  Rename,
  Delete,
  StartWatcher,
  StopWatcher,
} from "../../../wailsjs/go/main/App";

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
  restoredOpenDirs?: string[];
  onOpenDirsChange?: (openDirs: string[]) => void;
  openFolderRequest?: number;
  onOpenFolderRequestHandled?: () => void;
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

function sameOpenDirState(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
) {
  const aKeys = Object.keys(a).filter((key) => a[key]);
  const bKeys = Object.keys(b).filter((key) => b[key]);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => b[key]);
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
  restoredOpenDirs = [],
  onOpenDirsChange,
  openFolderRequest = 0,
  onOpenFolderRequestHandled,
}: ExplorerProps) {
  const [root, setRoot] = useState<RootNode | null>(null);
  const [rootError, setRootError] = useState<string | null>(null);
  const [failedRootPath, setFailedRootPath] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [loadingRoot, setLoadingRoot] = useState(false);
  const [openDirs, setOpenDirs] = useState<Record<string, boolean>>({});
  const [cache, setCache] = useState<Record<string, FileItem[]>>({});
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragOverItem, setDragOverItem] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: FileItem;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<RootNode | null>(null);
  const openDirsRef = useRef<Record<string, boolean>>({});
  const cacheRef = useRef<Record<string, FileItem[]>>({});
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRunningRef = useRef(false);
  const refreshQueuedPathRef = useRef<string | null>(null);

  useEffect(() => {
    rootRef.current = root;
  }, [root]);

  useEffect(() => {
    openDirsRef.current = openDirs;
  }, [openDirs]);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  useEffect(() => {
    void refreshRecentProjects();
    const rootPath = loadLastRootPath();
    if (rootPath) {
      void loadRoot(rootPath);
    }
  }, []);

  useEffect(() => {
    if (!root) {
      // Keep the same object when already empty: `restoredOpenDirs` can be a
      // fresh array each render, and unconditionally setting {} here caused a
      // "Maximum update depth exceeded" loop with no workspace open.
      setOpenDirs((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }
    const next: Record<string, boolean> = {};
    restoredOpenDirs.forEach((path) => {
      next[path] = true;
    });
    setOpenDirs((current) => (sameOpenDirState(current, next) ? current : next));
  }, [root?.path, restoredOpenDirs]);

  useEffect(() => {
    onOpenDirsChange?.(
      Object.entries(openDirs)
        .filter(([, isOpen]) => isOpen)
        .map(([path]) => path),
    );
  }, [openDirs, onOpenDirsChange]);

  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  // Close the "..." options menu on outside click. Uses mousedown (like the
  // Settings dropdown) rather than click, since a plain click listener would
  // fire on the same click that opens the menu (the toggle button's onClick
  // runs first, then the event bubbles to this listener) and close it again
  // immediately - mousedown on the toggle button fires before menuOpen ever
  // becomes true, so it can't self-close.
  useEffect(() => {
    if (!menuOpen) return;
    function handlePointerDown(e: MouseEvent) {
      if (!optionsMenuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [menuOpen]);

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

  // "Reveal in Explorer" — Home.tsx dispatches this event from the tab context
  // menu; expand every ancestor directory of the target path and scroll to it.
  useEffect(() => {
    if (!root) return;

    async function handleReveal(event: Event) {
      const detail = (event as CustomEvent<{ path: string }>).detail;
      if (!detail?.path || !root) return;

      const ancestors: string[] = [];
      let current = dirname(detail.path);
      while (current && current.length >= root.path.length) {
        ancestors.unshift(current);
        if (current === root.path) break;
        current = dirname(current);
      }

      for (const dirPath of ancestors) {
        if (!cache[dirPath]) {
          try {
            const children = await ReadDir(dirPath);
            setCache((prev) => ({ ...prev, [dirPath]: children ? sortItems(children) : [] }));
          } catch {
            // directory may no longer exist — ignore and keep revealing what we can
          }
        }
      }

      setOpenDirs((prev) => {
        const next = { ...prev };
        ancestors.forEach((dirPath) => {
          next[dirPath] = true;
        });
        return next;
      });

      requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector(
          `[data-path="${CSS.escape(detail.path)}"]`,
        );
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }

    window.addEventListener(
      "mervcode:reveal-in-explorer",
      handleReveal as EventListener,
    );
    return () =>
      window.removeEventListener(
        "mervcode:reveal-in-explorer",
        handleReveal as EventListener,
      );
  }, [root, cache]);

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
          .filter((item) => item.isDir && openDirsRef.current[item.path])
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
          .filter((item) => item.isDir && openDirsRef.current[item.path])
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
    setOpenDirs({});
    setMenuOpen(false);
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
    setMenuOpen(false);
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
    const isOpen = openDirs[item.path];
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
    setOpenDirs((prev) => ({ ...prev, [item.path]: !isOpen }));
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
        setOpenDirs((prev) => ({ ...prev, [targetItem.path]: true }));
      }

      await refreshExplorer();
    } catch (error) {
      console.error("Failed to commit absolute drag move cycle:", error);
      setRefreshError(errorMessage(error));
    }
  }

  function Node({ item, depth = 0 }: { item: FileItem; depth?: number }) {
    const isOpen = !!openDirs[item.path];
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
            <button
              type='button'
              className='flex h-6 w-6 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary'
              onClick={() => void closeFolder()}
              title='Close Folder'
            >
              <i className='bi bi-folder-x' />
            </button>
          )}
          <button
            type='button'
            className='flex h-6 w-6 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary'
            onClick={() => void refreshExplorer()}
            title='Refresh Explorer'
          >
            <i className='bi bi-arrow-clockwise' />
          </button>

          <div ref={optionsMenuRef} className='relative'>
            <button
              type='button'
              className='flex h-6 w-6 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary'
              onClick={() => setMenuOpen((value) => !value)}
              title='More Actions'
            >
              <i className='bi bi-three-dots' />
            </button>

            {menuOpen && (
              <div className='absolute right-0 top-full z-50 mt-1 min-w-48 rounded border border-subtle-strong bg-surface p-1 shadow-app'>
                {root && (
                  <>
                    <button
                      type='button'
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={async () => {
                        const name = prompt("File name");
                        setMenuOpen(false);
                        if (!name) return;
                        await runFileAction(() => CreateFile(`${root.path}/${name}`));
                      }}
                    >
                      <i className='bi bi-file-earmark-plus' /> New File
                    </button>
                    <button
                      type='button'
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={async () => {
                        const name = prompt("Folder name");
                        setMenuOpen(false);
                        if (!name) return;
                        await runFileAction(() => CreateFolder(`${root.path}/${name}`));
                      }}
                    >
                      <i className='bi bi-folder-plus' /> New Folder
                    </button>
                    <button
                      type='button'
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={() => {
                        setOpenDirs({});
                        setMenuOpen(false);
                      }}
                    >
                      <i className='bi bi-arrows-collapse' /> Collapse All
                    </button>
                    <button
                      type='button'
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={() => void closeFolder()}
                    >
                      <i className='bi bi-folder-x' /> Close Folder
                    </button>
                    <div className='my-1 border-t border-subtle' />
                  </>
                )}
                <button
                  type='button'
                  className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                  onClick={handleOpenFolder}
                >
                  <i className='bi bi-folder2-open' /> Open Folder
                </button>
                {recentProjects.length > 0 && (
                  <>
                    <div className='my-1 border-t border-subtle' />
                    {recentProjects.slice(0, 5).map((project) => (
                      <button
                        type='button'
                        key={project.rootPath}
                        className='flex w-full min-w-0 items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                        onClick={() => {
                          setMenuOpen(false);
                          void loadRoot(project.rootPath);
                        }}
                        title={project.rootPath}
                      >
                        <i className='bi bi-clock-history' />
                        <span className='truncate'>{project.name}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className='flex-1 overflow-auto px-1.5 py-1.5'>
        {root && (refreshError || rootError) && (
          <div className='mx-1 mb-1 flex items-start gap-2 rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-[11.5px] break-words text-danger'>
            <i className='bi bi-exclamation-triangle mt-0.5 shrink-0' />
            <span className='min-w-0 flex-1'>{rootError || refreshError}</span>
            <button
              type='button'
              className='shrink-0 rounded border border-danger/30 px-1.5 py-0.5 text-[10.5px] transition-colors hover:bg-danger/10'
              onClick={() => {
                if (rootError && failedRootPath) {
                  void loadRoot(failedRootPath);
                } else {
                  void refreshExplorer();
                }
              }}
            >
              Retry
            </button>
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
                <button
                  type='button'
                  className='inline-flex h-7 items-center gap-1.5 rounded border border-subtle-strong bg-surface-2 px-3 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                  onClick={() => void loadRoot(failedRootPath)}
                >
                  Retry
                </button>
              )}
              <button
                type='button'
                className='inline-flex h-7 items-center gap-1.5 rounded border border-subtle-strong bg-surface-2 px-3 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                onClick={handleOpenFolder}
              >
                Open Folder
              </button>
            </div>
            {recentProjects.length > 0 && (
              <div className='mt-3 w-full max-w-56 text-left'>
                <p className='mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary'>
                  Recent
                </p>
                <div className='space-y-0.5'>
                  {recentProjects.slice(0, 5).map((project) => (
                    <button
                      type='button'
                      key={project.rootPath}
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className='bi bi-folder2' />
                      <span className='truncate'>{project.name}</span>
                    </button>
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
            <button
              type='button'
              className='inline-flex h-7 items-center gap-1.5 rounded border border-subtle-strong bg-surface-2 px-3 text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
              onClick={handleOpenFolder}
            >
              Open Folder
            </button>
            {recentProjects.length > 0 && (
              <div className='mt-3 w-full max-w-56 text-left'>
                <p className='mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary'>
                  Recent
                </p>
                <div className='space-y-0.5'>
                  {recentProjects.slice(0, 5).map((project) => (
                    <button
                      type='button'
                      key={project.rootPath}
                      className='flex w-full items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className='bi bi-folder2' />
                      <span className='truncate'>{project.name}</span>
                    </button>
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
          <button
            type='button'
            className='flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
            onClick={async () => {
              const name = prompt("File name");
              if (!name) return;
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              await runFileAction(() => CreateFile(`${targetDir}/${name}`));
            }}
          >
            <i className='bi bi-file-earmark-plus' /> New File
          </button>

          <button
            type='button'
            className='flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
            onClick={async () => {
              const name = prompt("Folder name");
              if (!name) return;
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              if (contextMenu.item.isDir) {
                setOpenDirs((prev) => ({
                  ...prev,
                  [contextMenu.item.path]: true,
                }));
              }
              await runFileAction(() => CreateFolder(`${targetDir}/${name}`));
            }}
          >
            <i className='bi bi-folder-plus' /> New Folder
          </button>

          <div className='my-1 border-t border-subtle' />

          <button
            type='button'
            className='flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary'
            onClick={async () => {
              const name = prompt("Rename", contextMenu.item.name);
              if (!name) return;
              await runFileAction(() =>
                Rename(
                  contextMenu.item.path,
                  `${dirname(contextMenu.item.path)}/${name}`,
                ),
              );
            }}
          >
            <i className='bi bi-pencil' /> Rename
          </button>

          <button
            type='button'
            className='flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-danger transition-colors hover:bg-danger-soft'
            onClick={async () => {
              if (!confirm(`Delete "${contextMenu.item.name}"?`)) return;
              await runFileAction(() => Delete(contextMenu.item.path));
            }}
          >
            <i className='bi bi-trash' /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
