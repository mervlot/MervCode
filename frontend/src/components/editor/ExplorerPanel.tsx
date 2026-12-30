import {
  memo,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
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
import { defaultFileIconUrl, resolveExplorerIconUrl } from "../../editor/explorerIcons";
import {
  listRecentProjects,
  loadLastRootPath,
  type RecentProject,
  saveLastRootPath,
} from "../../lib/persistence";
import type { RevealRequest } from "../../workbench/paths";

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

function dirname(path: string): string {
  const trimmed = path.replace(/[\\/][^\\/]+$/, "");
  if (trimmed) {
    // "C:\file.txt" -> "C:\" (keep the drive separator)
    if (/^[A-Za-z]:$/.test(trimmed)) {
      return `${trimmed}${path.charAt(trimmed.length) || "\\"}`;
    }
    return trimmed;
  }
  const rootMatch = /^([A-Za-z]:[\\/]|[\\/]+)$/.exec(path);
  return rootMatch?.[1] ?? "";
}

function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  if (/[\\/]$/.test(dir)) return dir + name;
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return `${dir}${sep}${name}`;
}

function isPathInside(child: string, parent: string): boolean {
  if (!child || !parent) return false;
  const c = child.replace(/[\\/]+$/, "");
  const p = parent.replace(/[\\/]+$/, "");
  if (!c || !p) return false;
  if (c === p) return true;
  if (c.length <= p.length) return false;
  if (c.slice(0, p.length) !== p) return false;
  const next = c.charAt(p.length);
  return next === "/" || next === "\\";
}

