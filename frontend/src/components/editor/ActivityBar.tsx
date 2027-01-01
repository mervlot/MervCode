import { Files, FolderKanban, Search, Settings } from "lucide-react";
import { SiAndroid, SiCplusplus, SiGit, SiGo, SiOpenjdk, SiRust } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { sideBarTabsFor } from "../../vars/sideBarTabs";

interface ActivityBarProps {
  activeTab: string;
  onTabChange: (id: string) => void;
  onOpenSettings: () => void;
  /** The open project's type decides which single toolchain icon is shown. */
  projectType?: string | null;
}

type BrandIcon = React.ComponentType<{ size?: number | string; className?: string }>;

const ICONS: Record<string, BrandIcon> = {
  explorer: Files,
  search: Search,
  "source-control": SiGit,
  projects: FolderKanban,
  android: SiAndroid,
  jvm: SiOpenjdk,
  go: SiGo,
  rust: SiRust,
  cpp: SiCplusplus,
};

/**
 * The activity bar is chrome, not a row of buttons: no pill, no radius, no
 * hover fill. State is carried by the icon's colour alone (dim → bright on
 * hover, bright when open) plus a 2px accent rule on the left edge of the
 * active item, which is how VS Code's activity bar reads.
 */
const ITEM_CLASS =
  "relative h-11 w-full rounded-none bg-transparent px-0 text-tertiary transition-colors hover:bg-transparent hover:text-primary focus-visible:bg-transparent focus-visible:text-primary";

export default function ActivityBar({
  activeTab,
  onTabChange,
  onOpenSettings,
  projectType,
}: ActivityBarProps) {
  const tabs = sideBarTabsFor(projectType);

  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full w-[var(--app-activitybar-width)] shrink-0 flex-col border-r border-subtle bg-panel">
        <nav aria-label="Views" className="flex min-h-0 flex-1 flex-col items-stretch py-1">
          {tabs.map((tab) => {
            const Icon = ICONS[tab.id] ?? Files;
            const active = activeTab === tab.id;
            return (
              <Tooltip key={tab.id}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => onTabChange(tab.id)}
                    className={cn(ITEM_CLASS, active && "text-primary")}
                    aria-label={tab.label}
                    aria-pressed={active}
                  >
                    {active && (
                      <span
                        aria-hidden
                        data-slot="activity-indicator"
                        className="absolute inset-y-0 left-0 w-0.5 bg-accent"
                      />
                    )}
                    <Icon size={20} className="size-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {tab.label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>

        <div className="flex flex-col items-stretch border-t border-subtle py-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                onClick={onOpenSettings}
                className={ITEM_CLASS}
                aria-label="Settings"
              >
                <Settings size={20} className="size-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Settings
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  );
}
