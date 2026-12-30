import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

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
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button" variant="ghost"
          className="fixed h-0 w-0 p-0 opacity-0"
          style={{ top: y, left: x }}
          aria-hidden="true"
          tabIndex={-1}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="min-w-44"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuItem onSelect={onCloseTab}>Close</DropdownMenuItem>
        <DropdownMenuItem onSelect={onCloseOthers}>Close Others</DropdownMenuItem>
        <DropdownMenuItem onSelect={onCloseToRight}>Close to the Right</DropdownMenuItem>
        <DropdownMenuItem onSelect={onCloseAll}>Close All</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRevealInExplorer}>Reveal in Explorer</DropdownMenuItem>
        <DropdownMenuItem onSelect={onCopyPath}>Copy Path</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
