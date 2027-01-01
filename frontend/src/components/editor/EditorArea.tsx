import type * as monaco from "monaco-editor";
import { memo, useEffect, useState } from "react";

import { CheckLanguageTools } from "../../../wailsjs/go/main/App";
import { detectLang } from "../../editor/detectLang";
import { toolchainLanguageId } from "../../editor/languageIds";
import type { EditorViewState } from "../../editor/viewState";
import type { EditorSettings, FileTab } from "../../types";
import EditorSkeleton from "./EditorSkeleton";
import EditorTabs from "./EditorTabs";
import EmptyState from "./EmptyState";
import FileViewer from "./FileViewer";
import ToolBar from "./ToolBar";
import ToolchainPrompt from "./ToolchainPrompt";

interface EditorAreaProps {
  tabs: FileTab[];
  activePath: string | null;
  setActivePath: React.Dispatch<React.SetStateAction<string | null>>;
  language: string;
  settings: EditorSettings;
  setCursor: React.Dispatch<React.SetStateAction<{ line: number; column: number }>>;
  activeFile: FileTab | undefined;
  isDirty: (path: string) => boolean;
  closeTab: (path: string) => void;
  closeOthers: (path: string) => void;
  closeTabsToRight: (path: string) => void;
  closeAllTabs: () => void;
  copyTabPath: (path: string) => void;
  revealTabInExplorer: (path: string) => void;
  onReorderTabs: (sourcePath: string, targetPath: string) => void;
  onEditorReady: (path: string, editor: monaco.editor.IStandaloneCodeEditor) => void;
  onChange: (path: string, content: string) => void;
  onSave: (path: string, content: string) => void | Promise<void>;
  /** Live buffer lookup so a remounted editor keeps unsaved edits. */
  getTabContent?: (path: string) => string | undefined;
  /** Changes only when the set of dirty tabs changes; lets the memoized
   *  editor column re-render for the tab dirty dots without re-rendering on
   *  every keystroke. */
  dirtyKey?: string;
  onOpenFolder: () => void;
  rootPath?: string | undefined;
  /** Saved cursor/scroll for a path, read once when that tab's editor mounts. */
  getInitialViewState?: (path: string) => EditorViewState | undefined;
  /** Cursor/scroll moved in a tab's editor; Home debounces it into the
   *  workspace registry. */
  onViewStateChange?: (path: string, state: EditorViewState) => void;
  /** A workspace is being restored: show the placeholder instead of the
   *  "no file open" empty state so the column does not flash empty. */
  restoring?: boolean;
}

function EditorArea({
  tabs,
  activePath,
  setActivePath,
  language,
  settings,
  setCursor,
  activeFile,
  isDirty,
  closeTab,
  closeOthers,
  closeTabsToRight,
  closeAllTabs,
  copyTabPath,
  revealTabInExplorer,
  onReorderTabs,
  onEditorReady,
  onChange,
  onSave,
  getTabContent,
  onOpenFolder,
  rootPath,
  getInitialViewState,
  onViewStateChange,
  restoring,
}: EditorAreaProps) {
  const [toolchainLang, setToolchainLang] = useState<string | null>(null);

  useEffect(() => {
    if (!language || language === "plaintext") {
      setToolchainLang(null);
      return;
    }
    let cancelled = false;

    const toolchainId = toolchainLanguageId(language);

    CheckLanguageTools(toolchainId)
      .then((status) => {
        if (cancelled) return;
        const needsPrompt =
          !status.languageInstalled ||
          (!status.toolsInstalled && (status.missingTools?.length ?? 0) > 0);
        if (needsPrompt) {
          setToolchainLang(toolchainId);
        } else {
          setToolchainLang((current) => (current === toolchainId ? null : current));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn(`[toolchain] check failed for ${toolchainId}:`, err);
      });

    return () => {
      cancelled = true;
    };
  }, [language]);

  return (
    <main className="merv-editor-column relative min-h-0 min-w-0 flex-1 bg-canvas">
      {toolchainLang && (
        <ToolchainPrompt
          key={toolchainLang}
          language={toolchainLang}
          onResolved={() => setToolchainLang(null)}
          onDismiss={() => setToolchainLang(null)}
        />
      )}
      {tabs.length > 0 && (
        <EditorTabs
          tabs={tabs}
          activePath={activePath}
          isDirty={isDirty}
          showIcons={settings.showTabIcons}
          onTabClick={setActivePath}
          onTabClose={closeTab}
          onCloseOthers={closeOthers}
          onCloseToRight={closeTabsToRight}
          onCloseAll={closeAllTabs}
          onRevealInExplorer={revealTabInExplorer}
          onCopyPath={copyTabPath}
          onReorderTabs={onReorderTabs}
        />
      )}

      {tabs.length > 0 && activeFile && settings.showToolBar && <ToolBar activeFile={activeFile} />}

      <div className="relative min-h-0 flex-1">
        {tabs.length === 0 ? (
          restoring ? (
            <EditorSkeleton label="Restoring workspace" />
          ) : (
            <EmptyState onOpenFolder={onOpenFolder} />
          )
        ) : (
          tabs.map((t) => (
            <div
              key={t.path}
              className={`merv-fade-in h-full ${t.path === activePath ? "block" : "hidden"}`}
            >
              <FileViewer
                tab={t}
                language={detectLang(t.name)}
                settings={settings}
                onCursorChange={setCursor}
                onEditorReady={onEditorReady}
                onChange={onChange}
                onSave={onSave}
                {...(getTabContent ? { getTabContent } : {})}
                rootPath={rootPath}
                active={t.path === activePath}
                {...(getInitialViewState ? { initialViewState: getInitialViewState(t.path) } : {})}
                {...(onViewStateChange
                  ? {
                      onViewStateChange: (state: EditorViewState) =>
                        onViewStateChange(t.path, state),
                    }
                  : {})}
              />
            </div>
          ))
        )}
      </div>
    </main>
  );
}

export default memo(EditorArea);