function isValidEntryName(name: string): boolean {
  if (!name) return false;
  if (name === "." || name === "..") return false;
  if (/[\\/]/.test(name)) return false;
  for (const ch of name) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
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

// ⚡ Optimized SafeIcon: bundled icon URLs with a graceful fallback
function SafeIcon({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  const resolved = failed || !src ? defaultFileIconUrl : src;

  if (!resolved) {
    return <i className={`bi bi-file-earmark text-tertiary ${className}`} />;
  }

  return (
    <img
      src={resolved}
      className={className}
      alt=""
      onError={() => setFailed(true)}
      loading="lazy"
      draggable={false}
    />
  );
}

// ⚡ Optimized FileIconComponent: resolves the theme's bundled SVG for the row
function FileIconComponent({ item, isOpen }: { item: FileItem; isOpen: boolean }) {
  const iconSrc = resolveExplorerIconUrl({
    name: item.name,
    isDir: item.isDir,
    isOpen,
  });
  return <SafeIcon src={iconSrc} className="h-4 w-4 shrink-0" />;
}

interface ExplorerNodeProps {
  item: FileItem;
  depth: number;
  rootPath: string;
  openDirs: string[];
  cache: Record<string, FileItem[]>;
  activePath: string | null;
  dragOverItem: string | null;
  onActivate: (item: FileItem) => void;
  onToggleDir: (item: FileItem) => void;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDragOver: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDragLeave: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDrop: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, item: FileItem) => void;
}

// Defined at module scope on purpose: a component declared inside the parent
// gets a new function identity on every render, so React unmounted and
// remounted the entire tree (reloading every icon) whenever the panel
// re-rendered - that is what made the explorer visibly flicker on every save,
// tab switch and keystroke.
function ExplorerNodeBase({
  item,
  depth,
  rootPath,
  openDirs,
  cache,
  activePath,
  dragOverItem,
  onActivate,
  onToggleDir,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onContextMenu,
}: ExplorerNodeProps) {
  const isOpen = openDirs.includes(item.path);
  const children = cache[item.path] || item.children || [];
  const isActive = activePath === item.path;
  const isRootNode = rootPath === item.path;

  return (
    <div
      draggable={!isRootNode}
      onDragStart={(e) => onDragStart(e, item)}
      onDragOver={(e) => onDragOver(e, item)}
      onDragLeave={(e) => onDragLeave(e, item)}
      onDrop={(e) => onDrop(e, item)}
    >
      <div
        role="button"
        tabIndex={0}
        data-path={item.path}
        onClick={() => (item.isDir ? onToggleDir(item) : onActivate(item))}
        onContextMenu={(e) => onContextMenu(e, item)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            item.isDir ? onToggleDir(item) : onActivate(item);
          }
        }}
        style={{ paddingLeft: depth * 12 + 6 }}
        className={`group flex h-[22px] cursor-pointer select-none items-center gap-1.5 rounded-[3px] pr-2 text-[12.5px] outline-none transition-colors duration-75 focus-visible:bg-hover ${
          dragOverItem === item.path
            ? "bg-accent-soft ring-1 ring-inset ring-(--accent-border)"
            : ""
        } ${
          isActive ? "bg-active text-primary" : "text-secondary hover:bg-hover hover:text-primary"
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
            <ExplorerNode
              key={child.path}
              item={child}
              depth={depth + 1}
              rootPath={rootPath}
              openDirs={openDirs}
              cache={cache}
              activePath={activePath}
              dragOverItem={dragOverItem}
              onActivate={onActivate}
              onToggleDir={onToggleDir}
              onDragStart={onDragStart}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onContextMenu={onContextMenu}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const ExplorerNode = memo(ExplorerNodeBase);

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function ExplorerPanel({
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
  const [nameError, setNameError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<RootNode | null>(null);
  const openDirsRef = useRef<string[]>(openDirs);
  const cacheRef = useRef<Record<string, FileItem[]>>({});
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRunningRef = useRef(false);
  const refreshQueueRef = useRef<Set<string>>(new Set());
  const lastRevealNonceRef = useRef<number | null>(null);
  const loadingDirsRef = useRef<Set<string>>(new Set());
  const loadTokenRef = useRef(0);

  useEffect(() => {
    rootRef.current = root;
  }, [root]);

  useEffect(() => {
    openDirsRef.current = openDirs;
  }, [openDirs]);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  const commitOpenDirs = useCallback(
    (next: string[]) => {
      openDirsRef.current = next;
      onOpenDirsChange?.(next);
    },
    [onOpenDirsChange],
  );

  const setDirOpen = useCallback(
    (path: string, open: boolean) => {
      const current = openDirsRef.current;
      const isOpen = current.includes(path);
      if (open === isOpen) return;
      commitOpenDirs(open ? [...current, path] : current.filter((p) => p !== path));
    },
    [commitOpenDirs],
  );

  // Mount-only: restore the last workspace root exactly once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only restore of the last workspace root
  useEffect(() => {
    void refreshRecentProjects();
    const rootPath = loadLastRootPath();
    if (rootPath) {
      void loadRoot(rootPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restored folders must also load their children again; otherwise they
  // render as expanded but empty until the user collapses and reopens them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-runs only when the root or the open folder list changes
  useEffect(() => {
    const currentRoot = root;
    if (!currentRoot) return;

    const openPaths = openDirs.filter(
      (path) => path !== currentRoot.path && isPathInside(path, currentRoot.path),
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: watcher subscription only needs re-arming when the root changes
  useEffect(() => {
    if (!root) return;

    const unsubscribe = EventsOn("workspace-changed", (data) => {
      const payload = (data ?? {}) as { type?: string; path?: string };
      const op = String(payload.type ?? "").toUpperCase();
      // Directory listings only change on create/remove/rename. A plain write
      // (saving a file, a compiler touching an output) leaves the tree
      // identical, and refreshing it anyway used to remount the whole
      // explorer on every Ctrl+S.
      if (!/CREATE|REMOVE|RENAME/.test(op)) return;
      if (typeof payload.path !== "string") return;
      scheduleRefreshForPath(payload.path);
    });

    return () => {
      if (unsubscribe) unsubscribe();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    };
  }, [root?.path]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset reveal tracking when the root changes
  useEffect(() => {
    lastRevealNonceRef.current = null;
  }, [root?.path]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reveal only when the requested path/nonce or root changes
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
        const el = containerRef.current?.querySelector(`[data-path="${CSS.escape(targetPath)}"]`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }

    void reveal();
    return () => {
      cancelled = true;
    };
  }, [root?.path, revealRequest?.nonce]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: stable callback; reads refs, calls flushRefreshQueue which is stable
  const scheduleRefreshForPath = useCallback((path?: string) => {
    const root = rootRef.current;
    if (!root) return;

    let targetPath = path ? dirname(path) : root.path;
    if (!isPathInside(targetPath, root.path)) targetPath = root.path;

    // Only refresh directories that are actually visible in the tree. The old
    // code fell back to a full refreshExplorer() whenever the parent folder
    // was not cached, so saving any file inside a collapsed folder re-read the
    // entire expanded tree.
    if (targetPath !== root.path && !cacheRef.current[targetPath]) return;

    refreshQueueRef.current.add(targetPath);
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void flushRefreshQueue();
    }, 200);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: stable callback; refreshDir/refreshExplorer are stable
  const flushRefreshQueue = useCallback(async () => {
    if (refreshRunningRef.current) return;

    const queued = Array.from(refreshQueueRef.current);
    refreshQueueRef.current.clear();
    if (queued.length === 0) return;

    refreshRunningRef.current = true;
    try {
      // Refresh parents before children and skip anything already covered by
      // a refreshed ancestor directory.
      queued.sort((a, b) => a.length - b.length);
      const refreshedRoots: string[] = [];
      for (const dir of queued) {
        if (refreshedRoots.some((done) => isPathInside(dir, done))) continue;
        if (dir === rootRef.current?.path) {
          await refreshExplorer();
        } else {
          await refreshDir(dir);
        }
        refreshedRoots.push(dir);
      }
    } finally {
      refreshRunningRef.current = false;
      if (refreshQueueRef.current.size > 0) {
        if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = setTimeout(() => {
          refreshTimerRef.current = null;
          void flushRefreshQueue();
        }, 100);
      }
    }
  }, []);

  const refreshDir = useCallback(async (path: string) => {
    try {
      const items = await ReadDir(path);
      if (!items) return;
      const sortedItems = sortItems(items);

      cacheRef.current = { ...cacheRef.current, [path]: sortedItems };
      setCache((prev) => ({
        ...prev,
        [path]: sortedItems,
      }));

      await Promise.all(
        sortedItems
          .filter(
            (item) =>
              item.isDir &&
              openDirsRef.current.includes(item.path) &&
              cacheRef.current[item.path] !== undefined,
          )
          .map((item) => refreshDir(item.path)),
      );
    } catch (error) {
      console.error(`Failed to refresh directory ${path}:`, error);
    }
  }, []);

  const refreshExplorer = useCallback(async () => {
    const root = rootRef.current;
    if (!root) return;
    setRefreshError(null);

    try {
      const items = await ReadDir(root.path);
      // The root may have been closed/switched while the read was in flight.
      if (rootRef.current?.path !== root.path) return;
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

      cacheRef.current = { ...cacheRef.current, [root.path]: sortedItems };
      setCache((prev) => ({
        ...prev,
        [root.path]: sortedItems,
      }));

      await Promise.all(
        sortedItems
          .filter(
            (item) =>
              item.isDir &&
              openDirsRef.current.includes(item.path) &&
              cacheRef.current[item.path] !== undefined,
          )
          .map((item) => refreshDir(item.path)),
      );
    } catch (error) {
      console.error("Failed to refresh explorer:", error);
      setRefreshError(errorMessage(error));
    }
  }, [refreshDir]);

  const refreshRecentProjects = useCallback(async () => {
    try {
      const projects = await listRecentProjects();
      setRecentProjects(projects);
    } catch (error) {
      console.warn("Failed to load recent projects", error);
    }
  }, []);

  const loadRoot = useCallback(
    async (path: string) => {
      const token = ++loadTokenRef.current;
      setLoadingRoot(true);
      setRootError(null);
      setFailedRootPath(null);
      try {
        const items = await ReadDir(path);
        if (token !== loadTokenRef.current) return;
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
        rootRef.current = nextRoot;
        cacheRef.current = { ...cacheRef.current, [path]: sortedItems };
        setCache((prev) => ({ ...prev, [path]: sortedItems }));
        setRefreshError(null);
        saveLastRootPath(path);
        onRootChange?.(nextRoot);

        await StartWatcher(path);
        if (token !== loadTokenRef.current) return;
        await refreshRecentProjects();
      } catch (error) {
        if (token !== loadTokenRef.current) return;
        console.error("Failed to load workspace root", error);
        setRootError(errorMessage(error));
        setFailedRootPath(path);
      } finally {
        if (token === loadTokenRef.current) setLoadingRoot(false);
      }
    },
    [onRootChange, refreshRecentProjects],
  );

  const closeFolder = useCallback(async () => {
    loadTokenRef.current += 1;
    setRoot(null);
    rootRef.current = null;
    setRootError(null);
    setFailedRootPath(null);
    setRefreshError(null);
    setCache({});
    cacheRef.current = {};
    openDirsRef.current = [];
    loadingDirsRef.current.clear();
    refreshQueueRef.current.clear();
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    saveLastRootPath(null);
    onRootChange?.(null);
    try {
      await StopWatcher();
    } catch (error) {
      console.warn("Failed to stop workspace watcher", error);
    }
  }, [onRootChange]);

  const handleOpenFolder = useCallback(async () => {
    const folder = await FolderDialog();
    if (!folder) return;
    await loadRoot(folder);
  }, [loadRoot]);

  const runFileAction = useCallback(
    async (action: () => Promise<unknown>) => {
      setRefreshError(null);
      try {
        await action();
        await refreshExplorer();
      } catch (error) {
        console.error("Explorer file action failed:", error);
        setRefreshError(errorMessage(error));
      }
    },
    [refreshExplorer],
  );

  // Lets the app menu / command palette request the folder picker even when
  // the Explorer panel is not mounted yet (sidebar collapsed or another panel
  // active). Home reliably switches to Explorer first, then passes this token.
  useEffect(() => {
    if (!openFolderRequest) return;
    onOpenFolderRequestHandled?.();
    void handleOpenFolder();
  }, [openFolderRequest, handleOpenFolder, onOpenFolderRequestHandled]);

  const toggleDir = useCallback(
    async (item: FileItem) => {
      if (!item.isDir) return;
      const isOpen = openDirsRef.current.includes(item.path);
      if (!isOpen) {
        try {
          const children = await ReadDir(item.path);
          const sorted = children ? sortItems(children) : [];
          cacheRef.current = { ...cacheRef.current, [item.path]: sorted };
          setCache((prev) => ({ ...prev, [item.path]: sorted }));
        } catch (err) {
          console.warn(`Could not read directory (possibly cloud placeholder): ${item.path}`, err);
        }
      }
      setDirOpen(item.path, !isOpen);
    },
    [setDirOpen],
  );

  const handleOpenFile = useCallback(
    (item: FileItem) => {
      if (item.isDir) return;
      onFileOpen?.(item);
    },
    [onFileOpen],
  );

  const handleMoveItem = useCallback(
    async (sourcePath: string, targetItem: FileItem) => {
      if (!sourcePath || sourcePath === targetItem.path) return;

      const destinationDir = targetItem.isDir ? targetItem.path : dirname(targetItem.path);

      // A folder cannot be moved into itself or one of its descendants.
      if (isPathInside(destinationDir, sourcePath)) {
        return;
      }

      const fileName = sourcePath.split(/[\\/]/).pop();
      if (!fileName) return;
      const destinationPath = joinPath(destinationDir, fileName);
      if (destinationPath === sourcePath) return;

      try {
        await Rename(sourcePath, destinationPath);

        const sourceParent = dirname(sourcePath);
        const invalidate = (target: string) => {
          if (!target) return;
          setCache((prev) => {
            if (!(target in prev)) return prev;
            const updated = { ...prev };
            delete updated[target];
            return updated;
          });
          const nextCache = { ...cacheRef.current };
          delete nextCache[target];
          cacheRef.current = nextCache;
        };
        invalidate(sourceParent);
        invalidate(destinationDir);

        if (targetItem.isDir) {
          setDirOpen(targetItem.path, true);
        }

        await refreshExplorer();
      } catch (error) {
        console.error("Failed to commit absolute drag move cycle:", error);
        setRefreshError(errorMessage(error));
      }
    },
    [setDirOpen, refreshExplorer],
  );

  const handleDragStart = useCallback((event: ReactDragEvent<HTMLDivElement>, item: FileItem) => {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", item.path);
  }, []);

  const handleDragOver = useCallback((event: ReactDragEvent<HTMLDivElement>, item: FileItem) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverItem((prev) => (prev === item.path ? prev : item.path));
  }, []);

  const handleDragLeave = useCallback((event: ReactDragEvent<HTMLDivElement>, item: FileItem) => {
    event.preventDefault();
    setDragOverItem((prev) => (prev === item.path ? null : prev));
  }, []);

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => {
      event.preventDefault();
      event.stopPropagation();
      setDragOverItem(null);
      const sourcePath = event.dataTransfer.getData("text/plain");
      if (sourcePath) void handleMoveItem(sourcePath, item);
    },
    [handleMoveItem],
  );

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>, item: FileItem) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        item,
      });
    },
    [],
  );

  const submitNameDialog = useCallback(() => {
    if (!nameDialog || !root) return;
    const name = nameDialog.value.trim();
    if (!isValidEntryName(name)) {
      setNameError("Enter a valid name (no slashes or special characters).");
      return;
    }
    const { mode, targetPath } = nameDialog;
    setNameDialog(null);
    setNameError(null);
    if (mode === "new-file") {
      void runFileAction(() => CreateFile(joinPath(targetPath, name)));
    } else if (mode === "new-folder") {
      void runFileAction(() => CreateFolder(joinPath(targetPath, name)));
    } else if (mode === "rename") {
      const destination = joinPath(dirname(targetPath), name);
      if (destination !== targetPath) {
        void runFileAction(() => Rename(targetPath, destination));
      }
    }
  }, [nameDialog, root, runFileAction]);

  return (
    <div ref={containerRef} className="h-full flex flex-col overflow-hidden relative bg-panel">
      <div className="flex h-9 shrink-0 select-none items-center justify-between border-b border-subtle bg-panel pl-3 pr-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-tertiary">
          Explorer
        </span>

        <div className="flex items-center gap-0.5">
          {root && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-tertiary hover:text-primary"
              onClick={() => void closeFolder()}
              title="Close Folder"
            >
              <i className="bi bi-folder-x" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="text-tertiary hover:text-primary"
            onClick={() => void refreshExplorer()}
            title="Refresh Explorer"
          >
            <i className="bi bi-arrow-clockwise" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-tertiary hover:text-primary"
                title="More Actions"
              >
                <i className="bi bi-three-dots" />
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
                    <i className="bi bi-file-earmark-plus" /> New File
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
                    <i className="bi bi-folder-plus" /> New Folder
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => commitOpenDirs([])}>
                    <i className="bi bi-arrows-collapse" /> Collapse All
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void closeFolder()}>
                    <i className="bi bi-folder-x" /> Close Folder
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onSelect={() => void handleOpenFolder()}>
                <i className="bi bi-folder2-open" /> Open Folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <i className="bi bi-clock-history" /> Recent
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
                        <i className="bi bi-clock-history" />
                        <span className="truncate">{project.name}</span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="flex-1 overflow-auto px-1.5 py-1.5">
        {root && (refreshError || rootError) && (
          <div className="mx-1 mb-1 flex items-start gap-2 rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-[11.5px] break-words text-danger">
            <i className="bi bi-exclamation-triangle mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">{rootError || refreshError}</span>
            <Button
              type="button"
              variant="destructive-outline"
              size="xs"
              className="h-auto shrink-0 px-1.5 py-0.5 text-[10.5px]"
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
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <i className="bi bi-exclamation-triangle text-3xl text-warning" />
            <div>
              <p className="text-[13px] text-secondary">Couldn&apos;t open workspace</p>
              {failedRootPath && (
                <p className="mt-1 break-all font-mono text-[10.5px] text-tertiary">
                  {failedRootPath}
                </p>
              )}
            </div>
            <div className="max-w-full rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-left text-[11.5px] break-words text-danger">
              {rootError}
            </div>
            <div className="flex items-center gap-2">
              {failedRootPath && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="px-3 text-[12px]"
                  onClick={() => void loadRoot(failedRootPath)}
                >
                  Retry
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="px-3 text-[12px]"
                onClick={handleOpenFolder}
              >
                Open Folder
              </Button>
            </div>
            {recentProjects.length > 0 && (
              <div className="mt-3 w-full max-w-56 text-left">
                <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
                  Recent
                </p>
                <div className="space-y-0.5">
                  {recentProjects.slice(0, 5).map((project) => (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      key={project.rootPath}
                      className="h-auto w-full justify-start gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className="bi bi-folder2" />
                      <span className="truncate">{project.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : !root && loadingRoot ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[11.5px] text-tertiary">
            <i className="bi bi-arrow-repeat animate-spin text-[16px]" />
            Opening workspace…
          </div>
        ) : !root ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-faint">
            <i className="bi bi-folder2-open text-3xl" />
            <div>
              <p className="text-[13px] text-secondary">No workspace opened</p>
              <p className="mt-1 text-[11px] text-tertiary">Open a folder to start working.</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="px-3 text-[12px]"
              onClick={handleOpenFolder}
            >
              Open Folder
            </Button>
            {recentProjects.length > 0 && (
              <div className="mt-3 w-full max-w-56 text-left">
                <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
                  Recent
                </p>
                <div className="space-y-0.5">
                  {recentProjects.slice(0, 5).map((project) => (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      key={project.rootPath}
                      className="h-auto w-full justify-start gap-2 rounded-[3px] px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
                      onClick={() => void loadRoot(project.rootPath)}
                      title={project.rootPath}
                    >
                      <i className="bi bi-folder2" />
                      <span className="truncate">{project.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
        {root && (
          <ExplorerNode
            item={root}
            depth={0}
            rootPath={root.path}
            openDirs={openDirs}
            cache={cache}
            activePath={activeFile?.path ?? null}
            dragOverItem={dragOverItem}
            onActivate={handleOpenFile}
            onToggleDir={(item) => void toggleDir(item)}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onContextMenu={handleContextMenu}
          />
        )}
      </div>

      {contextMenu && (
        <div
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
          }}
          className="fixed z-50 flex min-w-44 flex-col rounded border border-subtle-strong bg-surface p-1 shadow-app"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={() => {
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              setContextMenu(null);
              setNameError(null);
              setNameDialog({
                mode: "new-file",
                targetPath: targetDir,
                value: "",
                title: "New File",
              });
            }}
          >
            <i className="bi bi-file-earmark-plus" /> New File
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={() => {
              const targetDir = contextMenu.item.isDir
                ? contextMenu.item.path
                : dirname(contextMenu.item.path);
              if (contextMenu.item.isDir) {
                setDirOpen(contextMenu.item.path, true);
              }
              setContextMenu(null);
              setNameError(null);
              setNameDialog({
                mode: "new-folder",
                targetPath: targetDir,
                value: "",
                title: "New Folder",
              });
            }}
          >
            <i className="bi bi-folder-plus" /> New Folder
          </Button>

          <div className="my-1 border-t border-subtle" />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={() => {
              const item = contextMenu.item;
              setContextMenu(null);
              setNameError(null);
              setNameDialog({
                mode: "rename",
                targetPath: item.path,
                value: item.name,
                title: "Rename",
              });
            }}
          >
            <i className="bi bi-pencil" /> Rename
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[12px] text-danger hover:bg-danger-soft hover:text-danger"
            onClick={() => {
              const item = contextMenu.item;
              setContextMenu(null);
              setDeleteTarget(item);
            }}
          >
            <i className="bi bi-trash" /> Delete
          </Button>
        </div>
      )}

      <Dialog
        open={nameDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setNameDialog(null);
            setNameError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{nameDialog?.title ?? ""}</DialogTitle>
            <DialogDescription>Enter a name.</DialogDescription>
          </DialogHeader>
          <Input
            value={nameDialog?.value ?? ""}
            onChange={(e) => {
              setNameError(null);
              setNameDialog((prev) => (prev ? { ...prev, value: e.target.value } : prev));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitNameDialog();
              }
            }}
            autoFocus
          />
          {nameError && (
            <p className="text-[11px] text-danger" role="alert">
              {nameError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNameDialog(null)}>
              Cancel
            </Button>
            <Button type="button" variant="default" onClick={() => void submitNameDialog()}>
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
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

export default memo(ExplorerPanel);
