import type * as monaco from "monaco-editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResizablePane, WorkbenchShell } from "vscode-workbench/react";

import {
  AcknowledgeCloseRequest,
  CreateProject,
  DetectProjectType,
  DiscardAndClose,
  FolderDialog,
  InspectAndReadFile,
  ListProjects,
  Quit,
  SetProjectType,
  SetUnsavedCount,
  StopLSPBridge,
  StopWatcher,
} from "../../wailsjs/go/main/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import ActivityBar from "../components/editor/ActivityBar";
import CloseConfirmDialog from "../components/editor/CloseConfirmDialog";
import CommandPalette from "../components/editor/CommandPalette";
import DiscardChangesDialog from "../components/editor/DiscardChangesDialog";
import EditorArea from "../components/editor/EditorArea";
import LspInspector from "../components/editor/LspInspector";
import ProjectPicker from "../components/editor/ProjectPicker";
import type { ProjectsSidebarApi } from "../components/editor/ProjectsPanel";
import SettingsPanel from "../components/editor/SettingsPanel";
import Sidebar from "../components/editor/Sidebar";
import StatusBar from "../components/editor/StatusBar";
import TerminalPanel from "../components/editor/TerminalPanel";
import WorkbenchTitleBar from "../components/editor/WorkbenchTitleBar";
import { useTheme } from "../contexts/ThemeContext";
import { detectLang } from "../editor/detectLang.js";
import { disposeAllConnections } from "../editor/lsp/connectionRegistry";
import type { EditorViewState } from "../editor/viewState";
import { useEditorSettings } from "../hooks/useEditorSettings";
import useFileOps from "../hooks/useFileOps";
import useTabManager from "../hooks/useTabManager";
import {
  loadLastRootPath,
  loadProjectState,
  projectNameFromPath,
  saveLastRootPath,
  saveProjectState,
} from "../lib/persistence.js";
import {
  normalizeProjectTypeId,
  type ProjectSummary,
  type ProjectTypeId,
  shouldShowPicker,
} from "../lib/projects";
import type { FileTab, WorkspaceRoot } from "../types";
import { sideBarTabsFor } from "../vars/sideBarTabs";
import { buildShellCommands } from "../workbench/commands";
import type { RevealRequest } from "../workbench/paths";

const DEFAULT_TERMINAL_HEIGHT = 260;

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function isInsideMonacoEditor(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest(".monaco-editor"));
}

