import type * as monaco from "monaco-editor";
import { useCallback, useEffect, useRef } from "react";
import { InspectAndReadFile, WriteFile } from "../../wailsjs/go/main/App";
import { lintOnSave } from "../editor/lint";
import { reportFrontend } from "../lib/logging";
import type { FileTab } from "../types";

interface UseFileOpsParams {
  tabs: FileTab[];
  setTabs: React.Dispatch<React.SetStateAction<FileTab[]>>;
  activePath: string | null;
  setActivePath: React.Dispatch<React.SetStateAction<string | null>>;
  setSavedContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setLiveContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  liveContent: Record<string, string>;
  // Home coalesces keystrokes before they reach React state; this reads the
  // always-current buffer so menu-triggered saves never write stale text.
  getLiveContent?: () => Record<string, string>;
  // Last-known on-disk baseline, used as a fallback when no live buffer exists
  // (e.g. a tab restored without content). Never let a save write "".
  savedContent?: Record<string, string>;
  editorRefs: React.RefObject<Record<string, monaco.editor.IStandaloneCodeEditor>>;
}

/**
 * Reveals `line` once the tab's editor exists. Returns a cancel function:
 * the retry loop is bounded (20 x 50 ms) but a caller that moves on - or a
 * component that unmounts - must be able to stop it instead of letting the
 * timer run against a dead ref (docs/AUDIT_SUGGESTIONS.md B4).
 */
function jumpToLine(
  editorRefs: React.RefObject<Record<string, monaco.editor.IStandaloneCodeEditor>>,
  path: string,
  line?: number,
): () => void {
  if (!line) return () => {};
  let attempts = 0;
  let cancelled = false;
  const tryReveal = () => {
    if (cancelled) return;
    const editor = editorRefs.current?.[path];
    if (editor) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.focus();
    } else if (attempts < 60) {
      // 3s: a tab opened from a search result may still be waiting on its
      // disk read, and the editor only exists once the content has landed.
      attempts += 1;
      setTimeout(tryReveal, 50);
    }
  };
  tryReveal();
  return () => {
    cancelled = true;
  };
}

function isTextCategory(category: string | undefined): boolean {
  return category === "editor" || category === "spreadsheet";
}

