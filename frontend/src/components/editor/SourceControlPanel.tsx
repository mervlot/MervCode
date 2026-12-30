import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { GitStatus } from "../../../wailsjs/go/main/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import { FileTabIcon } from "./FileTabIcons";

interface GitFileStatus {
  path: string;
  rel: string;
  status: string;
}

interface GitStatusResult {
  isRepo: boolean;
  branch: string;
  files: GitFileStatus[];
}

interface SourceControlPanelProps {
  rootPath?: string | null;
  onFileOpen: (path: string) => void;
}

function statusMeta(status: string) {
  if (status.includes("A")) return { label: "A", color: "text-success", title: "Added" };
  if (status.includes("D")) return { label: "D", color: "text-danger", title: "Deleted" };
  if (status.includes("R")) return { label: "R", color: "text-accent-fg", title: "Renamed" };
  if (status === "??") return { label: "U", color: "text-tertiary", title: "Untracked" };
  return { label: "M", color: "text-warning", title: "Modified" };
}

export default function SourceControlPanel({ rootPath, onFileOpen }: SourceControlPanelProps) {
  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!rootPath) {
      setStatus(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await GitStatus(rootPath);
      if (requestId !== requestIdRef.current) return;
      setStatus(result);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setError("Couldn't read git status.");
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [rootPath]);

  useEffect(() => {
    setStatus(null);
    void refresh();
  }, [refresh]);

  // Refresh when the workspace watcher reports file changes, debounced so a
  // burst of saves doesn't spawn a git status call per event.
  useEffect(() => {
    if (!rootPath) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = EventsOn("workspace-changed", () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, 300);
    });
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [rootPath, refresh]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-panel text-primary">
      <div className="flex h-9 shrink-0 select-none items-center justify-between border-b border-subtle bg-panel pl-3 pr-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-tertiary">
          Source Control
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => void refresh()}
          title="Refresh"
          aria-label="Refresh source control"
          className="size-6 text-tertiary hover:text-primary"
        >
          <i className={`bi bi-arrow-clockwise text-[12px] ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {error && (
          <div className="mx-2 my-2 rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-[11.5px] text-danger">
            {error}
          </div>
        )}

        {!rootPath && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center text-[11.5px] text-tertiary">
            <i className="bi bi-git text-[18px] text-faint" />
            Open a folder to see source control.
          </div>
        )}

        {rootPath && loading && !status && (
          <div className="flex items-center gap-2 px-3 py-2 text-[11.5px] text-tertiary">
            <i className="bi bi-arrow-repeat animate-spin text-[11px]" />
            Reading repository…
          </div>
        )}

        {rootPath && status && !status.isRepo && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center text-[11.5px] text-tertiary">
            <i className="bi bi-folder2 text-[18px] text-faint" />
            Not a git repository.
          </div>
        )}

        {status?.isRepo && (
          <>
            <div className="flex h-7 items-center gap-1.5 border-b border-subtle px-3 text-[11.5px] text-secondary">
              <i className="bi bi-git shrink-0 text-[11px] text-tertiary" />
              <span className="truncate">{status.branch || "detached"}</span>
              {status.files.length > 0 && (
                <span className="ml-auto shrink-0 rounded bg-chip px-1 text-[10px] leading-4 tabular-nums text-tertiary">
                  {status.files.length}
                </span>
              )}
            </div>

            {status.files.length === 0 ? (
              <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center text-[11.5px] text-tertiary">
                <i className="bi bi-check2 text-[18px] text-faint" />
                No changes.
              </div>
            ) : (
              <div className="py-1">
                <div className="px-3 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-tertiary">
                  Changes
                </div>
                {status.files.map((file) => {
                  const meta = statusMeta(file.status);
                  const name = file.rel.split(/[\\/]/).pop() ?? file.rel;
                  return (
                    <Button
                      type="button"
                      variant="ghost"
                      key={file.path}
                      onClick={() => onFileOpen(file.path)}
                      title={file.rel}
                      className="h-[22px] w-full justify-start gap-1.5 rounded-none px-2.5 text-left text-[12px] font-normal hover:bg-hover"
                    >
                      <span
                        className={`w-3.5 shrink-0 text-center text-[10.5px] font-semibold ${meta.color}`}
                        title={meta.title}
                      >
                        {meta.label}
                      </span>
                      <FileTabIcon name={name} />
                      <span className="min-w-0 truncate text-secondary">{file.rel}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
