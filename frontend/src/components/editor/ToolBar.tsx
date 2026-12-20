import type { FileTab } from "../../types";

const LANG_LABELS: Record<string, string> = {
  js: "JavaScript",
  ts: "TypeScript",
  jsx: "React JSX",
  tsx: "React TSX",
  py: "Python",
  go: "Go",
  rs: "Rust",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  md: "Markdown",
  csv: "CSV",
  tsv: "TSV",
};

interface ToolbarProps {
  activeFile: FileTab | undefined;
}

export default function Toolbar({ activeFile }: ToolbarProps) {
  if (!activeFile) return null;

  const ext = activeFile.name.split(".").pop()?.toLowerCase() ?? "txt";
  const lang = LANG_LABELS[ext] ?? ext.toUpperCase();

  const segments = activeFile.path ? activeFile.path.split(/[\\/]/).filter(Boolean) : [];
  const crumbs = segments.slice(-4);

  return (
    <div className="flex h-7 w-full shrink-0 select-none items-center justify-between gap-2 border-b border-subtle bg-canvas px-3">
      <div className="flex min-w-0 items-center gap-1 text-[11px] text-tertiary">
        <i className="bi bi-folder2 mr-0.5 text-[11px] text-tertiary" />
        {crumbs.map((segment, idx) => {
          const isLast = idx === crumbs.length - 1;
          return (
            <span
              key={crumbs.slice(0, idx + 1).join("/")}
              className="flex min-w-0 items-center gap-1"
            >
              {idx > 0 && <span className="text-faint">/</span>}
              <span className={`truncate ${isLast ? "text-secondary" : "text-tertiary"}`}>
                {segment}
              </span>
            </span>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[10.5px] text-tertiary">
        <i className="bi bi-code-slash text-[10px]" />
        {lang}
      </div>
    </div>
  );
}