export default function useFileOps({
  tabs,
  setTabs,
  activePath,
  setActivePath,
  setSavedContent,
  setLiveContent,
  liveContent,
  getLiveContent,
  savedContent,
  editorRefs,
}: UseFileOpsParams) {
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const liveContentRef = useRef(liveContent);
  liveContentRef.current = liveContent;
  const getLiveContentRef = useRef(getLiveContent);
  getLiveContentRef.current = getLiveContent;
  const savedContentRef = useRef(savedContent);
  savedContentRef.current = savedContent;
  // Opening A then B while A's disk read is still in flight must end on B;
  // only the newest open request may change the active tab.
  const openTokenRef = useRef(0);
  // Only one reveal retry loop should ever be running: starting a new one
  // cancels the previous, and unmount cancels whatever is left.
  const revealCancelRef = useRef<(() => void) | null>(null);
  const revealAtLine = useCallback(
    (path: string, line?: number) => {
      revealCancelRef.current?.();
      revealCancelRef.current = jumpToLine(editorRefs, path, line);
    },
    [editorRefs],
  );
  useEffect(
    () => () => {
      revealCancelRef.current?.();
      revealCancelRef.current = null;
    },
    [],
  );

  const openFile = useCallback(
    async (file: FileTab, revealLine?: number) => {
      const token = ++openTokenRef.current;
      const exists = tabsRef.current.find((t) => t.path === file.path);
      if (exists) {
        setActivePath(file.path);
        // Restored tabs may not have content baselines yet.
        if (typeof exists.content === "string") {
          const baseline = exists.content;
          setSavedContent((prev) =>
            prev[file.path] === undefined ? { ...prev, [file.path]: baseline } : prev,
          );
          setLiveContent((prev) =>
            prev[file.path] === undefined ? { ...prev, [file.path]: baseline } : prev,
          );
        }
        revealAtLine(file.path, revealLine);
        return;
      }

      // Put the tab in the strip and select it *before* the disk read starts.
      // InspectAndReadFile is a backend round-trip and can take a while on a
      // big file or a network drive; a click that visibly does nothing reads
      // as a broken app. The tab carries `loading` until the content lands and
      // the editor column holds a placeholder in the meantime.
      const previousActive = activePathRef.current;
      setTabs((prev) =>
        prev.some((t) => t.path === file.path) ? prev : [...prev, { ...file, loading: true }],
      );
      setActivePath(file.path);

      try {
        const response = await InspectAndReadFile(file.path);
        // The tab may have been opened concurrently (double click, search
        // result + explorer click) while the read was in flight.
        setTabs((prev) =>
          prev.map((t) => {
            if (t.path !== file.path) return t;
            const { loading: _loading, ...rest } = t;
            return { ...rest, ...file, category: response.category, content: response.content };
          }),
        );
        if (isTextCategory(response.category)) {
          setSavedContent((prev) => ({ ...prev, [file.path]: response.content }));
          setLiveContent((prev) => ({ ...prev, [file.path]: response.content }));
        }
        if (token !== openTokenRef.current) return;
        setActivePath(file.path);
        revealAtLine(file.path, revealLine);
      } catch (err) {
        console.error("Failed to open file:", err);
        // Roll the placeholder back out and put the previous file back.
        setTabs((prev) => prev.filter((t) => !(t.path === file.path && t.loading)));
        if (token === openTokenRef.current) setActivePath(previousActive);
      }
    },
    [editorRefs, revealAtLine, setActivePath, setLiveContent, setSavedContent, setTabs],
  );

  const openPathByString = useCallback(
    (path: string, line?: number) => {
      const existingTab = tabsRef.current.find((t) => t.path === path);
      if (existingTab) {
        setActivePath(path);
        revealAtLine(path, line);
        return;
      }
      const name = path.split(/[\\/]/).pop() ?? path;
      void openFile({ path, name, isDir: false }, line);
    },
    [editorRefs, openFile, revealAtLine, setActivePath],
  );

  const saveByPath = useCallback(
    async (path: string, content: string) => {
      try {
        await WriteFile(path, content);
        // File-on-disk linters (Checkstyle) only get to see the user's edits
        // once they are written; nudge them after every save path (Ctrl+S,
        // command palette, autosave, context menu).
        const model = editorRefs.current?.[path]?.getModel();
        if (model && !model.isDisposed()) lintOnSave(model);
        // Publish only the path that changed, and only when it actually
        // differs: copying the whole live/saved maps on every save re-rendered
        // every tab's viewer for a value that did not move.
        setSavedContent((prev) => (prev[path] === content ? prev : { ...prev, [path]: content }));
        // Keep the tab snapshot in sync with the buffer that was saved. If the
        // user typed while the write was in flight, the live model is newer
        // than what reached disk - store that value so the persisted snapshot
        // and the editor stay consistent (the tab stays dirty).
        const liveValue = editorRefs.current?.[path]?.getModel()?.getValue();
        const nextContent = liveValue ?? content;
        setTabs((prev) => {
          const index = prev.findIndex((t) => t.path === path);
          if (index < 0) return prev;
          const current = prev[index];
          if (!current || current.content === nextContent) return prev;
          const next = [...prev];
          next[index] = { ...current, content: nextContent };
          return next;
        });
        // Publish the ref's live buffer synchronously so the dirty dot
        // clears the moment the write lands (no 100ms stale-vs-saved flicker).
        const liveNow = getLiveContentRef.current?.()?.[path];
        const nextLive = typeof liveNow === "string" ? liveNow : content;
        setLiveContent((prev) => (prev[path] === nextLive ? prev : { ...prev, [path]: nextLive }));
      } catch (err) {
        console.error("Failed to save file:", err);
        reportFrontend("error", "save", `Failed to save ${path}`, String(err));
      }
    },
    [editorRefs, setLiveContent, setSavedContent, setTabs],
  );

  const saveActiveFile = useCallback(
    async (activeFile?: FileTab) => {
      const path = activePathRef.current;
      if (!path) return;
      const latest = getLiveContentRef.current?.() ?? liveContentRef.current;
      const content =
        latest[path] ??
        liveContentRef.current[path] ??
        savedContentRef.current?.[path] ??
        activeFile?.content;
      // Nothing to write: don't clobber the file with an empty buffer.
      if (typeof content !== "string") return;
      await saveByPath(path, content);
    },
    [saveByPath],
  );

  return { openFile, openPathByString, saveActiveFile, saveByPath };
}
