import tabs from "../../vars/sideBarTabs";
import { AppIcon, navigationIcons } from "../icons";

interface LeftBarProps {
  activeTab: string;
  onTabChange?: (tabId: string) => void;
  onOpenSettingsTab?: () => void;
}

export default function LeftBar({ activeTab, onTabChange, onOpenSettingsTab }: LeftBarProps) {
  const handleTabClick = (tabId: string) => {
    if (onTabChange) onTabChange(tabId);
  };

  return (
    <aside className="no-drag w-12 h-full border-r border-subtle bg-panel flex flex-col items-center select-none shrink-0">
      <div className="flex-1 w-full flex flex-col items-center justify-center gap-7">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              type="button"
              key={tab.id}
              onClick={() => handleTabClick(tab.id)}
              title={tab.label}
              aria-label={tab.label}
              aria-current={isActive ? "page" : undefined}
              className={`relative w-9 h-9 flex items-center justify-center rounded transition-all duration-100 ${
                isActive
                  ? "text-primary bg-active"
                  : "text-tertiary hover:text-secondary hover:bg-(--bg-hover)"
              }`}
            >
              <AppIcon
                icon={navigationIcons[tab.icon]}
                size={22}
                variant={isActive ? "filled" : "outline"}
              />
              {isActive && (
                <div className="absolute left-0 top-2 bottom-2 w-0.5 bg-accent rounded-r" />
              )}
            </button>
          );
        })}
      </div>

      <div className="w-full flex flex-col items-center gap-1 py-3">
        <button
          type="button"
          onClick={onOpenSettingsTab}
          title="Settings"
          aria-label="Settings"
          className="relative w-9 h-9 flex items-center justify-center rounded transition-all duration-100 text-tertiary hover:text-secondary hover:bg-(--bg-hover)"
        >
          <AppIcon icon={navigationIcons.settings} size={22} />
        </button>
      </div>
    </aside>
  );
}