function useViewport() {
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

function isTextCategory(category: string | undefined): boolean {
  return category === "editor" || category === "spreadsheet";
}

async function readDiskFile(path: string): Promise<{ category: string; content: string } | null> {
  try {
    const response = await InspectAndReadFile(path);
    if (!response) return null;
    return { category: response.category, content: response.content };
  } catch {
    return null;
  }
}

interface ResolvedRestore {
  tabs: FileTab[];
  savedContent: Record<string, string>;
  liveContent: Record<string, string>;
}

/**
 * Re-reads every restored text tab from disk before it is shown.
 *
 * The workspace snapshot only stores buffers that were dirty when the app
 * closed (clean tabs omit `content`). Comparing the stored buffer with what is
 * actually on disk means:
 *   - clean tabs always open with the real on-disk content (never the stale
 *     snapshot from when the file was first opened), and
 *   - dirty buffers are restored with the disk content as the saved baseline,
 *     so they are marked unsaved instead of silently overwriting the file.
 */
async function resolveRestoredTabs(restoredTabs: FileTab[]): Promise<ResolvedRestore> {
  const savedContent: Record<string, string> = {};
  const liveContent: Record<string, string> = {};
  const resolved: FileTab[] = [];

  for (const restored of restoredTabs) {
    if (!restored?.path) continue;
    const persisted = typeof restored.content === "string" ? restored.content : null;
    const disk = await readDiskFile(restored.path);

    if (disk) {
      if (isTextCategory(disk.category)) {
        savedContent[restored.path] = disk.content;
        if (persisted !== null && persisted !== disk.content) {
          // The buffer differed from disk at shutdown: keep it as unsaved work.
          liveContent[restored.path] = persisted;
          resolved.push({
            name: restored.name,
            path: restored.path,
            category: disk.category,
            isDir: false,
            content: persisted,
          });
        } else {
          liveContent[restored.path] = disk.content;
          resolved.push({
            name: restored.name,
            path: restored.path,
            category: disk.category,
            isDir: false,
            content: disk.content,
          });
        }
      } else {
        // Images, videos, audio and PDFs: re-read their data URL from disk.
        resolved.push({
          name: restored.name,
          path: restored.path,
          category: disk.category,
          isDir: false,
          content: disk.content,
        });
      }
      continue;
    }

    // The file is gone or unreadable: keep the snapshot only if we have one.
    if (persisted !== null) {
      savedContent[restored.path] = persisted;
      liveContent[restored.path] = persisted;
      resolved.push({
        name: restored.name,
        path: restored.path,
        ...(restored.category ? { category: restored.category } : {}),
        isDir: false,
        content: persisted,
      });
    }
  }

  return { tabs: resolved, savedContent, liveContent };
}

function mergeRestoredTabs(
  restored: FileTab[],
  existing: FileTab[],
  basePaths: Set<string>,
): FileTab[] {
  const existingByPath = new Map(existing.map((tab) => [tab.path, tab]));
  const merged: FileTab[] = [];
  const seen = new Set<string>();

  for (const tab of restored) {
    if (seen.has(tab.path)) continue;
    seen.add(tab.path);
    merged.push(existingByPath.get(tab.path) ?? tab);
  }
  for (const tab of existing) {
    if (seen.has(tab.path)) continue;
    // Tabs opened while the restore was in flight are kept; tabs that belonged
    // to the previous workspace (captured in basePaths) are closed.
    if (basePaths.has(tab.path)) continue;
    seen.add(tab.path);
    merged.push(tab);
  }
  return merged;
}

// Cursor/scroll moves are already debounced inside each editor; this slower
// net coalesces a burst across tabs into a single registry write.
const VIEW_STATE_PERSIST_DEBOUNCE_MS = 800;

export default function Home() {
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("explorer");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [panelMaximized, setPanelMaximized] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [devToolsOpen, setDevToolsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Non-null while the window close is being confirmed.
  const [pendingCloseCount, setPendingCloseCount] = useState<number | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState<WorkspaceRoot | null>(null);
  const [explorerOpenDirs, setExplorerOpenDirs] = useState<string[]>([]);
  const [hydratedWorkspacePath, setHydratedWorkspacePath] = useState<string | null>(null);
  const [openFolderRequest, setOpenFolderRequest] = useState(0);
  const [revealRequest, setRevealRequest] = useState<RevealRequest | null>(null);
  // Projects. The open project's type decides which single toolchain icon the
  // activity bar shows; with no project open the window becomes the picker.
  const [projectType, setProjectType] = useState<string>("generic");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  // A saved workspace is being read on launch: hold the picker back until the
  // explorer says otherwise, so it never flashes over a restoring workspace.
  const [rootLoading, setRootLoading] = useState(() => loadLastRootPath() !== null);
  const [picker, setPicker] = useState<{ open: boolean; mode: "list" | "create" }>({
    open: false,
    mode: "list",
  });
  const [openRootRequest, setOpenRootRequest] = useState<{ path: string; nonce: number } | null>(
    null,
  );
  const [closeProjectRequest, setCloseProjectRequest] = useState(0);
  const [savedContent, setSavedContent] = useState<Record<string, string>>({});
  const [liveContent, setLiveContent] = useState<Record<string, string>>({});
  const editorRefs = useRef<Record<string, monaco.editor.IStandaloneCodeEditor>>({});
  // Cursor/selection/scroll per file path, mirrored into workspaces.json. A
  // ref, not state: it changes on every keystroke and must not re-render.
  const editorStateRef = useRef<Record<string, EditorViewState>>({});
  const viewStatePersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const liveContentRef = useRef(liveContent);
  const savedContentRef = useRef(savedContent);
  const workspacePersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceHydrationRootRef = useRef<string | null>(null);
  const hydrationTokenRef = useRef(0);
  const hydratedWorkspacePathRef = useRef<string | null>(null);
  const explorerOpenDirsRef = useRef<string[]>(explorerOpenDirs);
  const tabsRef = useRef(tabs);
  const activePathRef = useRef(activePath);
  const activeTabRef = useRef(activeTab);
  const workspaceRootRef = useRef(workspaceRoot);
  const projectTypeRef = useRef(projectType);
  // True when the caller picked the type explicitly (picker, recents); a
  // folder opened any other way gets its type detected from marker files.
  const typeChosenRef = useRef(false);
  const viewport = useViewport();
  const revealNonceRef = useRef(0);

  const { settings, updateSettings, resetSettings, reload, hasWorkspaceOverrides } =
    useEditorSettings(workspaceRoot?.path ?? null);
  const { theme, toggleTheme } = useTheme();
  const settingsRef = useRef(settings);
  const saveByPathRef = useRef<(path: string, content: string) => Promise<void>>(async () => {});
  const liveFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Dirty-set signature of the last published liveContent state (see handleChange).
  const publishedDirtyRef = useRef("");

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  useEffect(() => {
    activePathRef.current = activePath;
  }, [activePath]);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  useEffect(() => {
    workspaceRootRef.current = workspaceRoot;
  }, [workspaceRoot]);
  useEffect(() => {
    projectTypeRef.current = projectType;
  }, [projectType]);
  useEffect(() => {
    explorerOpenDirsRef.current = explorerOpenDirs;
  }, [explorerOpenDirs]);
  useEffect(() => {
    liveContentRef.current = liveContent;
  }, [liveContent]);
  useEffect(() => {
    savedContentRef.current = savedContent;
  }, [savedContent]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const openSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const toggleDevTools = useCallback(() => {
    setDevToolsOpen((v) => !v);
  }, []);

  const requestRevealInExplorer = useCallback((path: string) => {
    setActiveTab("explorer");
    setSidebarCollapsed(false);
    revealNonceRef.current += 1;
    setRevealRequest({ path, nonce: revealNonceRef.current });
  }, []);

  const tab = useTabManager({
    tabs,
    setTabs,
    activePath,
    setActivePath,
    savedContent,
    liveContent,
    setSavedContent,
    setLiveContent,
    editorRefs,
    onRevealInExplorer: requestRevealInExplorer,
  });
  const isDirty = tab.isDirty;

  const { openFile, openPathByString, saveActiveFile, saveByPath } = useFileOps({
    tabs,
    setTabs,
    activePath,
    setActivePath,
    setSavedContent,
    setLiveContent,
    liveContent,
    getLiveContent: () => liveContentRef.current,
    savedContent,
    editorRefs,
  });

  useEffect(() => {
    saveByPathRef.current = saveByPath;
  }, [saveByPath]);

  const saveCurrentFile = useCallback(async () => {
    const path = activePathRef.current;
    const activeEditor = path ? editorRefs.current[path] : undefined;
    const model = activeEditor?.getModel();
    if (path && model) {
      if (settingsRef.current?.formatOnSave) {
        await activeEditor?.getAction("editor.action.formatDocument")?.run();
      }
      const content = activeEditor?.getModel()?.getValue() ?? model.getValue();
      await saveByPathRef.current(path, content);
      return;
    }
    const file = path ? tabsRef.current.find((t) => t.path === path) : undefined;
    await saveActiveFile(file);
  }, [saveActiveFile]);

  // Workspace persistence snapshot: only dirty buffers are stored. Clean tabs
  // are re-read from disk when the workspace is restored, which keeps
  // workspaces.json small and prevents stale content from ever being written
  // back over newer files.
  const buildTabsSnapshot = useCallback((): FileTab[] => {
    const live = liveContentRef.current;
    const saved = savedContentRef.current;
    const snapshot: FileTab[] = [];
    for (const tab of tabsRef.current) {
      // A placeholder tab has no buffer yet; persisting it would restore an
      // empty editor for a file that was never read.
      if (tab.loading) continue;
      const buffer = live[tab.path];
      const dirty = typeof buffer === "string" && buffer !== saved[tab.path];
      if (dirty) {
        snapshot.push({ ...tab, content: buffer });
        continue;
      }
      if (tab.content === undefined) {
        snapshot.push(tab);
        continue;
      }
      // Drop the snapshot content entirely (clean tabs are re-read from disk).
      const { content: _content, ...rest } = tab;
      snapshot.push(rest);
    }
    return snapshot;
  }, []);

  // One snapshot builder for every save path (debounced, folder toggle, tab
  // close, page hide, workspace switch): tabs, expanded folders, the active
  // file and the per-file editor view state travel together, so a save
  // triggered by one of them can never drop the others.
  const persistWorkspaceState = useCallback(
    (options: { updateLastRoot?: boolean; openDirs?: string[] } = {}) => {
      const root = workspaceRootRef.current;
      if (!root || hydratedWorkspacePathRef.current !== root.path) return Promise.resolve();
      return saveProjectState(
        {
          rootPath: root.path,
          name: root.name || projectNameFromPath(root.path),
          tabs: buildTabsSnapshot(),
          openDirs: options.openDirs ?? explorerOpenDirsRef.current,
          ...(activePathRef.current ? { activePath: activePathRef.current } : {}),
          editorState: { ...editorStateRef.current },
          projectType: projectTypeRef.current,
        },
        options.updateLastRoot === false ? { updateLastRoot: false } : {},
      ).catch((error) => {
        console.warn("Failed to persist workspace state", error);
      });
    },
    [buildTabsSnapshot],
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { path?: string; line?: number } | undefined;
      const path = detail?.path;
      const line = detail?.line;
      if (path) openPathByString(path, line);
    };
    window.addEventListener("mervcode:open-file", handler as EventListener);
    return () => window.removeEventListener("mervcode:open-file", handler as EventListener);
  }, [openPathByString]);

  useEffect(() => {
    function handleQuit() {
      void Quit();
    }
    window.addEventListener("mervcode:quit", handleQuit);
    return () => window.removeEventListener("mervcode:quit", handleQuit);
  }, []);

  useEffect(() => {
    const onOpenTerminal = () => setTerminalOpen(true);
    window.addEventListener("mervcode:terminal:open", onOpenTerminal);
    return () => window.removeEventListener("mervcode:terminal:open", onOpenTerminal);
  }, []);

  const refreshProjects = useCallback(() => {
    void ListProjects()
      .then((list) => setProjects(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshProjects();
  }, [refreshProjects]);

  // Restore the workspace state for the current root. Text tabs are re-read
  // from disk so restored editors always match what is actually on disk.
  useEffect(() => {
    const rootPath = workspaceRoot?.path ?? null;
    if (!rootPath) {
      workspaceHydrationRootRef.current = null;
      hydratedWorkspacePathRef.current = null;
      setHydratedWorkspacePath(null);
      return;
    }
    if (workspaceHydrationRootRef.current === rootPath) return;
    workspaceHydrationRootRef.current = rootPath;
    hydratedWorkspacePathRef.current = null;
    setHydratedWorkspacePath(null);

    const token = ++hydrationTokenRef.current;
    const baseTabPaths = new Set(tabsRef.current.map((t) => t.path));
    let cancelled = false;

    void (async () => {
      try {
        const restored = await loadProjectState(rootPath);
        if (cancelled || token !== hydrationTokenRef.current) return;
        const restoredTabs = Array.isArray(restored.tabs) ? restored.tabs : [];
        const resolved = await resolveRestoredTabs(restoredTabs);
        if (cancelled || token !== hydrationTokenRef.current) return;

        const merged = mergeRestoredTabs(resolved.tabs, tabsRef.current, baseTabPaths);
        const mergedPaths = new Set(merged.map((t) => t.path));
        const restoredDirs = Array.isArray(restored.openDirs) ? restored.openDirs : [];

        // Merge, do not replace: a file opened while the workspace was still
        // restoring may already have captured a position of its own.
        editorStateRef.current = { ...editorStateRef.current, ...(restored.editorState ?? {}) };
        setProjectType(normalizeProjectTypeId(restored.projectType));
        refreshProjects();
        explorerOpenDirsRef.current = restoredDirs;
        setExplorerOpenDirs(restoredDirs);
        setTabs(merged);

        setSavedContent((prev) => {
          const next: Record<string, string> = {};
          for (const [key, value] of Object.entries(prev)) {
            if (mergedPaths.has(key)) next[key] = value;
          }
          for (const [key, value] of Object.entries(resolved.savedContent)) {
            if (next[key] === undefined) next[key] = value;
          }
          return next;
        });
        setLiveContent((prev) => {
          const next: Record<string, string> = {};
          for (const [key, value] of Object.entries(prev)) {
            if (mergedPaths.has(key)) next[key] = value;
          }
          for (const [key, value] of Object.entries(resolved.liveContent)) {
            if (next[key] === undefined) next[key] = value;
          }
          liveContentRef.current = next;
          return next;
        });
        setActivePath((current) => {
          if (current && mergedPaths.has(current)) return current;
          if (typeof restored.activePath === "string" && mergedPaths.has(restored.activePath)) {
            return restored.activePath;
          }
          return merged[0]?.path ?? null;
        });
      } catch (error) {
        console.warn("Failed to restore workspace state", error);
      } finally {
        // Even if restoring failed, allow persistence for this root so the
        // user's next toggle is saved instead of being blocked forever.
        if (!cancelled && token === hydrationTokenRef.current) {
          hydratedWorkspacePathRef.current = rootPath;
          setHydratedWorkspacePath(rootPath);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workspaceRoot?.path, refreshProjects]);

  const handleExplorerOpenDirsChange = useCallback(
    (nextOpenDirs: string[]) => {
      explorerOpenDirsRef.current = nextOpenDirs;
      setExplorerOpenDirs(nextOpenDirs);
      // Persist folder expansion immediately (still serialized in persistence)
      // so closing or switching workspaces right after a toggle cannot lose it.
      void persistWorkspaceState({ openDirs: nextOpenDirs });
    },
    [persistWorkspaceState],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the callback reads refs; these deps are the trigger for the debounced persist
  useEffect(() => {
    if (workspacePersistTimerRef.current) clearTimeout(workspacePersistTimerRef.current);
    workspacePersistTimerRef.current = setTimeout(() => {
      workspacePersistTimerRef.current = null;
      void persistWorkspaceState();
    }, 300);
    return () => {
      if (workspacePersistTimerRef.current) clearTimeout(workspacePersistTimerRef.current);
    };
  }, [tabs, activePath, workspaceRoot, hydratedWorkspacePath, persistWorkspaceState]);

  // Cursor/scroll moved in a tab's editor: remember it for that path and let
  // the debounced save above (or this slower net) write it out.
  const handleViewStateChange = useCallback(
    (path: string, state: EditorViewState) => {
      editorStateRef.current[path] = state;
      if (viewStatePersistTimerRef.current !== null) return;
      viewStatePersistTimerRef.current = setTimeout(() => {
        viewStatePersistTimerRef.current = null;
        void persistWorkspaceState();
      }, VIEW_STATE_PERSIST_DEBOUNCE_MS);
    },
    [persistWorkspaceState],
  );

  const getInitialViewState = useCallback((path: string) => editorStateRef.current[path], []);

  useEffect(
    () => () => {
      if (viewStatePersistTimerRef.current !== null) {
        clearTimeout(viewStatePersistTimerRef.current);
      }
    },
    [],
  );

  // Keep open, unmodified tabs in sync with files changed outside the editor
  // (git checkout, another editor, a script). Dirty tabs are never clobbered.
  const reloadTabFromDisk = useCallback(async (path: string) => {
    const tab = tabsRef.current.find((t) => t.path === path);
    if (!tab) return;
    const disk = await readDiskFile(path);
    if (!disk) return;
    if (!isTextCategory(disk.category)) return;
    if (!tabsRef.current.some((t) => t.path === path)) return;

    const modelValue = editorRefs.current?.[path]?.getModel()?.getValue();
    const baseline = savedContentRef.current[path];
    if (modelValue !== undefined && baseline !== undefined && modelValue !== baseline) {
      // The user has unsaved changes in this buffer - leave it alone.
      return;
    }

    const current = tabsRef.current.find((t) => t.path === path)?.content;
    if (current === disk.content) return;

    savedContentRef.current = { ...savedContentRef.current, [path]: disk.content };
    setSavedContent((prev) => ({ ...prev, [path]: disk.content }));
    setLiveContent((prev) => {
      const next = { ...prev, [path]: disk.content };
      liveContentRef.current = next;
      return next;
    });
    setTabs((prev) =>
      prev.map((t) =>
        t.path === path ? { ...t, category: disk.category, content: disk.content } : t,
      ),
    );
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pending = new Set<string>();
    const reloading = new Set<string>();

    const runPending = () => {
      timer = null;
      const paths = Array.from(pending);
      pending.clear();
      for (const path of paths) {
        if (reloading.has(path)) continue;
        reloading.add(path);
        void reloadTabFromDisk(path).finally(() => reloading.delete(path));
      }
    };

    const unsubscribe = EventsOn("workspace-changed", (data) => {
      const payload = (data ?? {}) as { type?: string; path?: string };
      if (typeof payload.path !== "string") return;
      pending.add(payload.path);
      if (timer) clearTimeout(timer);
      timer = setTimeout(runPending, 120);
    });

    return () => {
      if (unsubscribe) unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [reloadTabFromDisk]);

  // The backend holds a close request while dirty files exist and asks us to
  // confirm (Wails webviews do not reliably fire `beforeunload`). It only
  // knows the count because we report it here.
  useEffect(() => {
    void SetUnsavedCount(tab.dirtyCount).catch(() => undefined);
  }, [tab.dirtyCount]);

  useEffect(() => {
    const unsubscribe = EventsOn("mervcode:close-requested", (payload) => {
      const id = typeof payload === "number" ? payload : Number(payload);
      // Tells the backend the dialog is on screen, which cancels its
      // quit-if-silent fallback (closeguard.go).
      void AcknowledgeCloseRequest(Number.isFinite(id) ? id : 0).catch(() => undefined);
      setPendingCloseCount(tab.dirtyCount);
    });
    return () => {
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [tab.dirtyCount]);

  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (tabsRef.current.some((t) => isDirty(t.path))) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    const flush = () => {
      void persistWorkspaceState();
      disposeAllConnections();
      void StopLSPBridge().catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [persistWorkspaceState]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;

      // Ctrl+S is owned here and nowhere else: registered in the capture
      // phase so it runs before Monaco's keybinding service and `stopPropagation`
      // prevents the editor's own action from writing the same file twice.
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        void saveCurrentFile().catch((err) => {
          console.error("[save] Ctrl+S failed:", err);
        });
        return;
      }

      if (settingsOpen) {
        if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === ",")) {
          e.preventDefault();
          setSettingsOpen(false);
        }
        return;
      }

      if (!mod) return;

      // Other shortcuts should not steal native editing keys from inputs.
      if (isTypingTarget(e.target) && !isInsideMonacoEditor(e.target)) return;

      if (e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key.toLowerCase() === "w") {
        e.preventDefault();
        if (activePathRef.current) tab.closeTab(activePathRef.current);
      } else if (e.key === "`") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (e.key === "Tab") {
        e.preventDefault();
        tab.cycleTab(e.shiftKey ? -1 : 1);
      } else if (e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setDevToolsOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [saveCurrentFile, settingsOpen, tab.closeTab, tab.cycleTab]);

  const handleWorkspaceRootChange = useCallback(
    (root: WorkspaceRoot | null) => {
      const previousRoot = workspaceRootRef.current;
      const sameRoot = root !== null && previousRoot?.path === root.path;
      if (previousRoot && !sameRoot && hydratedWorkspacePathRef.current === previousRoot.path) {
        // Flush the outgoing project with its latest folder state; keep
        // last-root handling with the explorer's open/close logic.
        void persistWorkspaceState({ updateLastRoot: false });
      }
      workspaceRootRef.current = root;
      setWorkspaceRoot(root);
      setRevealRequest(null);
      if (!root) {
        explorerOpenDirsRef.current = [];
        setExplorerOpenDirs([]);
        hydratedWorkspacePathRef.current = null;
        setHydratedWorkspacePath(null);
        workspaceHydrationRootRef.current = null;
        hydrationTokenRef.current += 1;
        return;
      }
      if (sameRoot) return;
      // Opened outside the picker (the explorer's own Open Folder, recents):
      // work out what kind of project it is from its marker files.
      if (!typeChosenRef.current) {
        void DetectProjectType(root.path)
          .then((detected) => {
            setProjectType(normalizeProjectTypeId(detected));
            if (detected) void SetProjectType(root.path, detected).catch(() => {});
          })
          .catch(() => {});
      }
      typeChosenRef.current = false;
      // Per-file cursor state belongs to a workspace; never carry it across.
      editorStateRef.current = {};
      explorerOpenDirsRef.current = [];
      setExplorerOpenDirs([]);
      hydratedWorkspacePathRef.current = null;
      setHydratedWorkspacePath(null);
      workspaceHydrationRootRef.current = null;
    },
    [persistWorkspaceState],
  );

  const openFolder = useCallback(() => {
    // The folder picker is owned by the Explorer panel, so make sure it is
    // mounted (sidebar visible, Explorer active) before raising the request.
    setActiveTab("explorer");
    setSidebarCollapsed(false);
    setOpenFolderRequest((n) => n + 1);
  }, []);

  const consumeOpenFolderRequest = useCallback(() => {
    setOpenFolderRequest(0);
  }, []);

  const openProject = useCallback((rootPath: string, type?: string) => {
    setPicker({ open: false, mode: "list" });
    // Hold the window back until the explorer has read the folder, so it does
    // not flash for a frame between the click and the workspace appearing.
    setRootLoading(true);
    typeChosenRef.current = type !== undefined;
    if (type !== undefined) setProjectType(normalizeProjectTypeId(type));
    // The explorer only exists while its tab is showing, and it is what reads
    // the folder - so switch to it before asking.
    setActiveTab("explorer");
    setSidebarCollapsed(false);
    setOpenRootRequest((prev) => ({ path: rootPath, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const createProject = useCallback(
    async (type: ProjectTypeId, name: string, parentDir: string) => {
      const summary = await CreateProject(type, name, parentDir);
      await refreshProjects();
      openProject(summary.rootPath, summary.type);
    },
    [openProject, refreshProjects],
  );

  const openFolderAsProject = useCallback(async () => {
    const dir = await FolderDialog().catch(() => "");
    if (!dir) return;
    const detected = await DetectProjectType(dir).catch(() => "");
    openProject(dir, detected || undefined);
  }, [openProject]);

  const exitProject = useCallback(() => {
    // Show the window immediately, and do the teardown here rather than waiting
    // for the explorer: the Projects tab is the one you click this from, and
    // the explorer is not mounted while another sidebar tab is showing.
    setPicker({ open: true, mode: "list" });
    saveLastRootPath(null);
    void StopWatcher().catch(() => undefined);
    handleWorkspaceRootChange(null);
    // An explorer that *is* mounted clears its own tree from this.
    setCloseProjectRequest((n) => n + 1);
    refreshProjects();
  }, [handleWorkspaceRootChange, refreshProjects]);

  const handleCloseProjectHandled = useCallback(() => setCloseProjectRequest(0), []);

  const changeProjectType = useCallback((type: ProjectTypeId) => {
    setProjectType(type);
    const root = workspaceRootRef.current;
    if (root) void SetProjectType(root.path, type === "generic" ? "" : type).catch(() => {});
  }, []);

  // The activity bar only offers the panel that belongs to this project's
  // type; a tab left over from another project falls back to the explorer.
  useEffect(() => {
    if (!sideBarTabsFor(projectType).some((tab) => tab.id === activeTabRef.current)) {
      setActiveTab("explorer");
    }
  }, [projectType]);

  const handleOpenSourceControl = useCallback(() => {
    setActiveTab("source-control");
    setSidebarCollapsed(false);
  }, []);

  const handleActivateTab = useCallback(
    (id: string) => {
      if (sidebarCollapsed && id === activeTab) {
        setSidebarCollapsed(false);
      } else if (id === activeTab) {
        setSidebarCollapsed((v) => !v);
      } else {
        setActiveTab(id);
        setSidebarCollapsed(false);
      }
    },
    [activeTab, sidebarCollapsed],
  );

  const getTabContent = useCallback((path: string) => liveContentRef.current[path], []);

  // The live buffer ref is updated synchronously on every keystroke (saves
  // and snapshots read it), but the React state that drives the dirty dots
  // only needs to refresh at most once per 100ms. Publishing every keystroke
  // re-rendered the whole workbench (status bar, title bar, activity bar).
  useEffect(
    () => () => {
      if (liveFlushTimerRef.current) clearTimeout(liveFlushTimerRef.current);
    },
    [],
  );

  const handleChange = useCallback((path: string, content: string) => {
    // Keep the ref current synchronously so save/menu actions never read
    // stale or missing content (the ref is the save source of truth).
    liveContentRef.current = { ...liveContentRef.current, [path]: content };
    if (liveFlushTimerRef.current !== null) return;
    liveFlushTimerRef.current = setTimeout(() => {
      liveFlushTimerRef.current = null;
      // The state copy only feeds the dirty dots and the unsaved count, so
      // publish it when the set of dirty tabs changes - not on every
      // keystroke. Publishing per burst re-rendered the status bar, title bar
      // and activity bar ten times a second while typing.
      const live = liveContentRef.current;
      const saved = savedContentRef.current;
      let signature = "";
      for (const tab of tabsRef.current) {
        const buffer = live[tab.path];
        const baseline = saved[tab.path];
        if (typeof buffer === "string" && typeof baseline === "string" && buffer !== baseline) {
          signature += `${tab.path}\u0000`;
        }
      }
      if (signature === publishedDirtyRef.current) return;
      publishedDirtyRef.current = signature;
      setLiveContent({ ...live });
    }, 100);
  }, []);

  // Keep the dirty-set signature in step with whatever state was actually
  // published (save, workspace restore, tab close all write liveContent
  // directly). Without this a save would leave the signature claiming the tab
  // is still dirty, and the next keystroke would be swallowed as a no-op.
  useEffect(() => {
    let signature = "";
    for (const tab of tabs) {
      const buffer = liveContent[tab.path];
      const baseline = savedContent[tab.path];
      if (typeof buffer === "string" && typeof baseline === "string" && buffer !== baseline) {
        signature += `${tab.path}\u0000`;
      }
    }
    publishedDirtyRef.current = signature;
  }, [tabs, savedContent, liveContent]);

  const handleSave = useCallback(
    (path: string, content: string) => saveByPathRef.current(path, content),
    [],
  );

  const handleEditorReady = useCallback(
    (path: string, editor: monaco.editor.IStandaloneCodeEditor) => {
      editorRefs.current[path] = editor;
    },
    [],
  );

  const handleToggleMaximized = useCallback(() => {
    setPanelMaximized((v) => !v);
  }, []);

  const handleCloseTerminal = useCallback(() => {
    setTerminalOpen(false);
  }, []);

  const shellCommands = useMemo(
    () =>
      buildShellCommands({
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
        saveActiveFile: async () => {
          await saveCurrentFile();
        },
        closeTab: tab.closeTab,
        closeAllTabs: tab.closeAllTabs,
        openSettings,
        openFolder,
        toggleDevTools,
      }),
    [
      tabs,
      activePath,
      sidebarCollapsed,
      terminalOpen,
      theme,
      toggleTheme,
      saveCurrentFile,
      tab.closeTab,
      tab.closeAllTabs,
      openSettings,
      openFolder,
      toggleDevTools,
    ],
  );

  const bottomPanelMaxHeight = Math.max(120, viewport.height - 140);
  const clampedBottomPanelHeight = Math.min(
    Math.max(settings.terminalHeight ?? DEFAULT_TERMINAL_HEIGHT, 120),
    bottomPanelMaxHeight,
  );
  const clampedSidebarWidth = Math.min(
    Math.max(sidebarWidth, 200),
    Math.max(200, viewport.width - 320),
  );

  const handleBottomPanelSizeChange = useCallback(
    (size: number) => {
      updateSettings({ terminalHeight: Math.round(size) });
    },
    [updateSettings],
  );

  const handleSidebarSizeChange = useCallback((size: number) => {
    setSidebarWidth(Math.round(size));
  }, []);

  const statusFileType = tab.activeFile ? detectLang(tab.activeFile.name) : "txt";

  // Changes only when the set of dirty tabs changes, so the memoized editor
  // column can update its dirty dots without re-rendering on every keystroke.
  const dirtyKey = useMemo(() => {
    const dirtyPaths: string[] = [];
    for (const tab of tabs) {
      const saved = savedContent[tab.path];
      const live = liveContent[tab.path];
      if (typeof saved === "string" && typeof live === "string" && saved !== live) {
        dirtyPaths.push(tab.path);
      }
    }
    return dirtyPaths.join("\u0000");
  }, [tabs, savedContent, liveContent]);

  const projectsApi = useMemo<ProjectsSidebarApi>(
    () => ({
      current: workspaceRoot
        ? {
            rootPath: workspaceRoot.path,
            name: workspaceRoot.name || projectNameFromPath(workspaceRoot.path),
            type: projectType,
          }
        : null,
      recent: projects,
      onNewProject: () => setPicker({ open: true, mode: "create" }),
      onOpenFolder: () => void openFolderAsProject(),
      onSwitchProject: () => setPicker({ open: true, mode: "list" }),
      onExitProject: exitProject,
      onChangeType: changeProjectType,
      onOpenProject: (rootPath: string) => {
        const known = projects.find((project) => project.rootPath === rootPath);
        // A stored type wins; a plain folder gets detected again on open.
        const type = known && known.type !== "generic" ? known.type : undefined;
        openProject(rootPath, type);
      },
    }),
    [
      workspaceRoot,
      projectType,
      projects,
      openFolderAsProject,
      exitProject,
      changeProjectType,
      openProject,
    ],
  );

  // No project open - first launch, or after "Exit project" - or raised from
  // the sidebar: the project window is up. While a saved workspace is still
  // being read it waits, so it never flashes over a restoring workspace.
  //
  // It is drawn *over* the workbench, not instead of it: the explorer has to
  // stay mounted to consume an open-folder request (that is what makes the
  // recent list and "create" work from the window) and to close the folder on
  // "Exit project".
  const showPicker = shouldShowPicker({
    pickerOpen: picker.open,
    hasWorkspace: workspaceRoot !== null,
    rootLoading,
  });

  return (
    <>
      <div className={panelMaximized ? "merv-workbench-root" : "merv-workbench-root"}>
        <WorkbenchShell
          activityBar={
            <ActivityBar
              activeTab={activeTab}
              onTabChange={handleActivateTab}
              onOpenSettings={openSettings}
              projectType={projectType}
            />
          }
          titleBar={
            <WorkbenchTitleBar
              activeFile={tab.activeFile}
              rootPath={workspaceRoot?.path ?? null}
              sidebarCollapsed={sidebarCollapsed}
              terminalOpen={terminalOpen}
              commands={shellCommands}
              onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
              onToggleTerminal={() => setTerminalOpen((v) => !v)}
              onOpenCommandPalette={() => setPaletteOpen(true)}
            />
          }
          primarySideBar={
            sidebarCollapsed ? undefined : (
              <ResizablePane
                side="left"
                size={clampedSidebarWidth}
                min={200}
                max={Math.max(200, viewport.width - 320)}
                onSizeChange={handleSidebarSizeChange}
                onReset={() => handleSidebarSizeChange(260)}
                label="Sidebar"
                className="merv-sidebar-pane"
              >
                <Sidebar
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                  activeFile={tab.activeFile}
                  workspaceRoot={workspaceRoot}
                  setWorkspaceRoot={handleWorkspaceRootChange}
                  openDirs={explorerOpenDirs}
                  onOpenDirsChange={handleExplorerOpenDirsChange}
                  openFile={openFile}
                  openPathByString={openPathByString}
                  revealRequest={revealRequest}
                  openFolderRequest={openFolderRequest}
                  onOpenFolderRequestHandled={consumeOpenFolderRequest}
                  openRootRequest={openRootRequest}
                  closeProjectRequest={closeProjectRequest}
                  onCloseProjectHandled={handleCloseProjectHandled}
                  onRootLoadingChange={setRootLoading}
                  projects={projectsApi}
                />
              </ResizablePane>
            )
          }
          panel={
            <ResizablePane
              side="bottom"
              size={clampedBottomPanelHeight}
              min={120}
              max={bottomPanelMaxHeight}
              onSizeChange={handleBottomPanelSizeChange}
              onReset={() => handleBottomPanelSizeChange(DEFAULT_TERMINAL_HEIGHT)}
              label="Terminal panel"
              maximized={panelMaximized}
              className={terminalOpen ? "" : "merv-panel-hidden"}
            >
              <TerminalPanel
                visible={terminalOpen}
                fillContainer
                maximized={panelMaximized}
                onToggleMaximized={handleToggleMaximized}
                onClosePanel={handleCloseTerminal}
                defaultShell={settings.defaultShell}
                fontSize={settings.terminalFontSize}
                fontFamily={settings.terminalFontFamily}
                cursorStyle={settings.terminalCursorStyle}
                cursorWidth={settings.terminalCursorWidth}
                cursorBlink={settings.terminalCursorBlink}
                lineHeight={settings.terminalLineHeight}
                letterSpacing={settings.terminalLetterSpacing}
                smoothScroll={settings.terminalSmoothScroll}
                minimumContrast={settings.terminalMinimumContrast}
                scrollback={settings.terminalScrollback}
                configuredHeight={settings.terminalHeight}
              />
            </ResizablePane>
          }
          {...(settings.showStatusBar
            ? {
                statusBar: (
                  <StatusBar
                    fileType={statusFileType}
                    line={cursor.line}
                    column={cursor.column}
                    unsavedCount={tab.dirtyCount}
                    rootPath={workspaceRoot?.path ?? null}
                    onOpenSourceControl={handleOpenSourceControl}
                  />
                ),
              }
            : {})}
          className={panelMaximized ? "merv-panel-maximized" : ""}
        >
          <EditorArea
            tabs={tabs}
            activePath={activePath}
            setActivePath={setActivePath}
            language={tab.activeFile ? detectLang(tab.activeFile.name) : "plaintext"}
            settings={settings}
            setCursor={setCursor}
            activeFile={tab.activeFile}
            isDirty={isDirty}
            closeTab={tab.closeTab}
            closeOthers={tab.closeOthers}
            closeTabsToRight={tab.closeTabsToRight}
            closeAllTabs={tab.closeAllTabs}
            copyTabPath={tab.copyTabPath}
            revealTabInExplorer={tab.revealTabInExplorer}
            onReorderTabs={tab.reorderTabsByPath}
            onEditorReady={handleEditorReady}
            onChange={handleChange}
            onSave={handleSave}
            getTabContent={getTabContent}
            dirtyKey={dirtyKey}
            onOpenFolder={openFolder}
            rootPath={workspaceRoot?.path}
            getInitialViewState={getInitialViewState}
            onViewStateChange={handleViewStateChange}
            restoring={workspaceRoot !== null && hydratedWorkspacePath !== workspaceRoot.path}
          />
        </WorkbenchShell>
      </div>

      {showPicker && (
        <div className="fixed inset-0 z-[60]">
          <ProjectPicker
            projects={projects}
            initialMode={picker.mode}
            // Raised over an open project: Escape, an outside click or the
            // close button go back to the workbench. With no project open the
            // window *is* the app, so there is nothing to dismiss to.
            onDismiss={workspaceRoot ? () => setPicker({ open: false, mode: "list" }) : undefined}
            onOpenProject={openProject}
            onCreateProject={createProject}
          />
        </div>
      )}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={shellCommands}
      />
      <LspInspector open={devToolsOpen} onClose={() => setDevToolsOpen(false)} />
      {settingsOpen && (
        <div className="fixed inset-0 z-[70]">
          <SettingsPanel
            settings={settings}
            onSettingsChange={updateSettings}
            onSettingsReset={resetSettings}
            hasWorkspaceOverrides={hasWorkspaceOverrides}
            workspaceRoot={workspaceRoot?.path ?? null}
            onSettingsImported={reload}
            onClose={() => setSettingsOpen(false)}
          />
        </div>
      )}
      <DiscardChangesDialog
        pending={tab.pendingDiscard}
        onCancel={tab.cancelPendingDiscard}
        onConfirm={tab.confirmPendingDiscard}
      />
      <CloseConfirmDialog
        unsavedCount={pendingCloseCount}
        onCancel={() => setPendingCloseCount(null)}
        onDiscard={() => {
          setPendingCloseCount(null);
          void DiscardAndClose().catch(() => undefined);
        }}
      />
    </>
  );
}
