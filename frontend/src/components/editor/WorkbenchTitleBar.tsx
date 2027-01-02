import { Command, PanelBottom, PanelLeft, Search } from "lucide-react";
import { TitleBar } from "vscode-workbench/react";
import { Button } from "@/components/ui/button";
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { cn } from "@/lib/utils";
import type { FileTab } from "../../types";
import type { ShellCommand } from "../../workbench/commands";
import { SHELL_MENU_LAYOUT } from "../../workbench/commands";
import { relativePath, workspaceNameFromPath } from "../../workbench/paths";

interface WorkbenchTitleBarProps {
  activeFile: FileTab | undefined;
  rootPath: string | null;
  sidebarCollapsed: boolean;
  terminalOpen: boolean;
  commands: ShellCommand[];
  onToggleSidebar: () => void;
  onToggleTerminal: () => void;
  onOpenCommandPalette: () => void;
}

export default function WorkbenchTitleBar({
  activeFile,
  rootPath,
  sidebarCollapsed,
  terminalOpen,
  commands,
  onToggleSidebar,
  onToggleTerminal,
  onOpenCommandPalette,
}: WorkbenchTitleBarProps) {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const workspaceName = workspaceNameFromPath(rootPath);
  const title = activeFile ? relativePath(activeFile.path, rootPath) : "MervCode";

  return (
    <TitleBar
      label="Application title bar"
      className="relative w-full shrink-0 gap-2 border-b border-subtle bg-panel px-2 text-primary select-none"
      left={
        <div className="no-drag flex min-w-0 items-center gap-1">
          <Menubar className="h-7 border-0 bg-transparent p-0 shadow-none">
            {SHELL_MENU_LAYOUT.map((menu) => (
              <MenubarMenu key={menu.id}>
                <MenubarTrigger className="h-7 px-2 text-[12px] font-normal text-secondary data-[state=open]:text-primary">
                  {menu.label}
                </MenubarTrigger>
                <MenubarContent align="start" sideOffset={6} className="min-w-52">
                  {menu.items.map((item) => {
                    const command = byId.get(item.id);
                    if (!command) return null;
                    return (
                      <div key={item.id}>
                        {item.separatorBefore && <MenubarSeparator />}
                        <MenubarItem
                          onSelect={() => {
                            command.run();
                          }}
                        >
                          <span>{command.label}</span>
                          {command.shortcut && (
                            <MenubarShortcut>{command.shortcut}</MenubarShortcut>
                          )}
                        </MenubarItem>
                      </div>
                    );
                  })}
                </MenubarContent>
              </MenubarMenu>
            ))}
          </Menubar>
        </div>
      }
      center={
        <div className="draggable pointer-events-none absolute inset-x-0 top-0 flex h-full items-center justify-center px-44">
          <Button
            type="button"
            variant="ghost"
            onClick={onOpenCommandPalette}
            className="pointer-events-auto no-drag relative h-7 min-w-0 w-[min(44vw,560px)] justify-center gap-1.5 rounded-lg border border-subtle bg-surface px-8 has-[>svg]:px-8 text-[11.5px] font-normal text-tertiary transition-colors hover:border-subtle-strong hover:bg-hover hover:text-secondary"
            title="Command Palette (Ctrl+Shift+P)"
          >
            <Search size={13} className="pointer-events-none absolute left-2.5 shrink-0" />
            <span className="min-w-0 truncate text-center">{title}</span>
            {workspaceName && (
              // The one branding detail in the shell that carries Ice Blue: the
              // mark that separates the file from the folder it lives in.
              <span className="hidden shrink-0 items-center gap-1.5 sm:inline-flex">
                <span className="size-1 rounded-full bg-ice" aria-hidden />
                <span className="text-faint">{workspaceName}</span>
              </span>
            )}
          </Button>
        </div>
      }
      right={
        <div className="no-drag flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn(
              "size-7 text-tertiary hover:text-primary",
              !sidebarCollapsed && "bg-hover text-primary",
            )}
            onClick={onToggleSidebar}
            title={sidebarCollapsed ? "Show Sidebar (Ctrl+B)" : "Hide Sidebar (Ctrl+B)"}
            aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
          >
            <PanelLeft size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn(
              "size-7 text-tertiary hover:text-primary",
              terminalOpen && "bg-hover text-primary",
            )}
            onClick={onToggleTerminal}
            title={terminalOpen ? "Hide Terminal (Ctrl+`)" : "Show Terminal (Ctrl+`)"}
            aria-label={terminalOpen ? "Hide terminal" : "Show terminal"}
          >
            <PanelBottom size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 text-tertiary hover:text-primary"
            onClick={onOpenCommandPalette}
            title="Command Palette (Ctrl+Shift+P)"
            aria-label="Open command palette"
          >
            <Command size={14} />
          </Button>
        </div>
      }
    />
  );
}
