interface TabContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  onCloseTab: () => void;
  onCloseOthers: () => void;
  onCloseToRight: () => void;
  onCloseAll: () => void;
  onRevealInExplorer: () => void;
  onCopyPath: () => void;
}

export default function TabContextMenu({
  x,
  y,
  onClose,
  onCloseTab,
  onCloseOthers,
  onCloseToRight,
  onCloseAll,
  onRevealInExplorer,
  onCopyPath,
}: TabContextMenuProps) {
  void onClose;
  return (
    <div
      className="fixed z-50 min-w-44 rounded border border-subtle-strong bg-surface p-1 shadow-app"
      style={{ top: y, left: x }}
    >
      <button
        type="button"
        onClick={onCloseTab}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-x-lg text-[11px] text-tertiary w-4 text-center" />
        <span>Close</span>
      </button>
      <button
        type="button"
        onClick={onCloseOthers}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-x text-[11px] text-tertiary w-4 text-center" />
        <span>Close Others</span>
      </button>
      <button
        type="button"
        onClick={onCloseToRight}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-arrow-right-from-line text-[11px] text-tertiary w-4 text-center" />
        <span>Close to the Right</span>
      </button>
      <button
        type="button"
        onClick={onCloseAll}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-x-lg text-[11px] text-tertiary w-4 text-center" />
        <span>Close All</span>
      </button>
      <div className="my-1 h-px bg-subtle" />
      <button
        type="button"
        onClick={onRevealInExplorer}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-folder2-open text-[11px] text-tertiary w-4 text-center" />
        <span>Reveal in Explorer</span>
      </button>
      <button
        type="button"
        onClick={onCopyPath}
        className="flex w-full items-center gap-2 rounded-[3px] px-3 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover"
      >
        <i className="bi bi-clipboard text-[11px] text-tertiary w-4 text-center" />
        <span>Copy Path</span>
      </button>
    </div>
  );
}
