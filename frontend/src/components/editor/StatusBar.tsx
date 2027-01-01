import { GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { GitStatus } from "../../../wailsjs/go/main/App";
import { TechIcon, technologyForLanguage, technologyIcons } from "../icons";

interface StatusBarProps {
  fileType?: string;
  line?: number;
  column?: number;
  unsavedCount?: number;
  rootPath?: string | null;
  onOpenSourceControl?: () => void;
}

interface GitStatusResult {
  isRepo: boolean;
  branch: string;
}

export default function StatusBar({
  fileType = "txt",
  line = 1,
  column = 1,
  unsavedCount = 0,
  rootPath,
  onOpenSourceControl,
}: StatusBarProps) {
  const [branch, setBranch] = useState<string | null>(null);
  const languageLabel = fileType.toUpperCase();
  const languageIcon = technologyForLanguage(fileType);
  const gitBrand = technologyIcons.git;

  useEffect(() => {
    let cancelled = false;
    if (!rootPath) {
      setBranch(null);
      return;
    }
    void (async () => {
      try {
        const result = (await GitStatus(rootPath)) as GitStatusResult;
        if (!cancelled) {
          setBranch(result?.isRepo && result.branch ? result.branch : null);
        }
      } catch {
        if (!cancelled) setBranch(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rootPath]);

  return (
    <footer className="flex h-[var(--app-statusbar-height)] shrink-0 select-none items-center justify-between border-t border-subtle bg-panel px-3 text-[11px] text-tertiary">
      <div className="flex min-w-0 items-center gap-3">
        {branch && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenSourceControl}
            className="h-5 min-w-0 gap-1 rounded px-1.5 text-[10.5px] font-normal text-tertiary hover:bg-hover hover:text-primary"
            title="Open Source Control"
          >
            {gitBrand ? <TechIcon brand={gitBrand} size={12} /> : <GitBranch size={12} />}
            <span className="max-w-40 truncate">{branch}</span>
          </Button>
        )}
        <span className="flex items-center gap-1">
          {languageIcon && <TechIcon brand={languageIcon} size={12} label={languageLabel} />}
          {languageLabel}
        </span>
        {/* Lives in the left group on purpose: the right group (Ln/Col) is
            anchored to the edge, so a badge that appeared and disappeared
            there used to shift the cursor readout on every save. */}
        {unsavedCount > 0 && (
          <span
            className="flex items-center gap-1 rounded-full bg-warning-soft px-1.5 py-px text-[10.5px] text-warning"
            title={`${unsavedCount} unsaved file(s)`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            {unsavedCount} unsaved
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="tabular-nums">
          Ln {line}, Col {column}
        </span>
      </div>
    </footer>
  );
}
