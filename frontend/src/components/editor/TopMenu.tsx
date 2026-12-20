import { useEffect, useRef, useState } from "react";
import { AppIcon, uiIcons } from "../icons";

interface TopMenuProps {
  onOpenSettings: () => void;
  onOpenFolder: () => void;
  saveActiveFile: () => Promise<void>;
  toggleTheme: () => void;
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  setPaletteOpen: (v: boolean) => void;
  closeAllTabs: () => void;
  activePath: string | null;
  closeTab: (path: string) => void;
}

interface MenuItem {
  label: string;
  shortcut?: string;
  run: () => void;
}

interface MenuSection {
  items: MenuItem[];
}

export default function TopMenu({
  onOpenSettings,
  onOpenFolder,
  saveActiveFile,
  toggleTheme,
  terminalOpen,
  setTerminalOpen,
  sidebarCollapsed,
  setSidebarCollapsed,
  setPaletteOpen,
  closeAllTabs,
  activePath,
  closeTab,
}: TopMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    if (open) {
      document.addEventListener("mousedown", handleClick);
      document.addEventListener("keydown", handleKey);
    }
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const sections: MenuSection[] = [
    {
      items: [
        {
          label: "Open Folder",
          run: () => {
            setOpen(false);
            onOpenFolder();
          },
        },
        {
          label: "Save",
          shortcut: "Ctrl+S",
          run: () => {
            setOpen(false);
            void saveActiveFile();
          },
        },
        {
          label: "Close Tab",
          shortcut: "Ctrl+W",
          run: () => {
            setOpen(false);
            if (activePath) closeTab(activePath);
          },
        },
        {
          label: "Close All Tabs",
          run: () => {
            setOpen(false);
            closeAllTabs();
          },
        },
      ],
    },
    {
      items: [
        {
          label: sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar",
          shortcut: "Ctrl+B",
          run: () => {
            setOpen(false);
            setSidebarCollapsed((v) => !v);
          },
        },
        {
          label: terminalOpen ? "Close Terminal" : "Open Terminal",
          shortcut: "Ctrl+`",
          run: () => {
            setOpen(false);
            setTerminalOpen((v) => !v);
          },
        },
        {
          label: "Command Palette",
          shortcut: "Ctrl+Shift+P",
          run: () => {
            setOpen(false);
            setPaletteOpen(true);
          },
        },
      ],
    },
    {
      items: [
        {
          label: "Settings",
          shortcut: "Ctrl+,",
          run: () => {
            setOpen(false);
            onOpenSettings();
          },
        },
        {
          label: "Toggle Theme",
          run: () => {
            setOpen(false);
            toggleTheme();
          },
        },
      ],
    },
    {
      items: [
        {
          label: "Quit",
          run: () => {
            setOpen(false);
            window.dispatchEvent(new CustomEvent("mervcode:quit"));
          },
        },
      ],
    },
  ];

  return (
    <div ref={ref} className="no-drag relative z-50 flex w-12 shrink-0 items-center justify-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Application menu"
        className={`flex h-8 w-8 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary ${
          open ? "bg-active text-primary" : ""
        }`}
        title="Menu"
      >
        <AppIcon icon={uiIcons.menu} size={16} strokeWidth={1.6} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-2 top-full z-50 mt-0.5 w-56 rounded border border-subtle-strong bg-surface p-1 shadow-app"
        >
          {sections.map((section, si) => (
            <div key={section.items[0]?.label ?? `section-${si}`}>
              {si > 0 && <div className="mx-1.5 my-1.5 h-px bg-subtle" />}
              {section.items.map((item) => (
                <button
                  type="button"
                  role="menuitem"
                  key={item.label}
                  onClick={item.run}
                  className="flex w-full items-center justify-between gap-4 rounded px-2 py-1.5 text-left text-[12px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                >
                  <span className="truncate">{item.label}</span>
                  {item.shortcut && (
                    <kbd className="shrink-0 rounded border border-subtle-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
