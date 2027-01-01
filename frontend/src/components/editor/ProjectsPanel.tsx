import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  GENERIC_PROJECT,
  PROJECT_TYPES,
  type ProjectSummary,
  type ProjectTypeId,
  projectTypeMeta,
  relativeTime,
} from "../../lib/projects";

export interface ProjectsSidebarApi {
  /** The open project, or null when the picker is showing. */
  current: { rootPath: string; name: string; type: string } | null;
  recent: ProjectSummary[];
  onNewProject: () => void;
  onOpenFolder: () => void;
  onSwitchProject: () => void;
  onExitProject: () => void;
  onChangeType: (type: ProjectTypeId) => void;
  onOpenProject: (rootPath: string) => void;
}

const TYPE_CHOICES = [...PROJECT_TYPES, GENERIC_PROJECT];

/**
 * The sidebar's Projects tab: everything you can do to the project you are
 * in - start another one, open a folder, switch, change its type, or leave it
 * (which brings the project picker back).
 */
export default function ProjectsPanel({ api }: { api: ProjectsSidebarApi }) {
  const { current, recent } = api;
  const meta = projectTypeMeta(current?.type);

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center border-b border-subtle px-3 text-[11px] font-semibold uppercase tracking-wider text-tertiary">
        Projects
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        {current ? (
          <div className="rounded-lg border border-subtle bg-surface px-2.5 py-2">
            <div className="flex items-center gap-2">
              <i className={cn(meta.icon, "shrink-0 text-[13px] text-accent-fg")} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-primary">
                {current.name}
              </span>
              <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-tertiary">
                {meta.id === GENERIC_PROJECT.id ? "folder" : meta.name}
              </span>
            </div>
            <p className="mt-1 truncate font-mono text-[10px] text-faint" title={current.rootPath}>
              {current.rootPath}
            </p>
          </div>
        ) : (
          <p className="rounded-lg border border-subtle bg-surface px-2.5 py-3 text-[11.5px] text-tertiary">
            No project open.
          </p>
        )}

        <div className="mt-2.5 flex flex-col gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={api.onNewProject}
          >
            <i className="bi bi-plus-lg" /> New project…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={api.onOpenFolder}
          >
            <i className="bi bi-folder2-open" /> Open folder…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-primary"
            onClick={api.onSwitchProject}
          >
            <i className="bi bi-arrow-left-right" /> Switch project…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-[12px] font-normal text-secondary hover:text-danger"
            onClick={api.onExitProject}
            disabled={!current}
          >
            <i className="bi bi-box-arrow-right" /> Exit project
          </Button>
        </div>

        {current && (
          <div className="mt-4">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
              Project type
            </h3>
            <p className="mt-1 text-[10.5px] text-faint">
              Decides which toolchain panel the activity bar shows.
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {TYPE_CHOICES.map((choice) => {
                const selected = choice.id === meta.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => api.onChangeType(choice.id)}
                    className={cn(
                      "rounded border px-2 py-1 text-[11px] transition-colors",
                      selected
                        ? "border-accent-border bg-accent-soft text-primary"
                        : "border-subtle bg-surface text-secondary hover:border-subtle-strong hover:bg-hover hover:text-primary",
                    )}
                  >
                    {choice.id === GENERIC_PROJECT.id ? "Folder" : choice.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-4">
          <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
            Recent
          </h3>
          {recent.length === 0 ? (
            <p className="mt-1.5 text-[11px] text-faint">Nothing yet.</p>
          ) : (
            <ul className="mt-1.5 flex flex-col gap-0.5">
              {recent.map((project) => {
                const itemMeta = projectTypeMeta(project.type);
                const isCurrent = current?.rootPath === project.rootPath;
                return (
                  <li key={project.rootPath}>
                    <button
                      type="button"
                      onClick={() => api.onOpenProject(project.rootPath)}
                      title={project.rootPath}
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors",
                        isCurrent
                          ? "bg-accent-soft text-primary"
                          : "text-secondary hover:bg-hover hover:text-primary",
                      )}
                    >
                      <i className={cn(itemMeta.icon, "shrink-0 text-[11px] text-tertiary")} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px]">{project.name}</span>
                        <span className="block truncate text-[10px] text-faint">
                          {relativeTime(project.updatedAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
