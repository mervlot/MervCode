import { useEffect, useMemo, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { AppIcon, uiIcons } from "../icons";

export interface Command {
  id: string;
  label: string;
  category?: string;
  shortcut?: string;
  icon?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: Command[];
}

export default function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((command) => {
      const hay = `${command.category ?? ""} ${command.label} ${command.id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commands, query]);

  const grouped = useMemo(() => {
    const groups = new Map<string, Command[]>();
    for (const command of filtered) {
      const key = command.category ?? "Commands";
      const list = groups.get(key) ?? [];
      list.push(command);
      groups.set(key, list);
    }
    return Array.from(groups.entries());
  }, [filtered]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Command Palette"
      description="Run a command"
      showCloseButton={false}
      className="border-subtle-strong bg-surface"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Type a command..."
        autoFocus
      />
      <CommandList>
        <CommandEmpty>No commands found.</CommandEmpty>
        {grouped.map(([category, items]) => (
          <CommandGroup key={category} heading={category}>
            {items.map((command) => (
              <CommandItem
                key={command.id}
                value={`${command.category ?? ""} ${command.label} ${command.id}`}
                onSelect={() => {
                  onClose();
                  command.run();
                }}
                className="gap-2"
              >
                {command.icon && uiIcons[command.icon as keyof typeof uiIcons] && (
                  <AppIcon
                    icon={uiIcons[command.icon as keyof typeof uiIcons]}
                    size={13}
                    className="text-tertiary"
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{command.label}</span>
                {command.shortcut && <CommandShortcut>{command.shortcut}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <div className="flex items-center gap-4 border-t border-subtle bg-panel px-3 py-2 text-[10.5px] text-faint">
        <span><kbd className="font-mono text-[10px]">↑↓</kbd> navigate</span>
        <span><kbd className="font-mono text-[10px]">↵</kbd> run</span>
        <span><kbd className="font-mono text-[10px]">Esc</kbd> close</span>
      </div>
    </CommandDialog>
  );
}
