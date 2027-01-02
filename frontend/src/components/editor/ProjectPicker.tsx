import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { DetectProjectType, FolderDialog } from "../../../wailsjs/go/main/App";
import {
  GENERIC_PROJECT,
  loadProjectsParent,
  PROJECT_TYPES,
  type ProjectSummary,
  type ProjectTypeId,
  projectTypeMeta,
  relativeTime,
  sanitizeProjectName,
  saveProjectsParent,
} from "../../lib/projects";

interface ProjectPickerProps {
  /** Every project the app knows about, newest first. */
  projects: ProjectSummary[];
  /** Open straight into the "new project" flow (from the sidebar's tab). */
  initialMode?: "list" | "create";
  /**
   * Close the window and go back to the workbench. Only passed when a project
   * is open behind it: with no project there is nothing to return to, so the
   * window is the app and Escape / an outside click must not dismiss it.
   */
  onDismiss?: (() => void) | undefined;
  error?: string | null;
  onOpenProject: (rootPath: string, type?: string) => void;
  onCreateProject: (type: ProjectTypeId, name: string, parentDir: string) => Promise<void>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The window you get when no project is open - first launch, or after
 * "Exit project".
 *
 * One flat dialog, the way an IDE's new-project window is built: a plain title,
 * a generator list down the left, the form on the right, and one primary
 * action. No logo, no subtitle repeating the title, no card per option - rows
 * are separated by hairlines, radii differ by role (panel 10px, rows and
 * inputs 6px, chips 3px) and the panel is the only thing that casts a shadow.
 */
export default function ProjectPicker({
  projects,
  initialMode = "list",
  onDismiss,
  error,
  onOpenProject,
  onCreateProject,
}: ProjectPickerProps) {
  const [mode, setMode] = useState<"list" | "create">(initialMode);
  const [type, setType] = useState<ProjectTypeId>("go");
  const [name, setName] = useState("");
  const [parentDir, setParentDir] = useState(() => loadProjectsParent());
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const folderName = useMemo(() => sanitizeProjectName(name), [name]);
  const shownError = localError ?? error ?? null;
  const selectedType = projectTypeMeta(type);

  // Escape closes the window, the way it closes any dialog - but only when
  // there is a workbench to go back to.
  useEffect(() => {
    if (!onDismiss) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  async function openFolder() {
    setLocalError(null);
    try {
      const dir = await FolderDialog();
      if (!dir) return;
      // Guess the type from the folder's marker files, the way an IDE's
      // "import project" does; the Projects tab can change it afterwards.
      const detected = await DetectProjectType(dir).catch(() => "");
      onOpenProject(dir, detected || undefined);
    } catch (err) {
      setLocalError(message(err));
    }
  }

  async function create() {
    if (busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      await onCreateProject(type, name.trim(), parentDir);
      saveProjectsParent(parentDir);
    } catch (err) {
      setLocalError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      // A scrim over the workbench - translucent app colour, blurred - with the
      // panel centred in it (`m-auto` centres without clipping a tall panel).
      className="merv-fade-in flex h-full w-full overflow-auto bg-app-surface/80 px-6 py-10 backdrop-blur-sm"
      onMouseDown={(event) => {
        // A click on the backdrop (not a drag that started inside the panel).
        if (event.target === event.currentTarget) onDismiss?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "create" ? "New project" : "Projects"}
        className="m-auto w-full max-w-[46rem] rounded-[10px] border border-subtle bg-panel shadow-pop"
      >
        <header className="flex items-center justify-between gap-4 border-b border-subtle px-4 py-2.5">
          <h1 className="text-[13px] font-semibold text-primary">
            {mode === "create" ? "New project" : "Projects"}
          </h1>
          <nav className="flex items-center gap-3 text-[11.5px]">
            {(["list", "create"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  "relative pb-0.5 transition-colors after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:bg-accent after:opacity-0",
                  mode === value
                    ? "text-primary after:opacity-100"
                    : "text-tertiary hover:text-secondary",
                )}
              >
                {value === "list" ? "Recent" : "New project"}
              </button>
            ))}
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Close"
                title="Close (Esc)"
                className="-mr-1 rounded p-1 text-tertiary transition-colors hover:bg-hover hover:text-primary"
              >
                <i className="bi bi-x-lg text-[11px]" />
              </button>
            )}
          </nav>
        </header>

        {shownError && (
          <p className="border-b border-danger/25 bg-danger-soft px-4 py-2 text-[11.5px] break-words text-danger">
            {shownError}
          </p>
        )}

        {mode === "create" ? (
          <div className="grid sm:grid-cols-[14rem_1fr]">
            <ul className="border-b border-subtle sm:border-r sm:border-b-0">
              {PROJECT_TYPES.map((meta) => {
                const selected = meta.id === type;
                return (
                  <li key={meta.id}>
                    <button
                      type="button"
                      onClick={() => setType(meta.id)}
                      aria-pressed={selected}
                      className={cn(
                        "flex w-full flex-col gap-0.5 border-l-2 px-3 py-2 text-left transition-colors",
                        selected ? "border-accent bg-hover" : "border-transparent hover:bg-hover",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <i
                          className={cn(
                            meta.icon,
                            "text-[12px]",
                            selected ? "text-primary" : "text-tertiary",
                          )}
                        />
                        <span className="text-[12.5px] font-medium text-primary">{meta.name}</span>
                      </span>
                      <span className="truncate pl-5 text-[11px] text-tertiary">{meta.blurb}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="flex min-w-0 flex-col gap-3 p-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="new-project-name" className="text-[11px] text-tertiary">
                  Name
                </label>
                <Input
                  id="new-project-name"
                  autoFocus
                  value={name}
                  placeholder="my-project"
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void create();
                  }}
                />
                <p className="font-mono text-[10.5px] text-faint">
                  Folder <span className="text-secondary">{folderName}</span>
                </p>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-tertiary">Location</span>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate rounded border border-subtle bg-surface px-2 py-1.5 font-mono text-[11px] text-secondary">
                    {parentDir || "Your home folder"}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const dir = await FolderDialog().catch(() => "");
                      if (dir) setParentDir(dir);
                    }}
                  >
                    Browse…
                  </Button>
                </div>
              </div>

              <p className="font-mono text-[10px] leading-relaxed break-words text-faint">
                Creates {selectedType.files.join(" · ")}
              </p>

              <div className="mt-auto flex items-center justify-end gap-2 border-t border-subtle pt-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setMode("list")}
                  disabled={busy}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void create()}
                  disabled={busy || name.trim() === ""}
                >
                  {busy ? "Creating…" : "Create project"}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4">
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" onClick={() => setMode("create")}>
                <i className="bi bi-plus-lg" /> New project…
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void openFolder()}>
                <i className="bi bi-folder2-open" /> Open folder…
              </Button>
            </div>

            <h2 className="mt-4 text-[11px] text-tertiary">Recent</h2>
            {projects.length === 0 ? (
              <p className="mt-2 text-[11.5px] text-tertiary">No projects yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-subtle border-t border-subtle">
                {projects.map((project) => {
                  const meta = projectTypeMeta(project.type);
                  return (
                    <li key={project.rootPath}>
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.rootPath, project.type || undefined)}
                        className="flex w-full items-center gap-3 px-1 py-2 text-left transition-colors hover:bg-hover"
                      >
                        <i className={cn(meta.icon, "shrink-0 text-[12px] text-tertiary")} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[12.5px] font-medium text-primary">
                              {project.name}
                            </span>
                            <span className="shrink-0 rounded-[3px] bg-raised px-1 py-px text-[9.5px] uppercase tracking-wide text-tertiary">
                              {meta.id === GENERIC_PROJECT.id ? "folder" : meta.name}
                            </span>
                          </span>
                          <span className="block truncate font-mono text-[10px] text-faint">
                            {project.rootPath}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10.5px] text-faint">
                          {relativeTime(project.updatedAt)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
