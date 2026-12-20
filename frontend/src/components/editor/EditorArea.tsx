import { useEffect, useState } from "react";
import { CheckLanguageTools } from "../../../wailsjs/go/main/App";
import { detectLang } from "../../editor/detectLang";
import { languageLabel, toolchainLanguageId } from "../../editor/languageIds";
import type { ContextMenuState } from "../../hooks/useTabManager";
import type { EditorSettings, FileTab } from "../../types";
import EmptyState from "./EmptyState";
import ErrorBoundary from "./ErrorBoundary";
import FileViewer from "./FileViewer";
import TabBar from "./TabBar";
import TabContextMenu from "./TabContextMenu";
import TerminalPanel from "./TerminalPanel";
import ToolBar from "./ToolBar";
import ToolchainPrompt from "./ToolchainPrompt";

interface EditorAreaProps {
  tabs: FileTab[];
  activePath: string | null;
  setActivePath: React.Dispatch<React.SetStateAction<string | null>>;
  language: string;
  settings: EditorSettings;
  cursor: { line: number; column: number };
  setCursor: React.Dispatch<React.SetStateAction<{ line: number; column: number }>>;
  activeFile: FileTab | undefined;
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  contextMenu: ContextMenuState;
  setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState>>;
  draggedTabPath: string | null;
  dropTargetPath: string | null;
  isDirty: (path: string) => boolean;
  closeTab: (path: string) => void;
  closeOthers: (path: string) => void;
  closeTabsToRight: (path: string) => void;
  closeAllTabs: () => void;
  handleContextMenu: (event: React.MouseEvent<HTMLDivElement>, path: string) => void;
  handleTabDragStart: (event: React.DragEvent<HTMLDivElement>, path: string) => void;
  handleTabDragOver: (event: React.DragEvent<HTMLDivElement>, targetPath: string) => void;
  handleTabDrop: (event: React.DragEvent<HTMLDivElement>, targetPath: string) => void;
  handleTabDragEnd: () => void;
  copyTabPath: (path: string) => void;
  revealTabInExplorer: (path: string) => void;
  onEditorReady: (path: string, editor: any) => void;
  onChange: (path: string, content: string) => void;
  onSave: (path: string, content: string) => void | Promise<void>;
  onOpenFolder: () => void;
  rootPath?: string | undefined;
}

export default function EditorArea({
  tabs,
  activePath,
  setActivePath,
  language,
  settings,
  cursor,
  setCursor,
  activeFile,
  terminalOpen,
  setTerminalOpen,
  contextMenu,
  setContextMenu,
  draggedTabPath,
  dropTargetPath,
  isDirty,
  closeTab,
  closeOthers,
  closeTabsToRight,
  closeAllTabs,
  handleContextMenu,
  handleTabDragStart,
  handleTabDragOver,
  handleTabDrop,
  handleTabDragEnd,
  copyTabPath,
  revealTabInExplorer,
  onEditorReady,
  onChange,
  onSave,
  onOpenFolder,
  rootPath,
}: EditorAreaProps) {
  const [toolchainLang, setToolchainLang] = useState<string | null>(null);

  useEffect(() => {
    if (!language || language === "plaintext") {
      setToolchainLang(null);
      return;
    }
    let cancelled = false;

    // Monaco has four concrete TypeScript-family IDs, but the backend exposes
    // one shared `typescript` toolchain. Prompt/check the canonical toolchain
    // so .jsx/.tsx never ask Go for nonexistent `javascriptreact` or
    // `typescriptreact` toolchains.
    const toolchainLang = toolchainLanguageId(language);

    console.log(
      `[toolchain] check active language=${languageLabel(language)} (${language}) via toolchain=${toolchainLang} file=${activePath ?? "none"}`,
    );

    CheckLanguageTools(toolchainLang)
      .then((status) => {
        if (cancelled) return;
        const needsPrompt =
          !status.languageInstalled ||
          (!status.toolsInstalled && (status.missingTools?.length ?? 0) > 0);
        if (needsPrompt) {
          setToolchainLang(toolchainLang);
        } else {
          setToolchainLang((current) => (current === toolchainLang ? null : current));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn(`[toolchain] check failed for ${toolchainLang}:`, err);
      });

    return () => {
      cancelled = true;
    };
  }, [language, activePath]);

  return (
    <main className="flex-1 h-full min-w-0 flex flex-col bg-canvas relative">
      {toolchainLang && (
        <ToolchainPrompt
          key={toolchainLang}
          language={toolchainLang}
          onResolved={() => setToolchainLang(null)}
          onDismiss={() => setToolchainLang(null)}
        />
      )}
      {tabs.length > 0 && (
        <TabBar
          tabs={tabs}
          activePath={activePath}
          draggedTabPath={draggedTabPath}
          dropTargetPath={dropTargetPath}
          isDirty={isDirty}
          showIcons={settings.showTabIcons}
          onTabClick={setActivePath}
          onTabClose={closeTab}
          onContextMenu={handleContextMenu}
          onDragStart={handleTabDragStart}
          onDragOver={handleTabDragOver}
          onDrop={handleTabDrop}
          onDragEnd={handleTabDragEnd}
          onCloseAll={closeAllTabs}
        />
      )}

      {tabs.length > 0 && activeFile && settings.showToolBar && <ToolBar activeFile={activeFile} />}

      {contextMenu && (
        <TabContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          onCloseTab={() => closeTab(contextMenu.path)}
          onCloseOthers={() => closeOthers(contextMenu.path)}
          onCloseToRight={() => closeTabsToRight(contextMenu.path)}
          onCloseAll={closeAllTabs}
          onRevealInExplorer={() => revealTabInExplorer(contextMenu.path)}
          onCopyPath={() => copyTabPath(contextMenu.path)}
        />
      )}

      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 relative">
          {tabs.length === 0 ? (
            <EmptyState onOpenFolder={onOpenFolder} />
          ) : (
            tabs.map((t) => (
              <div key={t.path} className={`h-full ${t.path === activePath ? "block" : "hidden"}`}>
                <FileViewer
                  tab={t}
                  language={detectLang(t.name)}
                  settings={settings}
                  onCursorChange={setCursor}
                  onEditorReady={onEditorReady}
                  onChange={onChange}
                  onSave={onSave}
                  rootPath={rootPath}
                  active={t.path === activePath}
                />
              </div>
            ))
          )}
        </div>

        <TerminalPanel
          visible={terminalOpen}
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
      </div>
    </main>
  );
}
