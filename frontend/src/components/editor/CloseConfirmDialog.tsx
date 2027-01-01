import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface CloseConfirmDialogProps {
  /** Number of unsaved files, or null when no close is pending. */
  unsavedCount: number | null;
  onCancel: () => void;
  onDiscard: () => void;
}

/**
 * Shown when the window is being closed with unsaved files. The backend holds
 * the close (Wails' OnBeforeClose) until this answers, because Wails webviews
 * do not reliably fire `beforeunload` - see closeguard.go and
 * docs/AUDIT_SUGGESTIONS.md B9.
 */
export default function CloseConfirmDialog({
  unsavedCount,
  onCancel,
  onDiscard,
}: CloseConfirmDialogProps) {
  const count = unsavedCount ?? 0;
  const title = "Quit MervCode?";
  const description =
    count <= 1
      ? "You have 1 file with unsaved changes. Quitting will discard them."
      : `You have ${count} files with unsaved changes. Quitting will discard them.`;

  return (
    <AlertDialog open={unsavedCount !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(e) => {
              e.preventDefault();
              onDiscard();
            }}
          >
            Quit without saving
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
