import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from "react";
import type { FileTab } from "../../types";
import { FileTabIcon } from "./FileTabIcons";

interface TabBarProps {
  tabs: FileTab[];
  activePath: string | null;
  draggedTabPath: string | null;
  dropTargetPath: string | null;
  isDirty: (path: string) => boolean;
  showIcons: boolean;
  onTabClick: (path: string) => void;
  onTabClose: (path: string) => void;
  onContextMenu: (e: ReactMouseEvent<HTMLDivElement>, path: string) => void;
  onDragStart: (e: ReactDragEvent<HTMLDivElement>, path: string) => void;
  onDragOver: (e: ReactDragEvent<HTMLDivElement>, path: string) => void;
  onDrop: (e: ReactDragEvent<HTMLDivElement>, path: string) => void;
  onDragEnd: () => void;
  onCloseAll: () => void;
}

export default function TabBar({
  tabs,
  activePath,
  draggedTabPath,
  dropTargetPath,
  isDirty,
  showIcons,
  onTabClick,
  onTabClose,
  onContextMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onCloseAll,
}: TabBarProps) {
  return (
    <div className="flex min-w-0 shrink-0 items-center border-b border-subtle bg-panel">
      <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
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
              onContextMenu={(e) => onContextMenu(e, t.path)}
              onDragStartCapture={(e) => onDragStart(e, t.path)}
              onDragOverCapture={(e) => onDragOver(e, t.path)}
              onDropCapture={(e) => onDrop(e, t.path)}
              onDragEndCapture={onDragEnd}
              className={`group relative flex h-9 min-w-28 max-w-52 shrink-0 cursor-pointer items-center gap-2 border-r border-subtle text-[12px] transition-colors duration-100 ${
                isActive
                  ? "bg-canvas text-primary"
                  : "bg-tab text-tertiary hover:bg-hover hover:text-secondary"
              } ${isDragging ? "opacity-70" : ""} ${isDropTarget ? "bg-accent-soft!" : ""}`}
            >
              {isActive && <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" />}
              <div className="flex h-9 min-w-0 flex-1 items-center gap-2 overflow-hidden px-3">
                {showIcons && (
                  <span className="shrink-0">
                    <FileTabIcon name={t.name} />
                  </span>
                )}
                <span className="truncate whitespace-nowrap">{t.name}</span>
              </div>

              <div className="relative mr-1.5 flex h-6 w-5 shrink-0 items-center justify-center">
                {dirty && (
                  <span
                    className="absolute h-1.5 w-1.5 rounded-full bg-accent-fg transition-opacity group-hover:opacity-0"
                    title="Unsaved changes"
                  />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTabClose(t.path);
                  }}
                  aria-label={`Close ${t.name}`}
                  className={`flex h-5 w-5 items-center justify-center rounded text-tertiary transition-colors hover:bg-active hover:text-primary ${
                    dirty ? "opacity-0 group-hover:opacity-100" : "opacity-100"
                  }`}
                  title="Close tab"
                >
                  <i className="bi bi-x text-[13px]" />
                </button>
              </div>
            </div>
          );
        })}
        <div className="flex-1 self-stretch" />
      </div>
      {tabs.length > 0 && (
        <button
          type="button"
          onClick={onCloseAll}
          title="Close all tabs"
          aria-label="Close all tabs"
          className="flex h-9 w-9 shrink-0 items-center justify-center border-l border-subtle text-tertiary transition-colors hover:bg-hover hover:text-primary"
        >
          <i className="bi bi-x-lg text-[12px]" />
        </button>
      )}
    </div>
  );
}
