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

import type { PendingDiscard } from "../../hooks/useTabManager";

interface DiscardChangesDialogProps {
  pending: PendingDiscard | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function DiscardChangesDialog({
  pending,
  onCancel,
  onConfirm,
}: DiscardChangesDialogProps) {
  const names = pending?.names ?? [];
  const title =
    names.length === 1
      ? `Discard changes to "${names[0] ?? "file"}"?`
      : `Discard changes to ${names.length} files?`;
  const description =
    names.length <= 1
      ? "This file has unsaved changes. Closing it will discard those changes."
      : `These files have unsaved changes: ${names.slice(0, 4).join(", ")}${names.length > 4 ? `, and ${names.length - 4} more` : ""}. Closing them will discard those changes.`;

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
