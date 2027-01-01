import { X } from "lucide-react";
import {
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { FileTab } from "../../types";
import { FileTabIcon } from "./FileTabIcons";
import TabContextMenu from "./TabContextMenu";

interface EditorTabsProps {
  tabs: FileTab[];
  activePath: string | null;
  isDirty: (path: string) => boolean;
  showIcons: boolean;
  onTabClick: (path: string) => void;
  onTabClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  onCloseToRight: (path: string) => void;
  onCloseAll: () => void;
  onRevealInExplorer: (path: string) => void;
  onCopyPath: (path: string) => void;
  onReorderTabs: (sourcePath: string, targetPath: string) => void;
}

export type ContextMenuState = {
  x: number;
  y: number;
  path: string;
} | null;

export default function EditorTabs({
  tabs,
  activePath,
  isDirty,
  showIcons,
  onTabClick,
  onTabClose,
  onCloseOthers,
  onCloseToRight,
  onCloseAll,
  onRevealInExplorer,
  onCopyPath,
  onReorderTabs,
}: EditorTabsProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [draggedTabPath, setDraggedTabPath] = useState<string | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    const onBlur = () => setContextMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [contextMenu]);

  function handleContextMenu(event: ReactMouseEvent<HTMLDivElement>, path: string) {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, path });
  }

  function handleDragStart(event: ReactDragEvent<HTMLDivElement>, path: string) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", path);
    setDraggedTabPath(path);
    setDropTargetPath(path);
  }

  function handleDragOver(event: ReactDragEvent<HTMLDivElement>, targetPath: string) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetPath(targetPath);
  }

  function handleDrop(event: ReactDragEvent<HTMLDivElement>, targetPath: string) {
    event.preventDefault();
    const sourcePath = event.dataTransfer.getData("text/plain") || draggedTabPath;
    if (sourcePath) onReorderTabs(sourcePath, targetPath);
    setDraggedTabPath(null);
    setDropTargetPath(null);
  }

  function handleDragEnd() {
    setDraggedTabPath(null);
    setDropTargetPath(null);
  }

  return (
    <>
      <div className="flex min-w-0 shrink-0 items-end gap-1 border-b border-subtle bg-tab px-1.5 pt-1">
        <div className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto">
          {tabs.map((t) => {
            const isActive = t.path === activePath;
            const isDragging = draggedTabPath === t.path;
            const isDropTarget =
              dropTargetPath === t.path && draggedTabPath && draggedTabPath !== t.path;
            const dirty = isDirty(t.path);
            return (
              <div
                key={t.path}
                draggable
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                title={t.name}
                onClick={() => onTabClick(t.path)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onTabClick(t.path);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onTabClose(t.path);
                  }
                }}
                onContextMenu={(e) => handleContextMenu(e, t.path)}
                onDragStartCapture={(e) => handleDragStart(e, t.path)}
                onDragOverCapture={(e) => handleDragOver(e, t.path)}
                onDropCapture={(e) => handleDrop(e, t.path)}
                onDragEndCapture={handleDragEnd}
                className={cn(
                  "group relative flex h-8 min-w-28 max-w-52 shrink-0 cursor-pointer items-center gap-2 rounded-t-[9px] text-[12px] transition-colors duration-100",
                  isActive
                    ? "bg-canvas text-primary shadow-[inset_0_1px_0_0_var(--border)]"
                    : "bg-transparent text-tertiary hover:bg-hover hover:text-secondary",
                  isDragging && "opacity-70",
                  isDropTarget && "bg-accent-soft",
                )}
              >
                {isActive && (
                  <span className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-accent" />
                )}
                <div className="flex h-8 min-w-0 flex-1 items-center gap-2 overflow-hidden px-3">
                  {showIcons && (
                    <span className="shrink-0">
                      <FileTabIcon name={t.name} />
                    </span>
                  )}
                  <span className="truncate whitespace-nowrap">{t.name}</span>
                </div>

                {/* The unsaved dot and the close button share one slot and
                    cross-fade instead of mounting/unmounting: swapping DOM
                    nodes here made the tab visibly blink on every save. */}
                <div className="relative mr-1.5 flex h-6 w-5 shrink-0 items-center justify-center">
                  <span
                    aria-hidden={!dirty}
                    className={cn(
                      "pointer-events-none absolute h-1.5 w-1.5 rounded-full bg-accent-fg transition-opacity duration-150",
                      dirty ? "opacity-100 group-hover:opacity-0" : "opacity-0",
                    )}
                    title={dirty ? "Unsaved changes" : undefined}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTabClose(t.path);
                    }}
                    aria-label={`Close ${t.name}`}
                    className={cn(
                      "size-5 rounded-md text-tertiary transition-opacity duration-150 hover:bg-active hover:text-primary",
                      dirty
                        ? "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                        : "opacity-100",
                    )}
                    title="Close tab"
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="flex-1 self-stretch" />
        </div>
        {tabs.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onCloseAll}
            title="Close all tabs"
            aria-label="Close all tabs"
            className="mb-0.5 size-8 shrink-0 rounded-md text-tertiary hover:bg-hover hover:text-primary"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      {contextMenu && (
        <div ref={menuRef}>
          <TabContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            onClose={() => setContextMenu(null)}
            onCloseTab={() => {
              onTabClose(contextMenu.path);
              setContextMenu(null);
            }}
            onCloseOthers={() => {
              onCloseOthers(contextMenu.path);
              setContextMenu(null);
            }}
            onCloseToRight={() => {
              onCloseToRight(contextMenu.path);
              setContextMenu(null);
            }}
            onCloseAll={() => {
              onCloseAll();
              setContextMenu(null);
            }}
            onRevealInExplorer={() => {
              onRevealInExplorer(contextMenu.path);
              setContextMenu(null);
            }}
            onCopyPath={() => {
              onCopyPath(contextMenu.path);
              setContextMenu(null);
            }}
          />
        </div>
      )}
    </>
  );
}
