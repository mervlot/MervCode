import type * as monaco from "monaco-editor";
import { useMemo, useState } from "react";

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

  const activeFile = tabs.find((t) => t.path === activePath);

  function isDirty(path: string) {
    if (!(path in savedContent) || !(path in liveContent)) return false;
    return savedContent[path] !== liveContent[path];
  }

  const dirtyCount = useMemo(
    () => tabs.filter((t) => isDirty(t.path)).length,
    [tabs, savedContent, liveContent],
  );

  function clearTabState(paths: string[]) {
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
  }

  function namesFor(paths: string[]): string[] {
    return paths.map((p) => tabs.find((t) => t.path === p)?.name ?? p);
  }

  function requestDiscard(kind: PendingDiscardKind, paths: string[], path?: string): boolean {
    const dirtyPaths = paths.filter(isDirty);
    if (dirtyPaths.length === 0) return false;
    setPendingDiscard({
      kind,
      ...(path ? { path } : {}),
      dirtyPaths,
      names: namesFor(dirtyPaths),
    });
    return true;
  }

  function performCloseTab(path: string) {
    const index = tabs.findIndex((tab) => tab.path === path);
    const remainingTabs = tabs.filter((tab) => tab.path !== path);
    let nextActivePath = activePath;
    if (activePath === path) {
      nextActivePath = remainingTabs[Math.max(index - 1, 0)]?.path ?? null;
    }
    setTabs(remainingTabs);
    setActivePath(nextActivePath);
    clearTabState([path]);
  }

  function performCloseOthers(path: string) {
    const removed = tabs.filter((t) => t.path !== path).map((t) => t.path);
    setTabs(tabs.filter((tab) => tab.path === path));
    setActivePath(path);
    clearTabState(removed);
  }

  function performCloseTabsToRight(path: string) {
    const currentIndex = tabs.findIndex((tab) => tab.path === path);
    if (currentIndex < 0) return;
    const removed = tabs.slice(currentIndex + 1).map((t) => t.path);
    const nextTabs = tabs.slice(0, currentIndex + 1);
    let nextActivePath = activePath;
    if (activePath && !nextTabs.some((tab) => tab.path === activePath)) {
      nextActivePath = nextTabs.at(-1)?.path ?? null;
    }
    setTabs(nextTabs);
    setActivePath(nextActivePath);
    clearTabState(removed);
  }

  function performCloseAllTabs() {
    const removed = tabs.map((t) => t.path);
    setTabs([]);
    setActivePath(null);
    clearTabState(removed);
  }

  function closeTab(path: string) {
    if (requestDiscard("close", [path], path)) return;
    performCloseTab(path);
  }

  function closeOthers(path: string) {
    const others = tabs.filter((t) => t.path !== path).map((t) => t.path);
    if (requestDiscard("close-others", others, path)) return;
    performCloseOthers(path);
  }

  function closeTabsToRight(path: string) {
    const currentIndex = tabs.findIndex((tab) => tab.path === path);
    if (currentIndex < 0) return;
    const removed = tabs.slice(currentIndex + 1).map((t) => t.path);
    if (requestDiscard("close-right", removed, path)) return;
    performCloseTabsToRight(path);
  }

  function closeAllTabs() {
    if (requestDiscard("close-all", tabs.map((t) => t.path))) return;
    performCloseAllTabs();
  }

  function confirmPendingDiscard() {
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
  }

  function cancelPendingDiscard() {
    setPendingDiscard(null);
  }

  function cycleTab(direction: 1 | -1) {
    if (tabs.length === 0) return;
    const currentIndex = tabs.findIndex((t) => t.path === activePath);
    const nextIndex = (currentIndex + direction + tabs.length) % tabs.length;
    setActivePath(tabs[nextIndex]?.path ?? null);
  }

  function reorderTabsByPath(sourcePath: string, targetPath: string) {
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
  }

  function reorderTabs(sourceIndex: number, targetIndex: number) {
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
  }

  function copyTabPath(path: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(path).catch(() => undefined);
    }
  }

  function revealTabInExplorer(path: string) {
    onRevealInExplorer(path);
  }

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
