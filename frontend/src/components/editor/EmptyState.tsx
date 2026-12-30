import { Button } from "@/components/ui/button";

interface EmptyStateProps {
  onOpenFolder: () => void;
}

export default function EmptyState({ onOpenFolder }: EmptyStateProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
      <div className="text-[20px] font-semibold tracking-tight text-primary">
        M<span className="text-accent-fg">.</span>
      </div>
      <div>
        <h2 className="text-[13px] font-medium text-primary">No file open</h2>
        <p className="mt-1 text-[12px] text-tertiary">
          Open a folder to browse and edit your project.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="default" onClick={onOpenFolder}>
          Open Folder
        </Button>
        <span className="flex items-center gap-1.5 text-[11px] text-tertiary">
          <kbd className="rounded border border-subtle-strong bg-surface px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
            Ctrl Shift P
          </kbd>
          Commands
        </span>
      </div>
    </div>
  );
}
