import { Files, Search, Settings } from "lucide-react";
import { SiAndroid, SiCplusplus, SiGit, SiGo, SiOpenjdk, SiRust } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import sideBarTabs from "../../vars/sideBarTabs";

interface ActivityBarProps {
  activeTab: string;
  onTabChange: (id: string) => void;
  onOpenSettings: () => void;
}

type BrandIcon = React.ComponentType<{ size?: number | string; className?: string }>;

const ICONS: Record<string, BrandIcon> = {
  explorer: Files,
  search: Search,
  "source-control": SiGit,
  android: SiAndroid,
  jvm: SiOpenjdk,
  go: SiGo,
  rust: SiRust,
  cpp: SiCplusplus,
};

export default function ActivityBar({ activeTab, onTabChange, onOpenSettings }: ActivityBarProps) {
  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full w-[var(--app-activitybar-width)] shrink-0 flex-col border-r border-subtle bg-panel">
        <div className="flex min-h-0 flex-1 flex-col items-center gap-0.5 py-1">
          {sideBarTabs.map((tab) => {
            const Icon = ICONS[tab.id] ?? Files;
            const active = activeTab === tab.id;
            return (
              <Tooltip key={tab.id}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onTabChange(tab.id)}
                    className={cn(
                      "relative size-10 rounded-none text-tertiary hover:bg-transparent hover:text-primary",
                      active && "text-primary",
                    )}
                    aria-label={tab.label}
                    aria-pressed={active}
                  >
                    {active && (
                      <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-accent" />
                    )}
                    <Icon size={18} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {tab.label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-0.5 border-t border-subtle py-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onOpenSettings}
                className="size-10 rounded-none text-tertiary hover:bg-transparent hover:text-primary"
                aria-label="Settings"
              >
                <Settings size={18} />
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
