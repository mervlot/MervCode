import tabs from "../../vars/sideBarTabs";
import { AppIcon, navigationIcons } from "../icons";

interface LeftBarProps {
  activeTab: string;
  onTabChange?: (tabId: string) => void;
  onOpenSettings?: () => void;
}

const CORE_TABS = new Set(["explorer", "search", "source-control"]);

export default function LeftBar({ activeTab, onTabChange, onOpenSettings }: LeftBarProps) {
  const coreTabs = tabs.filter((tab) => CORE_TABS.has(tab.id));
  const toolTabs = tabs.filter((tab) => !CORE_TABS.has(tab.id));

  const renderTab = (tab: (typeof tabs)[number]) => {
    const isActive = activeTab === tab.id;
    return (
      <button
        type="button"
        key={tab.id}
        onClick={() => onTabChange?.(tab.id)}
        aria-label={tab.label}
        aria-current={isActive ? "page" : undefined}
        className={`group relative flex h-10 w-12 shrink-0 items-center justify-center outline-none transition-colors duration-100 ${
          isActive ? "text-primary" : "text-tertiary hover:text-primary focus-visible:text-primary"
        }`}
      >
        {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-accent" />}
        <span
          className={`flex h-9 w-9 items-center justify-center rounded transition-colors duration-100 ${
            isActive ? "bg-hover" : "group-hover:bg-hover"
          }`}
        >
          <AppIcon
            icon={navigationIcons[tab.icon]}
            size={22}
            strokeWidth={1.5}
            variant={isActive ? "filled" : "outline"}
          />
        </span>
        <span className="activity-tooltip" role="tooltip">
          {tab.label}
        </span>
      </button>
    );
  };

  return (
    <aside className="no-drag flex h-full w-12 shrink-0 select-none flex-col items-center border-r border-subtle bg-panel">
      <div className="flex w-full flex-1 flex-col items-center pt-1">
        {coreTabs.map(renderTab)}
        {toolTabs.length > 0 && (
          <div className="my-1.5 h-px w-6 shrink-0 bg-subtle" aria-hidden="true" />
        )}
        {toolTabs.map(renderTab)}
      </div>

      <div className="flex w-full shrink-0 flex-col items-center border-t border-subtle py-1">
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          className="group relative flex h-10 w-12 shrink-0 items-center justify-center text-tertiary outline-none transition-colors duration-100 hover:text-primary focus-visible:text-primary"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded transition-colors duration-100 group-hover:bg-hover">
            <AppIcon
              icon={navigationIcons.settings}
              size={21}
              strokeWidth={1.5}
              variant="outline"
            />
          </span>
          <span className="activity-tooltip" role="tooltip">
            Settings
          </span>
        </button>
      </div>
    </aside>
  );
}
