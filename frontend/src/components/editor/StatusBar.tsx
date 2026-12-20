import { TechIcon, technologyForLanguage, technologyIcons } from "../icons";

interface StatusBarProps {
  fileType?: string;
  line?: number;
  column?: number;
  unsavedCount?: number;
  branch?: string;
}

export default function StatusBar({
  fileType = "txt",
  line = 1,
  column = 1,
  unsavedCount = 0,
  branch,
}: StatusBarProps) {
  const languageLabel = fileType.toUpperCase();
  const languageIcon = technologyForLanguage(fileType);
  const gitBrand = technologyIcons.git;

  return (
    <footer className="flex h-6 shrink-0 select-none items-center justify-between border-t border-subtle bg-panel px-3 text-[10.5px] text-tertiary">
      <div className="flex items-center gap-3">
        {branch && gitBrand && (
          <span className="flex items-center gap-1">
            <TechIcon brand={gitBrand} size={12} />
            {branch}
          </span>
        )}
        <span className="flex items-center gap-1">
          {languageIcon && <TechIcon brand={languageIcon} size={12} label={languageLabel} />}
          <span>{languageLabel}</span>
        </span>
      </div>
      <div className="flex items-center gap-3">
        {unsavedCount > 0 && (
          <span className="flex items-center gap-1.5 text-accent-fg">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            {unsavedCount} unsaved
          </span>
        )}
        <span className="tabular-nums">
          Ln {line}, Col {column}
        </span>
        <span className="text-faint">·</span>
        <span>UTF-8</span>
      </div>
    </footer>
  );
}
