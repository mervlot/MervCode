import { useMemo, useState } from "react";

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
 * Same shape as the welcome screens of the IDEs it borrows from (Android
 * Studio's Welcome, IntelliJ's welcome + New Project wizard): a recent list
 * you can click straight into, "New project" with a type to pick, and "Open
 * folder" for something that already exists on disk.
 */
export default function ProjectPicker({
  projects,
  initialMode = "list",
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
    <div className="merv-fade-in flex h-full w-full justify-center overflow-auto bg-app px-6 py-10">
      <div className="w-full max-w-3xl">
        <header className="flex items-center gap-3">
          <div className="text-[22px] font-semibold tracking-tight text-primary">
            M<span className="text-accent-fg">.</span>
          </div>
          <div>
            <h1 className="text-[15px] font-medium text-primary">Projects</h1>
            <p className="text-[11.5px] text-tertiary">
              {mode === "create"
                ? "Pick a type, give it a name, and MervCode scaffolds the folder."
                : "Pick up where you left off, or start something new."}
            </p>
          </div>
        </header>

        {shownError && (
          <div className="mt-4 rounded border border-danger/25 bg-danger-soft px-3 py-2 text-[11.5px] break-words text-danger">
            {shownError}
          </div>
        )}

        {mode === "create" ? (
          <section className="mt-6">
            <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
              Project type
            </h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {PROJECT_TYPES.map((meta) => {
                const selected = meta.id === type;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => setType(meta.id)}
                    aria-pressed={selected}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                      selected
                        ? "border-accent-border bg-accent-soft"
                        : "border-subtle bg-panel hover:border-subtle-strong hover:bg-hover",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <i
                        className={cn(
                          meta.icon,
                          "text-[13px]",
                          selected ? "text-accent-fg" : "text-tertiary",
                        )}
                      />
                      <span className="text-[12.5px] font-medium text-primary">{meta.name}</span>
                    </span>
                    <span className="text-[11px] text-tertiary">{meta.blurb}</span>
                    <span className="truncate font-mono text-[10px] text-faint">
                      {meta.files.join(" · ")}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="new-project-name"
                  className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary"
                >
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
                <span className="text-[10.5px] text-faint">
                  Folder: <span className="font-mono">{folderName}</span>
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
                  Location
                </span>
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
                <span className="text-[10.5px] text-faint">
                  The project is created in a new folder inside this one.
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2">
              <Button
                type="button"
                onClick={() => void create()}
                disabled={busy || name.trim() === ""}
              >
                {busy ? "Creating…" : "Create project"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setMode("list")} disabled={busy}>
                Back
              </Button>
            </div>
          </section>
        ) : (
          <section className="mt-6">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={() => setMode("create")}>
                <i className="bi bi-plus-lg" /> New project…
              </Button>
              <Button type="button" variant="outline" onClick={() => void openFolder()}>
                <i className="bi bi-folder2-open" /> Open folder…
              </Button>
            </div>

            <h2 className="mt-6 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
              Recent
            </h2>
            {projects.length === 0 ? (
              <p className="mt-2 rounded-lg border border-subtle bg-panel px-3 py-6 text-center text-[11.5px] text-tertiary">
                No projects yet. Create one, or open a folder you already have.
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1">
                {projects.map((project) => {
                  const meta = projectTypeMeta(project.type);
                  return (
                    <li key={project.rootPath}>
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.rootPath, project.type || undefined)}
                        className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-left transition-colors hover:border-subtle hover:bg-hover"
                      >
                        <i className={cn(meta.icon, "shrink-0 text-[13px] text-tertiary")} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[12.5px] font-medium text-primary">
                              {project.name}
                            </span>
                            <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-tertiary">
                              {meta.id === GENERIC_PROJECT.id ? "folder" : meta.name}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[10px] text-faint">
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
          </section>
        )}
      </div>
    </div>
  );
}
