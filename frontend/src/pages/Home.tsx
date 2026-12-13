import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as monaco from "monaco-editor";

// Components
import Header from "../components/editor/Header";
import Sidebar from "../components/editor/Sidebar";
import EditorArea from "../components/editor/EditorArea";
import StatusBar from "../components/editor/StatusBar";
import LspInspector from "../components/editor/LspInspector";

// Hooks
import useTabManager from "../hooks/useTabManager";
import useFileOps from "../hooks/useFileOps";
import { useEditorSettings } from "../hooks/useEditorSettings";

// Utilities
import { StopLSPBridge } from "../../wailsjs/go/main/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { detectLang } from "../editor/detectLang.js";
import { disposeAllConnections } from "../editor/lsp/connectionRegistry";
import {
  loadLastRootPath,
  loadProjectState,
  projectNameFromPath,
  saveProjectState,
} from "../lib/persistence.js";
import type { FileTab, WorkspaceRoot } from "../types";

// Elements where the user is actively typing plain text (rename dialogs,
// the search box, settings fields, the terminal's hidden textarea, ...).
// Native text editing there (e.g. Ctrl+Backspace to delete a word) should
// never be hijacked by a MervCode shortcut that happens to reuse the same
// combination.
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

function isInsideMonacoEditor(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(".monaco-editor") !== null;
}

// How often live editor text is pushed into React state (see
// handleLiveContentChange). Short enough that the dirty indicator and
// workspace persistence still feel immediate.
const LIVE_CONTENT_FLUSH_MS = 150;

// How long the app waits after the last relevant change before writing tabs
// and their contents to the workspace registry. Each write serializes every
// open tab through Wails, so a longer debounce avoids doing it after every
// typing burst.
const WORKSPACE_PERSIST_DEBOUNCE_MS = 800;

