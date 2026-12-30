import type * as monaco from "monaco-editor";
import { useCallback, useMemo, useRef, useState } from "react";

import type { FileTab } from "../types";

export type PendingDiscardKind = "close" | "close-others" | "close-right" | "close-all";

export interface PendingDiscard {
  kind: PendingDiscardKind;
  path?: string;
  dirtyPaths: string[];
  names: string[];
}

interface UseTabManagerParams {
  tabs: FileTab[];
  setTabs: React.Dispatch<React.SetStateAction<FileTab[]>>;
  activePath: string | null;
  setActivePath: React.Dispatch<React.SetStateAction<string | null>>;
  savedContent: Record<string, string>;
  liveContent: Record<string, string>;
  setSavedContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setLiveContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  editorRefs: React.RefObject<Record<string, monaco.editor.IStandaloneCodeEditor>>;
  onRevealInExplorer: (path: string) => void;
}

export default function useTabManager({
  tabs,
  setTabs,
  activePath,
  setActivePath,
  savedContent,
  liveContent,
  setSavedContent,
  setLiveContent,
  editorRefs,
  onRevealInExplorer,
}: UseTabManagerParams) {
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscard | null>(null);

  // Refs keep the callbacks below stable (they are handed to memoized
  // components and registered once in event handlers) while always reading the
  // latest tabs/content state.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const savedRef = useRef(savedContent);
  savedRef.current = savedContent;
  const liveRef = useRef(liveContent);
  liveRef.current = liveContent;
  const revealRef = useRef(onRevealInExplorer);
  revealRef.current = onRevealInExplorer;

  const activeFile = tabs.find((t) => t.path === activePath);

  const isDirty = useCallback((path: string) => {
    if (!(path in savedRef.current) || !(path in liveRef.current)) return false;
    const saved = savedRef.current[path];
    const live = liveRef.current[path];
    if (typeof saved !== "string" || typeof live !== "string") return false;
    if (saved.length !== live.length) return true;
    return saved !== live;
  }, []);

  const dirtyCount = useMemo(() => {
    let count = 0;
    for (const tab of tabs) {
      const saved = savedContent[tab.path];
      const live = liveContent[tab.path];
      if (typeof saved === "string" && typeof live === "string" && saved !== live) {
        count += 1;
      }
    }
    return count;
  }, [tabs, savedContent, liveContent]);

  const clearTabState = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      const remove = new Set(paths);
      setSavedContent((prev) => {
        let changed = false;
        const next: Record<string, string> = {};
        for (const [key, value] of Object.entries(prev)) {
          if (remove.has(key)) {
            changed = true;
            continue;
          }
          next[key] = value;
        }
        return changed ? next : prev;
      });
      setLiveContent((prev) => {
        let changed = false;
        const next: Record<string, string> = {};
        for (const [key, value] of Object.entries(prev)) {
          if (remove.has(key)) {
            changed = true;
            continue;
          }
          next[key] = value;
        }
        return changed ? next : prev;
      });
      for (const path of paths) {
        if (editorRefs.current) delete editorRefs.current[path];
      }
    },
    [editorRefs, setLiveContent, setSavedContent],
  );

  const namesFor = useCallback((paths: string[]): string[] => {
    const currentTabs = tabsRef.current;
    return paths.map((p) => currentTabs.find((t) => t.path === p)?.name ?? p);
  }, []);

  const requestDiscard = useCallback(
    (kind: PendingDiscardKind, paths: string[], path?: string): boolean => {
      const dirtyPaths = paths.filter((p) => isDirty(p));
      if (dirtyPaths.length === 0) return false;
      setPendingDiscard({
        kind,
        ...(path ? { path } : {}),
        dirtyPaths,
        names: namesFor(dirtyPaths),
      });
      return true;
    },
    [isDirty, namesFor],
  );

  const performCloseTab = useCallback(
    (path: string) => {
      const currentTabs = tabsRef.current;
      const index = currentTabs.findIndex((tab) => tab.path === path);
      const remainingTabs = currentTabs.filter((tab) => tab.path !== path);
      let nextActivePath = activePathRef.current;
      if (activePathRef.current === path) {
        nextActivePath = remainingTabs[Math.max(index - 1, 0)]?.path ?? null;
      }
      setTabs(remainingTabs);
      setActivePath(nextActivePath);
      clearTabState([path]);
    },
    [clearTabState, setActivePath, setTabs],
  );

  const performCloseOthers = useCallback(
    (path: string) => {
      const currentTabs = tabsRef.current;
      const removed = currentTabs.filter((t) => t.path !== path).map((t) => t.path);
      setTabs(currentTabs.filter((tab) => tab.path === path));
      setActivePath(path);
      clearTabState(removed);
    },
    [clearTabState, setActivePath, setTabs],
  );

  const performCloseTabsToRight = useCallback(
    (path: string) => {
      const currentTabs = tabsRef.current;
      const currentIndex = currentTabs.findIndex((tab) => tab.path === path);
      if (currentIndex < 0) return;
      const removed = currentTabs.slice(currentIndex + 1).map((t) => t.path);
      const nextTabs = currentTabs.slice(0, currentIndex + 1);
      let nextActivePath = activePathRef.current;
      if (nextActivePath && !nextTabs.some((tab) => tab.path === nextActivePath)) {
        nextActivePath = nextTabs.at(-1)?.path ?? null;
      }
      setTabs(nextTabs);
      setActivePath(nextActivePath);
      clearTabState(removed);
    },
    [clearTabState, setActivePath, setTabs],
  );

  const performCloseAllTabs = useCallback(() => {
    const removed = tabsRef.current.map((t) => t.path);
    setTabs([]);
    setActivePath(null);
    clearTabState(removed);
  }, [clearTabState, setActivePath, setTabs]);

  const closeTab = useCallback(
    (path: string) => {
      if (requestDiscard("close", [path], path)) return;
      performCloseTab(path);
    },
    [performCloseTab, requestDiscard],
  );

  const closeOthers = useCallback(
    (path: string) => {
      const others = tabsRef.current.filter((t) => t.path !== path).map((t) => t.path);
      if (requestDiscard("close-others", others, path)) return;
      performCloseOthers(path);
    },
    [performCloseOthers, requestDiscard],
  );

  const closeTabsToRight = useCallback(
    (path: string) => {
      const currentIndex = tabsRef.current.findIndex((tab) => tab.path === path);
      if (currentIndex < 0) return;
      const removed = tabsRef.current.slice(currentIndex + 1).map((t) => t.path);
      if (requestDiscard("close-right", removed, path)) return;
      performCloseTabsToRight(path);
    },
    [performCloseTabsToRight, requestDiscard],
  );

  const closeAllTabs = useCallback(() => {
    if (
      requestDiscard(
        "close-all",
        tabsRef.current.map((t) => t.path),
      )
    )
      return;
    performCloseAllTabs();
  }, [performCloseAllTabs, requestDiscard]);

  const confirmPendingDiscard = useCallback(() => {
    const pending = pendingDiscard;
    if (!pending) return;
    setPendingDiscard(null);
    switch (pending.kind) {
      case "close":
        if (pending.path) performCloseTab(pending.path);
        break;
      case "close-others":
        if (pending.path) performCloseOthers(pending.path);
        break;
      case "close-right":
        if (pending.path) performCloseTabsToRight(pending.path);
        break;
      case "close-all":
        performCloseAllTabs();
        break;
    }
  }, [
    pendingDiscard,
    performCloseAllTabs,
    performCloseOthers,
    performCloseTab,
    performCloseTabsToRight,
  ]);

  const cancelPendingDiscard = useCallback(() => {
    setPendingDiscard(null);
  }, []);

  const cycleTab = useCallback(
    (direction: 1 | -1) => {
      const currentTabs = tabsRef.current;
      if (currentTabs.length === 0) return;
      const currentIndex = currentTabs.findIndex((t) => t.path === activePathRef.current);
      const nextIndex = (currentIndex + direction + currentTabs.length) % currentTabs.length;
      setActivePath(currentTabs[nextIndex]?.path ?? null);
    },
    [setActivePath],
  );

  const reorderTabsByPath = useCallback(
    (sourcePath: string, targetPath: string) => {
      if (!sourcePath || !targetPath || sourcePath === targetPath) return;
      setTabs((prev) => {
        const sourceIndex = prev.findIndex((tab) => tab.path === sourcePath);
        const targetIndex = prev.findIndex((tab) => tab.path === targetPath);
        if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return prev;
        const nextTabs = [...prev];
        const [movedTab] = nextTabs.splice(sourceIndex, 1);
        if (!movedTab) return prev;
        const adjustedTargetIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
        nextTabs.splice(adjustedTargetIndex, 0, movedTab);
        return nextTabs;
      });
    },
    [setTabs],
  );

  const reorderTabs = useCallback(
    (sourceIndex: number, targetIndex: number) => {
      if (sourceIndex === targetIndex) return;
      setTabs((prev) => {
        if (
          sourceIndex < 0 ||
          targetIndex < 0 ||
          sourceIndex >= prev.length ||
          targetIndex >= prev.length
        ) {
          return prev;
        }
        const nextTabs = [...prev];
        const [movedTab] = nextTabs.splice(sourceIndex, 1);
        if (!movedTab) return prev;
        const adjustedTargetIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
        nextTabs.splice(adjustedTargetIndex, 0, movedTab);
        return nextTabs;
      });
    },
    [setTabs],
  );

  const copyTabPath = useCallback((path: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(path).catch(() => undefined);
    }
  }, []);

  const revealTabInExplorer = useCallback((path: string) => {
    revealRef.current(path);
  }, []);

  return {
    activeFile,
    dirtyCount,
    isDirty,
    closeTab,
    closeOthers,
    closeTabsToRight,
    closeAllTabs,
    cycleTab,
    reorderTabsByPath,
    reorderTabs,
    copyTabPath,
    revealTabInExplorer,
    pendingDiscard,
    confirmPendingDiscard,
    cancelPendingDiscard,
  };
}
