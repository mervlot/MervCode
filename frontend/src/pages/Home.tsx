import type * as monaco from "monaco-editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResizablePane, WorkbenchShell } from "vscode-workbench/react";

import { Quit, StopLSPBridge } from "../../wailsjs/go/main/App";
import ActivityBar from "../components/editor/ActivityBar";
import CommandPalette from "../components/editor/CommandPalette";
import DiscardChangesDialog from "../components/editor/DiscardChangesDialog";
import EditorArea from "../components/editor/EditorArea";
import LspInspector from "../components/editor/LspInspector";
import SettingsPanel from "../components/editor/SettingsPanel";
import Sidebar from "../components/editor/Sidebar";
import StatusBar from "../components/editor/StatusBar";
import TerminalPanel from "../components/editor/TerminalPanel";
import WorkbenchTitleBar from "../components/editor/WorkbenchTitleBar";
import { useTheme } from "../contexts/ThemeContext";
import { detectLang } from "../editor/detectLang.js";
import { disposeAllConnections } from "../editor/lsp/connectionRegistry";
import { useEditorSettings } from "../hooks/useEditorSettings";
import useFileOps from "../hooks/useFileOps";
import useTabManager from "../hooks/useTabManager";
import {
  loadLastRootPath,
  loadProjectState,
  projectNameFromPath,
  saveProjectState,
} from "../lib/persistence.js";
import type { FileTab, WorkspaceRoot } from "../types";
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
  const [workspaceRoot, setWorkspaceRoot] = useState<WorkspaceRoot | null>(null);
  const [explorerOpenDirs, setExplorerOpenDirs] = useState<string[]>([]);
  const [hydratedWorkspacePath, setHydratedWorkspacePath] = useState<string | null>(null);
  const [openFolderRequest, setOpenFolderRequest] = useState(0);
  const [revealRequest, setRevealRequest] = useState<RevealRequest | null>(null);
  const [savedContent, setSavedContent] = useState<Record<string, string>>({});
  const [liveContent, setLiveContent] = useState<Record<string, string>>({});
  const editorRefs = useRef<Record<string, monaco.editor.IStandaloneCodeEditor>>({});
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const liveContentRef = useRef(liveContent);
  const workspacePersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceHydrationRootRef = useRef<string | null>(null);
  const hydratedWorkspacePathRef = useRef<string | null>(null);
  const explorerOpenDirsRef = useRef<string[]>(explorerOpenDirs);
  const tabsRef = useRef(tabs);
  const activePathRef = useRef(activePath);
  const activeTabRef = useRef(activeTab);
  const workspaceRootRef = useRef(workspaceRoot);
  const viewport = useViewport();
  const revealNonceRef = useRef(0);

  const { settings, updateSettings, resetSettings } = useEditorSettings();
  const { theme, toggleTheme } = useTheme();
  const settingsRef = useRef(settings);
  const saveByPathRef = useRef<(path: string, content: string) => Promise<void>>(async () => {});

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
    explorerOpenDirsRef.current = explorerOpenDirs;
  }, [explorerOpenDirs]);
  useEffect(() => {
    liveContentRef.current = liveContent;
  }, [liveContent]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  function openSettings() {
    setSettingsOpen(true);
  }

  function toggleDevTools() {
    setDevToolsOpen((v) => !v);
  }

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

  const { openFile, openPathByString, saveActiveFile, saveByPath } = useFileOps({
    tabs,
    setTabs,
    activePath,
    setActivePath,
    setSavedContent,
    setLiveContent,
    liveContent,
    getLiveContent: () => liveContentRef.current,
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
      console.log(`[save] wrote ${content.length} bytes to ${path}`);
      return;
    }
    await saveActiveFile(tab.activeFile);
  }, [saveActiveFile, tab.activeFile]);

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

  useEffect(() => {
    void (async () => {
      const lastRoot = loadLastRootPath();
      if (lastRoot && !workspaceRootRef.current) {
        handleWorkspaceRootChange({ path: lastRoot, name: projectNameFromPath(lastRoot) });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

    let cancelled = false;
    void (async () => {
      try {
        const restored = await loadProjectState(rootPath);
        if (cancelled || !restored) return;
        const restoredTabs = Array.isArray(restored.tabs) ? restored.tabs : [];
        setTabs(restoredTabs);
        if (typeof restored.activePath === "string") setActivePath(restored.activePath);
        const restoredDirs = Array.isArray(restored.openDirs) ? restored.openDirs : [];
        explorerOpenDirsRef.current = restoredDirs;
        setExplorerOpenDirs(restoredDirs);

        // Seed content baselines so dirty tracking/autosave work for restored tabs.
        const seeded: Record<string, string> = {};
        for (const t of restoredTabs) {
          if (typeof t.content === "string") seeded[t.path] = t.content;
        }
        if (Object.keys(seeded).length > 0) {
          setSavedContent((prev) => ({ ...seeded, ...prev }));
          setLiveContent((prev) => {
            const next = { ...seeded, ...prev };
            liveContentRef.current = next;
            return next;
          });
        }
      } catch (error) {
        console.warn("Failed to restore workspace state", error);
      } finally {
        // Even if restoring failed, allow persistence for this root so the
        // user's next toggle is saved instead of being blocked forever.
        if (!cancelled) {
          hydratedWorkspacePathRef.current = rootPath;
          setHydratedWorkspacePath(rootPath);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workspaceRoot?.path]);

  const handleExplorerOpenDirsChange = useCallback((nextOpenDirs: string[]) => {
    explorerOpenDirsRef.current = nextOpenDirs;
    setExplorerOpenDirs(nextOpenDirs);
    const root = workspaceRootRef.current;
    if (!root || hydratedWorkspacePathRef.current !== root.path) return;
    // Persist folder expansion immediately (still serialized in persistence)
    // so closing or switching workspaces right after a toggle cannot lose it.
    void saveProjectState({
      rootPath: root.path,
      name: root.name || projectNameFromPath(root.path),
      tabs: tabsRef.current,
      openDirs: nextOpenDirs,
      ...(activePathRef.current ? { activePath: activePathRef.current } : {}),
    }).catch((error) => {
      console.warn("Failed to persist workspace state", error);
    });
  }, []);

  useEffect(() => {
    if (workspacePersistTimerRef.current) clearTimeout(workspacePersistTimerRef.current);
    workspacePersistTimerRef.current = setTimeout(() => {
      const root = workspaceRootRef.current;
      if (!root || hydratedWorkspacePathRef.current !== root.path) return;
      void saveProjectState({
        rootPath: root.path,
        name: root.name || projectNameFromPath(root.path),
        tabs: tabsRef.current,
        openDirs: explorerOpenDirsRef.current,
        ...(activePathRef.current ? { activePath: activePathRef.current } : {}),
      }).catch((error) => {
        console.warn("Failed to persist workspace state", error);
      });
    }, 300);
    return () => {
      if (workspacePersistTimerRef.current) clearTimeout(workspacePersistTimerRef.current);
    };
  }, [tabs, activePath, workspaceRoot, hydratedWorkspacePath]);

  useEffect(() => {
    // Keep ref in sync for state updates that didn't come through onChange
    // (file open/restore). onChange also updates the ref synchronously.
    liveContentRef.current = liveContent;
  }, [liveContent]);

  const isDirty = useCallback(
    (path: string) => {
      if (!(path in savedContent) || !(path in liveContent)) return false;
      return savedContent[path] !== liveContent[path];
    },
    [savedContent, liveContent],
  );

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
      const root = workspaceRootRef.current;
      if (root && hydratedWorkspacePathRef.current === root.path) {
        void saveProjectState({
          rootPath: root.path,
          name: root.name || projectNameFromPath(root.path),
          tabs: tabsRef.current,
          openDirs: explorerOpenDirsRef.current,
          ...(activePathRef.current ? { activePath: activePathRef.current } : {}),
        }).catch(() => {});
      }
      disposeAllConnections();
      void StopLSPBridge().catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (settingsOpen) {
        if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === ",")) {
          e.preventDefault();
          setSettingsOpen(false);
        }
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      // Ctrl+S must work everywhere (like VS Code), including non-editor inputs.
      if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const path = activePathRef.current;
        if (!path) return;
        const activeEditor = path ? editorRefs.current[path] : undefined;
        const model = activeEditor?.getModel();
        if (activeEditor && model) {
          void (async () => {
            if (settingsRef.current?.formatOnSave) {
              await activeEditor.getAction("editor.action.formatDocument")?.run();
            }
            const content = activeEditor.getModel()?.getValue() ?? model.getValue();
            await saveByPathRef.current(path, content);
            console.log(`[save] Ctrl+S wrote ${content.length} bytes to ${path}`);
          })().catch((err) => {
            console.error("[save] Ctrl+S failed:", err);
          });
        } else {
          const file = tabsRef.current.find((t) => t.path === path);
          void saveActiveFile(file);
        }
        return;
      }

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
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveActiveFile, settingsOpen, tab]);

  function handleWorkspaceRootChange(root: WorkspaceRoot | null) {
    const previousRoot = workspaceRootRef.current;
    const sameRoot = root !== null && previousRoot?.path === root.path;
    if (
      previousRoot &&
      !sameRoot &&
      hydratedWorkspacePathRef.current === previousRoot.path
    ) {
      // Flush the outgoing project with its latest folder state; keep
      // last-root handling with the explorer's open/close logic.
      void saveProjectState(
        {
          rootPath: previousRoot.path,
          name: previousRoot.name || projectNameFromPath(previousRoot.path),
          tabs: tabsRef.current,
          openDirs: explorerOpenDirsRef.current,
          ...(activePathRef.current ? { activePath: activePathRef.current } : {}),
        },
        { updateLastRoot: false },
      ).catch(() => {});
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
      return;
    }
    if (sameRoot) return;
    explorerOpenDirsRef.current = [];
    setExplorerOpenDirs([]);
    hydratedWorkspacePathRef.current = null;
    setHydratedWorkspacePath(null);
    workspaceHydrationRootRef.current = null;
  }

  function openFolder() {
    setOpenFolderRequest((n) => n + 1);
  }

  const consumeOpenFolderRequest = useCallback(() => {
    setOpenFolderRequest(0);
  }, []);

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
        closeTab: (path) => tab.closeTab(path),
        closeAllTabs: () => tab.closeAllTabs(),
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
      tab,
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

  return (
    <>
      <div className={panelMaximized ? "merv-workbench-root" : "merv-workbench-root"}>
        <WorkbenchShell
          activityBar={
            <ActivityBar activeTab={activeTab} onTabChange={handleActivateTab} onOpenSettings={openSettings} />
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
                onToggleMaximized={() => setPanelMaximized((v) => !v)}
                onClosePanel={() => setTerminalOpen(false)}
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
            cursor={cursor}
            setCursor={setCursor}
            activeFile={tab.activeFile}
            isDirty={tab.isDirty}
            closeTab={tab.closeTab}
            closeOthers={tab.closeOthers}
            closeTabsToRight={tab.closeTabsToRight}
            closeAllTabs={tab.closeAllTabs}
            copyTabPath={tab.copyTabPath}
            revealTabInExplorer={tab.revealTabInExplorer}
            onReorderTabs={tab.reorderTabsByPath}
            onEditorReady={(path, editor) => {
              editorRefs.current[path] = editor;
            }}
            onChange={(path, content) => {
              // Keep the ref current synchronously so save/menu actions never
              // read stale or missing content (the ref is the save source of truth).
              liveContentRef.current = { ...liveContentRef.current, [path]: content };
              setLiveContent((prev) => {
                if (prev[path] === content) return prev;
                return { ...prev, [path]: content };
              });
            }}
            onSave={(path, content) => saveByPath(path, content)}
            onOpenFolder={openFolder}
            rootPath={workspaceRoot?.path}
          />
        </WorkbenchShell>
      </div>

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
            onClose={() => setSettingsOpen(false)}
          />
        </div>
      )}
      <DiscardChangesDialog
        pending={tab.pendingDiscard}
        onCancel={tab.cancelPendingDiscard}
        onConfirm={tab.confirmPendingDiscard}
      />
    </>
  );
}