export default function Home() {
  const [activeTab, setActiveTab] = useState("explorer");
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(true);
  // Seeded synchronously from localStorage (not left null until
  // ExplorerPanel's async ReadDir/loadRoot round-trip resolves) so that
  // tabs restored on this same mount never open their LSP connection
  // before the real workspace root is known. ExplorerPanel reads the same
  // persisted rootPath independently to populate its own file tree and
  // will call setWorkspaceRoot again once that completes, confirming/
  // refreshing this value - it never regresses it to null.
  const [workspaceRoot, setWorkspaceRoot] = useState<WorkspaceRoot | null>(
    () => {
      const rootPath = loadLastRootPath();
      if (!rootPath) return null;
      return { path: rootPath, name: projectNameFromPath(rootPath) };
    },
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [devToolsOpen, setDevToolsOpen] = useState(false);
  const { settings, updateSettings, resetSettings } = useEditorSettings();

  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState<Record<string, string>>({});
  const [liveContent, setLiveContent] = useState<Record<string, string>>({});
  const [explorerOpenDirs, setExplorerOpenDirs] = useState<string[]>([]);
  const [loadedProjectPath, setLoadedProjectPath] = useState<string | null>(null);
  const editorRefs = useRef<
    Record<string, monaco.editor.IStandaloneCodeEditor>
  >({});
  const workspaceRootRef = useRef<WorkspaceRoot | null>(null);
  const tabsRef = useRef<FileTab[]>([]);
  const activePathRef = useRef<string | null>(null);
  const liveContentRef = useRef<Record<string, string>>({});
  // Keystrokes are coalesced before they reach React state: a per-keystroke
  // setLiveContent re-rendered the whole shell (Explorer tree, tab strip,
  // every hidden tab), which showed up as input lag in large projects.
  // The ref is updated immediately so saves and persistence never lag.
  const liveContentPendingRef = useRef<Record<string, string>>({});
  const liveContentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const hasPendingLiveRef = useRef(false);
  const explorerOpenDirsRef = useRef<string[]>([]);
  const loadedProjectPathRef = useRef<string | null>(null);

  workspaceRootRef.current = workspaceRoot;
  tabsRef.current = tabs;
  activePathRef.current = activePath;
  if (!hasPendingLiveRef.current) {
    liveContentRef.current = liveContent;
  }
  explorerOpenDirsRef.current = explorerOpenDirs;
  loadedProjectPathRef.current = loadedProjectPath;

  const resetLiveContentFlush = useCallback(() => {
    if (liveContentTimerRef.current) {
      clearTimeout(liveContentTimerRef.current);
      liveContentTimerRef.current = null;
    }
    liveContentPendingRef.current = {};
    hasPendingLiveRef.current = false;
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
    setActiveTab,
  });

  const { openFile, openPathByString, saveActiveFile, saveByPath } = useFileOps(
    {
      tabs,
      setTabs,
      activePath,
      setActivePath,
      setSavedContent,
      setLiveContent,
      liveContent,
      getLiveContent: () => liveContentRef.current,
      editorRefs,
    },
  );

  // Ctrl/Cmd+Click on an import path or file link in the editor (see
  // editor/monaco/linkProvider.ts) dispatches this instead of calling
  // openPathByString directly, so the Monaco layer never needs to know
  // about the tab-management React tree above it.
  useEffect(() => {
    function handleOpenFile(e: Event) {
      const { path, line } = (e as CustomEvent<{ path: string; line?: number }>)
        .detail;
      if (path) openPathByString(path, line);
    }
    window.addEventListener("mervcode:open-file", handleOpenFile);
    return () =>
      window.removeEventListener("mervcode:open-file", handleOpenFile);
  }, [openPathByString]);

  const language = useMemo(() => {
    if (!tab.activeFile) return "plaintext";
    return detectLang(tab.activeFile.name);
  }, [tab.activeFile]);

  // Restore the active project's own editor/tree state whenever the workspace
  // root changes. Tabs are scoped by project, so a new folder never inherits
  // the previous folder's open files.
  useEffect(() => {
    const rootPath = workspaceRoot?.path;
    if (!rootPath) {
      resetLiveContentFlush();
      setTabs([]);
      setActivePath(null);
      setSavedContent({});
      setLiveContent({});
      setExplorerOpenDirs([]);
      editorRefs.current = {};
      setLoadedProjectPath(null);
      return;
    }

    let cancelled = false;
    resetLiveContentFlush();
    setLoadedProjectPath(null);
    setTabs([]);
    setActivePath(null);
    setSavedContent({});
    setLiveContent({});
    setExplorerOpenDirs([]);
    editorRefs.current = {};

    loadProjectState(rootPath)
      .then((state) => {
        if (cancelled) return;
        const restoredTabs = state.tabs ?? [];
        const restoredSaved: Record<string, string> = {};
        restoredTabs.forEach((tab) => {
          if (typeof tab.content === "string") restoredSaved[tab.path] = tab.content;
        });
        const restoredActivePath =
          state.activePath && restoredTabs.some((tab) => tab.path === state.activePath)
            ? state.activePath
            : restoredTabs[0]?.path ?? null;

        setTabs(restoredTabs);
        setActivePath(restoredActivePath);
        setSavedContent(restoredSaved);
        setLiveContent(restoredSaved);
        setExplorerOpenDirs(state.openDirs ?? []);
        setLoadedProjectPath(rootPath);
      })
      .catch((error) => {
        console.warn("Failed to load project workspace state", error);
        if (!cancelled) setLoadedProjectPath(rootPath);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceRoot?.path, resetLiveContentFlush]);

  // Persist the active project's tabs and Explorer expansion state into the
  // repo-local workspace registry.
  useEffect(() => {
    const rootPath = workspaceRoot?.path;
    if (!rootPath || loadedProjectPath !== rootPath) return;

    const timer = setTimeout(() => {
      void persistCurrentProjectState();
    }, WORKSPACE_PERSIST_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [workspaceRoot, loadedProjectPath, activePath, tabs, liveContent, explorerOpenDirs]);

  // Warn before closing with unsaved changes
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (tab.dirtyCount > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [tab.dirtyCount]);

  // Ctrl+MouseWheel zoom (Monaco's `mouseWheelZoom` option) changes a
  // process-wide `EditorZoom` multiplier, not the `fontSize` setting -
  // Monaco applies it on top of whatever fontSize each editor already has.
  // Left alone, the Settings panel's Font Size slider would drift out of
  // sync with what's actually on screen, and the zoom itself is never
  // persisted (reverts on restart). Fold it into the real setting instead:
  // whenever the zoom level changes, read the effective font size Monaco
  // just computed, save it as the new `fontSize`, then reset the zoom
  // level back to neutral so it never double-applies on top of itself.
  const applyingZoomRef = useRef(false);
  useEffect(() => {
    const disposable = monaco.editor.EditorZoom.onDidChangeZoomLevel(() => {
      if (applyingZoomRef.current) return;
      if (monaco.editor.EditorZoom.getZoomLevel() === 0) return;

      const activeEditor = Object.values(editorRefs.current)[0];
      if (!activeEditor) return;

      const fontInfo = activeEditor.getOption(
        monaco.editor.EditorOption.fontInfo,
      );
      const newFontSize = Math.round(fontInfo.fontSize);

      applyingZoomRef.current = true;
      monaco.editor.EditorZoom.setZoomLevel(0);
      applyingZoomRef.current = false;

      updateSettings({ fontSize: newFontSize });
    });
    return () => disposable.dispose();
  }, [updateSettings]);

  // Keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const meta = e.ctrlKey || e.metaKey;
      if (!meta) return;

      // Save must work everywhere, exactly like VS Code's Ctrl+S - even if
      // focus is in the sidebar, the search box, or a rename field, not
      // just while the Monaco editor itself is focused. Route through the
      // active editor's own registered save action when one exists so
      // format-on-save still applies; fall back to a plain save otherwise
      // (e.g. a non-editor tab, or no editor instance mounted yet).
      if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const activeEditor = activePath ? editorRefs.current[activePath] : undefined;
        const saveAction = activeEditor?.getAction("merv-save-file");
        if (saveAction) {
          void saveAction.run();
        } else if (tab.activeFile) {
          void saveActiveFile(tab.activeFile);
        }
        return;
      }

      // Every other MervCode shortcut below repurposes a combination a
      // plain text input would otherwise use for native editing (Ctrl+W,
      // Ctrl+`, Ctrl+B, Ctrl+Tab, ...). Leave those alone while the user is
      // actually typing somewhere other than the code editor itself (a
      // rename dialog, the search box, a settings field, the terminal) so
      // MervCode never steals a keystroke mid-edit.
      if (isTypingTarget(e.target) && !isInsideMonacoEditor(e.target)) return;

      if (e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key.toLowerCase() === "w" && activePath) {
        e.preventDefault();
        tab.closeTab(activePath);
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
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activePath, tabs, tab, saveActiveFile, setTerminalOpen]);

  // The Android panel requests a device shell; reveal the terminal so the new
  // tab is visible. TerminalPanel owns the tab and the actual PTY start.
  useEffect(() => {
    const openTerminal = () => setTerminalOpen(true);
    window.addEventListener("mervcode:terminal:open", openTerminal);
    return () =>
      window.removeEventListener("mervcode:terminal:open", openTerminal);
  }, [setTerminalOpen]);

  // Listen for backend toolchain events
  useEffect(() => {
    const unsubs: (() => void)[] = [];
    unsubs.push(
      EventsOn("toolchain:languageMissing", (data: any) => {
        console.log("Toolchain: language missing", data);
      }),
    );
    unsubs.push(
      EventsOn("toolchain:toolsMissing", (data: any) => {
        console.log("Toolchain: tools missing", data);
      }),
    );
    unsubs.push(
      EventsOn("toolchain:installProgress", (data: any) => {
        console.log(`Toolchain: ${data.message}`);
      }),
    );
    return () => unsubs.forEach((fn) => fn());
  }, []);

  useEffect(() => {
    function disposeLanguageSessions() {
      void persistCurrentProjectState();
      disposeAllConnections();
      void StopLSPBridge().catch((err) => {
        console.warn("[lsp] bridge shutdown during page unload failed:", err);
      });
    }

    window.addEventListener("pagehide", disposeLanguageSessions);
    return () => {
      window.removeEventListener("pagehide", disposeLanguageSessions);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (liveContentTimerRef.current) {
        clearTimeout(liveContentTimerRef.current);
        liveContentTimerRef.current = null;
      }
    };
  }, []);

  function handleLiveContentChange(path: string, content: string) {
    // Always current for saves/persistence; React state follows at a bounded
    // rate so typing does not reconcile the entire IDE tree per keystroke.
    liveContentRef.current = { ...liveContentRef.current, [path]: content };
    liveContentPendingRef.current = {
      ...liveContentPendingRef.current,
      [path]: content,
    };
    hasPendingLiveRef.current = true;
    if (liveContentTimerRef.current) return;

    liveContentTimerRef.current = setTimeout(() => {
      liveContentTimerRef.current = null;
      const pending = liveContentPendingRef.current;
      liveContentPendingRef.current = {};
      hasPendingLiveRef.current = false;
      setLiveContent((prev) => ({ ...prev, ...pending }));
    }, LIVE_CONTENT_FLUSH_MS);
  }

  async function persistCurrentProjectState() {
    const root = workspaceRootRef.current;
    if (!root || loadedProjectPathRef.current !== root.path) return;

    const currentLiveContent = liveContentRef.current;
    const tabsForSave = tabsRef.current.map((tab) => ({
      ...tab,
      content: currentLiveContent[tab.path] ?? tab.content ?? "",
    }));

    const state = {
      rootPath: root.path,
      name: root.name,
      tabs: tabsForSave,
      openDirs: explorerOpenDirsRef.current,
    };
    if (activePathRef.current) {
      Object.assign(state, { activePath: activePathRef.current });
    }

    await saveProjectState(state).catch((error) => {
      console.warn("Failed to save project workspace state", error);
    });
  }

  function handleWorkspaceRootChange(root: WorkspaceRoot | null) {
    void persistCurrentProjectState();
    setWorkspaceRoot(root);
  }

  const startResize = () => {
    setDragging(true);
    const onMove = (e: MouseEvent) => {
      const newWidth = e.clientX - 48;
      if (newWidth >= 160 && newWidth <= 500) setSidebarWidth(newWidth);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  function openSettingsTab() {
    const SETTINGS_PATH = "mervcode://settings";
    if (tabs.some((t) => t.path === SETTINGS_PATH)) {
      setActivePath(SETTINGS_PATH);
    } else {
      const settingsTab: FileTab = {
        name: "Settings",
        path: SETTINGS_PATH,
        isDir: false,
        category: "settings",
      };
      setTabs((prev) => [...prev, settingsTab]);
      setActivePath(SETTINGS_PATH);
    }
  }

  return (
    <div className="w-full h-screen flex flex-col bg-app-surface overflow-hidden select-none">
      {}
      <Header
        terminalOpen={terminalOpen}
        setTerminalOpen={setTerminalOpen}
        sidebarCollapsed={sidebarCollapsed}
        setSidebarCollapsed={setSidebarCollapsed}
        saveActiveFile={() => saveActiveFile(tab.activeFile)}
        activePath={activePath}
        closeTab={tab.closeTab}
        setActiveTab={setActiveTab}
        closeAllTabs={tab.closeAllTabs}
        setActivePath={setActivePath}
        tabs={tabs}
        paletteOpen={paletteOpen}
        setPaletteOpen={setPaletteOpen}
        onOpenSettingsTab={openSettingsTab}
        onToggleDevTools={() => setDevToolsOpen((v) => !v)}
        rootPath={workspaceRoot?.path}
      />
      <LspInspector
        open={devToolsOpen}
        onClose={() => setDevToolsOpen(false)}
      />
      <div className="flex-1 w-full flex min-h-0">
        <Sidebar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          sidebarWidth={sidebarWidth}
          sidebarCollapsed={sidebarCollapsed}
          setSidebarCollapsed={setSidebarCollapsed}
          dragging={dragging}
          startResize={startResize}
          activeFile={tab.activeFile}
          workspaceRoot={workspaceRoot}
          setWorkspaceRoot={handleWorkspaceRootChange}
          openDirs={explorerOpenDirs}
          onOpenDirsChange={setExplorerOpenDirs}
          openFile={openFile}
          openPathByString={openPathByString}
          onOpenSettingsTab={openSettingsTab}
        />

        <EditorArea
          tabs={tabs}
          activePath={activePath}
          setActivePath={setActivePath}
          language={language}
          settings={settings}
          onSettingsChange={updateSettings}
          onSettingsReset={resetSettings}
          rootPath={workspaceRoot?.path}
          cursor={cursor}
          setCursor={setCursor}
          activeFile={tab.activeFile}
          terminalOpen={terminalOpen}
          setTerminalOpen={setTerminalOpen}
          contextMenu={tab.contextMenu}
          setContextMenu={tab.setContextMenu}
          draggedTabPath={tab.draggedTabPath}
          dropTargetPath={tab.dropTargetPath}
          isDirty={tab.isDirty}
          closeTab={tab.closeTab}
          closeOthers={tab.closeOthers}
          closeTabsToRight={tab.closeTabsToRight}
          closeAllTabs={tab.closeAllTabs}
          handleContextMenu={tab.handleContextMenu}
          handleTabDragStart={tab.handleTabDragStart}
          handleTabDragOver={tab.handleTabDragOver}
          handleTabDrop={tab.handleTabDrop}
          handleTabDragEnd={tab.handleTabDragEnd}
          copyTabPath={tab.copyTabPath}
          revealTabInExplorer={tab.revealTabInExplorer}
          onEditorReady={(path, editor) => {
            editorRefs.current[path] = editor;
          }}
          onChange={handleLiveContentChange}
          onSave={(path, content) => saveByPath(path, content)}
          onOpenFolder={() => {
            setSidebarCollapsed(false);
            setActiveTab("explorer");
            window.dispatchEvent(new CustomEvent("mervcode:open-folder"));
          }}
        />
      </div>

      <StatusBar
        fileType={tab.activeFile ? detectLang(tab.activeFile.name) : "txt"}
        line={cursor.line}
        column={cursor.column}
        unsavedCount={tab.dirtyCount}
      />
    </div>
  );
}
