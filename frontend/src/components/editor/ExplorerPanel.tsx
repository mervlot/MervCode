import {
  memo,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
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
import { cn } from "@/lib/utils";
import {
  CreateFile,
  CreateFolder,
  Delete,
  FolderDialog,
  GitStatus,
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
  /** Home asks the explorer to open a specific folder (project picker, recents). */
  openRootRequest?: { path: string; nonce: number } | null | undefined;
  /** "Exit project" from the sidebar: close the folder like Close Folder does. */
  closeProjectRequest?: number | undefined;
  onCloseProjectHandled?: (() => void) | undefined;
  /** True while the workspace root is being read, so Home can hold the
   *  project picker back instead of flashing it over a restoring workspace. */
  onRootLoadingChange?: ((loading: boolean) => void) | undefined;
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

// ---------------------------------------------------------------------------
// Tree geometry. One indent step per level, a guide line under each ancestor's
// chevron, and a 2px gutter on the left of every row that the active accent
// bar occupies. Reserving that gutter on *every* row is what
// keeps the label from shifting when the selection moves (the same trick
// gpui-file-explorer#127 uses), and the guides are the Zed project-panel
// treatment (24px rows, one continuous 1px line per ancestor).
// ---------------------------------------------------------------------------
const ROW_INDENT = 16;
const ROW_PAD_LEFT = 6;
// Guides sit under each ancestor's chevron (the classic VS Code position):
// a row's chevron starts at its own padding, 14px wide, so the centre of the
// ancestor one level up is (level - 1) * ROW_INDENT + ROW_PAD_LEFT + 7.
const GUIDE_OFFSET = ROW_PAD_LEFT + 7;

/** Porcelain status (two columns: index, worktree) -> the one letter VS Code
 *  shows in the explorer. Prefers a real change over a blank column. */
function gitLetter(status: string): string {
  const pick = (ch: string) => ch !== " " && ch !== "" && ch !== "\t";
  const letter = [status.charAt(0), status.charAt(1)].find(pick);
  return letter ?? "";
}

const GIT_TONE: Record<string, string> = {
  M: "text-warning",
  A: "text-success",
  D: "text-danger",
  U: "text-danger",
  R: "text-accent-fg",
  C: "text-accent-fg",
  "?": "text-accent-fg",
  "!": "text-faint",
};

// Folders inherit the most important change below them, so a directory that
// only holds an untracked file does not shout like one with a deletion.
const GIT_PRIORITY = ["D", "U", "M", "A", "R", "C", "?", "!"];

function pickGitLetter(current: string | undefined, next: string): string {
  if (!next) return current ?? "";
  if (!current) return next;
  const a = GIT_PRIORITY.indexOf(current);
  const b = GIT_PRIORITY.indexOf(next);
  return b > a ? next : current;
}

/** Keeps the previous Map when the contents are identical, so a `git status`
 *  that did not change does not re-render every node in the tree. */
function sameMap(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

interface ExplorerNodeProps {
  item: FileItem;
  depth: number;
  rootPath: string;
  openDirs: string[];
  cache: Record<string, FileItem[]>;
  activePath: string | null;
  dragOverItem: string | null;
  /** path -> porcelain letter, for files (ExplorerPanel fetches GitStatus). */
  gitFiles: ReadonlyMap<string, string>;
  /** directory -> most important letter below it. */
  gitDirs: ReadonlyMap<string, string>;
  /** Directories whose listing is still being read: they render a few faint
   *  rows instead of an empty, apparently broken expansion. */
  pendingDirs: ReadonlySet<string>;
  onActivate: (item: FileItem) => void;
  onToggleDir: (item: FileItem) => void;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDragOver: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDragLeave: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onDrop: (event: ReactDragEvent<HTMLDivElement>, item: FileItem) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, item: FileItem) => void;
}

// Faint rows shown under a folder whose listing has not arrived yet. Widths
// only - no text, no spinner, nothing that reads as a loader. Built once at
// module scope so every row keeps a stable key.
const PENDING_ROWS = [58, 40, 50].map((width, index) => ({ id: `pending-${index}`, width }));
// Same idea for the whole explorer while the workspace root is being read.
const ROOT_LOADING_ROWS = [64, 48, 56, 40, 52, 44].map((width, index) => ({
  id: `root-loading-${index}`,
  width,
  indent: (index % 3) * ROW_INDENT + ROW_PAD_LEFT,
}));

/** The vertical indent guides for one row, aligned under the ancestor chevrons. */
function RowGuides({ depth, lit }: { depth: number; lit: boolean }) {
  const guides: ReactNode[] = [];
  for (let level = 1; level <= depth; level += 1) {
    guides.push(
      <span
        key={level}
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-0 bottom-0 w-px",
          lit ? "bg-subtle-strong" : "bg-subtle",
        )}
        style={{ left: (level - 1) * ROW_INDENT + GUIDE_OFFSET }}
      />,
    );
  }
  return <>{guides}</>;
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
  gitFiles,
  gitDirs,
  pendingDirs,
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
  const letter = item.isDir ? (gitDirs.get(item.path) ?? "") : (gitFiles.get(item.path) ?? "");
  const tone = GIT_TONE[letter] ?? "";
  // An ancestor of the open file keeps its guides lit, so the eye can follow
  // the path from the root down to the active row (Zed's "active guide").
  const onActiveChain = !isActive && activePath !== null && isPathInside(activePath, item.path);

  const awaitingChildren =
    item.isDir && isOpen && children.length === 0 && pendingDirs.has(item.path);

  return (
    <div
      draggable={!isRootNode}
      onDragStart={(e) => onDragStart(e, item)}
      onDragOver={(e) => onDragOver(e, item)}
      onDragLeave={(e) => onDragLeave(e, item)}
      onDrop={(e) => onDrop(e, item)}
    >
      <div
        role="treeitem"
        aria-selected={isActive}
        aria-expanded={item.isDir ? isOpen : undefined}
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
        style={{ paddingLeft: depth * ROW_INDENT + ROW_PAD_LEFT }}
        className={cn(
          "group relative mx-1 flex h-6 cursor-pointer select-none items-center gap-1.5 rounded-[5px] pr-1.5 text-[12.5px] transition-colors duration-100",
          isActive
            ? "bg-accent-soft text-primary"
            : "text-secondary hover:bg-hover hover:text-primary",
          dragOverItem === item.path && "bg-accent-soft-strong",
        )}
      >
        {/* 2px gutter on every row: the accent bar only lights up on the
            active row, so the label never moves when the selection does. */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-1 left-0 w-[2px] rounded-r-full transition-colors duration-150",
            isActive ? "bg-accent" : "bg-transparent",
          )}
        />
        <RowGuides depth={depth} lit={isActive || onActiveChain} />
        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          {item.isDir && (
            <i
              className={cn(
                "bi bi-chevron-right text-[10px] text-faint transition-transform duration-150",
                isOpen && "rotate-90",
              )}
            />
          )}
        </span>
        <FileIconComponent item={item} isOpen={isOpen} />
        <span className={cn("min-w-0 flex-1 truncate", isActive && "font-medium", tone)}>
          {item.name}
        </span>
        {letter && (
          <span
            className={cn("shrink-0 text-[10px] font-medium opacity-70", tone)}
            title={`Git: ${letter}`}
          >
            {letter}
          </span>
        )}
      </div>
      {item.isDir && isOpen && (
        // 8px of air between the workspace root and its children.
        <div className={cn(isRootNode && "mt-2")}>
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
              gitFiles={gitFiles}
              gitDirs={gitDirs}
              onActivate={onActivate}
              onToggleDir={onToggleDir}
              onDragStart={onDragStart}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onContextMenu={onContextMenu}
              pendingDirs={pendingDirs}
            />
          ))}
          {awaitingChildren &&
            PENDING_ROWS.map((row) => (
              <div
                key={row.id}
                aria-hidden
                className="relative mx-1 flex h-6 items-center gap-1.5 pr-1.5"
                style={{ paddingLeft: (depth + 1) * ROW_INDENT + ROW_PAD_LEFT }}
              >
                <RowGuides depth={depth + 1} lit={onActiveChain} />
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-subtle/60" />
                <span
                  className="h-1.5 rounded-full bg-subtle/60"
                  style={{ width: `${row.width}%` }}
                />
              </div>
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
  openRootRequest = null,
  closeProjectRequest = 0,
  onCloseProjectHandled,
  onRootLoadingChange,
  revealRequest = null,
}: ExplorerProps) {
  const [root, setRoot] = useState<RootNode | null>(null);
  const [rootError, setRootError] = useState<string | null>(null);
  const [failedRootPath, setFailedRootPath] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [loadingRoot, setLoadingRoot] = useState(false);
  // Folders opened whose ReadDir has not come back yet (see loadDirChildren).
  const [pendingDirs, setPendingDirs] = useState<ReadonlySet<string>>(() => new Set());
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
  // Git decorations: changed files and the folders that contain them get a
  // colour + a one-letter badge, the way VS Code and Zed do it. One
  // `git status --porcelain` per root, re-read shortly after a write.
  const [gitFiles, setGitFiles] = useState<ReadonlyMap<string, string>>(new Map());
  const [gitDirs, setGitDirs] = useState<ReadonlyMap<string, string>>(new Map());
  const gitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  // A folder opens the moment it is clicked; its listing arrives a moment
  // later. While it is in flight the tree holds a few faint rows under the
  // folder instead of looking like the click did nothing.
  const loadDirChildren = useCallback(async (dirPath: string) => {
    if (cacheRef.current[dirPath] || loadingDirsRef.current.has(dirPath)) return;
    loadingDirsRef.current.add(dirPath);
    setPendingDirs((prev) => (prev.has(dirPath) ? prev : new Set(prev).add(dirPath)));
    try {
      const children = await ReadDir(dirPath);
      const sorted = children ? sortItems(children) : [];
      cacheRef.current = { ...cacheRef.current, [dirPath]: sorted };
      setCache((prev) => ({ ...prev, [dirPath]: sorted }));
    } catch (error) {
      console.warn(`Could not read directory (possibly cloud placeholder): ${dirPath}`, error);
    } finally {
      loadingDirsRef.current.delete(dirPath);
      setPendingDirs((prev) => {
        if (!prev.has(dirPath)) return prev;
        const next = new Set(prev);
        next.delete(dirPath);
        return next;
      });
    }
  }, []);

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
        await loadDirChildren(dirPath);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [openDirs, root?.path, loadDirChildren]);

  useEffect(() => {
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  useEffect(() => {
    const rootPath = root?.path;
    if (!rootPath) {
      setGitFiles(new Map());
      setGitDirs(new Map());
      return;
    }
    let cancelled = false;

    const run = () => {
      void GitStatus(rootPath)
        .then((result) => {
          if (cancelled) return;
          const files = new Map<string, string>();
          const dirs = new Map<string, string>();
          for (const entry of result?.files ?? []) {
            const letter = gitLetter(entry.status);
            if (!letter) continue;
            files.set(entry.path, letter);
            // Every folder above the file inherits the most important change
            // below it, so a directory reads as "something in here changed".
            let dir = dirname(entry.path);
            while (dir && dir.length >= rootPath.length) {
              dirs.set(dir, pickGitLetter(dirs.get(dir), letter));
              if (dir === rootPath) break;
              const parent = dirname(dir);
              if (parent === dir) break;
              dir = parent;
            }
          }
          setGitFiles((prev) => (sameMap(prev, files) ? prev : files));
          setGitDirs((prev) => (sameMap(prev, dirs) ? prev : dirs));
        })
        .catch(() => {
          if (cancelled) return;
          setGitFiles((prev) => (prev.size === 0 ? prev : new Map()));
          setGitDirs((prev) => (prev.size === 0 ? prev : new Map()));
        });
    };

    run();
    const unsubscribe = EventsOn("workspace-changed", () => {
      if (gitTimerRef.current) clearTimeout(gitTimerRef.current);
      gitTimerRef.current = setTimeout(() => {
        gitTimerRef.current = null;
        run();
      }, 500);
    });
    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
      if (gitTimerRef.current) clearTimeout(gitTimerRef.current);
      gitTimerRef.current = null;
    };
  }, [root?.path]);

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
        // A missing directory is ignored so the reveal still lands as deep as
        // it can; loadDirChildren already swallows read errors.
        await loadDirChildren(dirPath);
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
    setPendingDirs(new Set());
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

  // A project opened from the picker / recents: load that exact folder.
  const lastOpenRootNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!openRootRequest) return;
    if (lastOpenRootNonceRef.current === openRootRequest.nonce) return;
    lastOpenRootNonceRef.current = openRootRequest.nonce;
    void loadRoot(openRootRequest.path);
  }, [openRootRequest, loadRoot]);

  // "Exit project": the same teardown as Close Folder - watcher stopped,
  // last-root cleared, Home told there is no workspace any more.
  useEffect(() => {
    if (!closeProjectRequest) return;
    void closeFolder();
    onCloseProjectHandled?.();
  }, [closeProjectRequest, closeFolder, onCloseProjectHandled]);

  useEffect(() => {
    onRootLoadingChange?.(loadingRoot);
  }, [loadingRoot, onRootLoadingChange]);

  const toggleDir = useCallback(
    (item: FileItem) => {
      if (!item.isDir) return;
      const isOpen = openDirsRef.current.includes(item.path);
      // Expand immediately: the chevron turns and the placeholder rows show
      // while the listing is read, instead of the click appearing to do
      // nothing until ReadDir returns.
      setDirOpen(item.path, !isOpen);
      if (!isOpen) void loadDirChildren(item.path);
    },
    [loadDirChildren, setDirOpen],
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
              className="text-faint hover:bg-hover hover:text-primary"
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
            className="text-faint hover:bg-hover hover:text-primary"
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
                className="text-faint hover:bg-hover hover:text-primary"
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
      <div className="flex-1 overflow-auto px-1 py-1.5" role="tree" aria-label="Files">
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
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
            <i className="bi bi-exclamation-triangle text-2xl text-warning" />
            <div>
              <p className="text-[12.5px] text-secondary">Couldn&apos;t open workspace</p>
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
                      className="h-auto w-full justify-start gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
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
          <div role="status" aria-label="Opening workspace" className="merv-fade-in py-1.5">
            {ROOT_LOADING_ROWS.map((row) => (
              <div
                key={row.id}
                aria-hidden
                className="flex h-6 items-center gap-1.5 pr-1.5"
                style={{ paddingLeft: row.indent }}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-subtle/60" />
                <span
                  className="h-1.5 rounded-full bg-subtle/60"
                  style={{ width: `${row.width}%` }}
                />
              </div>
            ))}
          </div>
        ) : !root ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-faint">
            <i className="bi bi-folder2-open text-2xl" />
            <div>
              <p className="text-[12.5px] text-secondary">No workspace opened</p>
              <p className="mt-0.5 text-[11px] text-tertiary">Open a folder to start working.</p>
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
                      className="h-auto w-full justify-start gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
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
            gitFiles={gitFiles}
            gitDirs={gitDirs}
            pendingDirs={pendingDirs}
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
