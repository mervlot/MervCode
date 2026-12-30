import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  GoBuild,
  GoCancel,
  GoCrossCompile,
  GoEnvironment,
  GoInitModule,
  GoInstall,
  GoInstallTool,
  GoModDownload,
  GoModTidy,
  GoProjectInfo,
  GoRun,
  GoSelect,
  GoTest,
} from "../../../wailsjs/go/main/App";
import type { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  errorText,
  monoClass,
  panelHeaderClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
} from "./android/shared";
import PathValue from "./PathValue";

interface GoPanelProps {
  onBack: () => void;
  rootPath: string | null;
}

export default function GoPanel({ onBack, rootPath }: GoPanelProps) {
  const [env, setEnv] = useState<main.GoEnvironment | null>(null);
  const [project, setProject] = useState<main.GoProjectInfo | null>(null);
  const [versionToInstall, setVersionToInstall] = useState("");
  const [modulePath, setModulePath] = useState("");
  const [testTarget, setTestTarget] = useState("./...");
  const [buildPkg, setBuildPkg] = useState(".");
  const [runPkg, setRunPkg] = useState(".");
  const [crossOs, setCrossOs] = useState("");
  const [crossArch, setCrossArch] = useState("");
  const [crossOutput, setCrossOutput] = useState("");
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const activeRunIdRef = useRef<string | null>(null);
  const [output, setOutput] = useState("");
  const [outputTitle, setOutputTitle] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installProgress, setInstallProgress] = useState("");
  const [installLog, setInstallLog] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    activeRunIdRef.current = activeRunId;
  }, [activeRunId]);

  const load = useCallback(async () => {
    try {
      const [e, p] = await Promise.all([
        GoEnvironment(rootPath || ""),
        rootPath ? GoProjectInfo(rootPath) : Promise.resolve(null),
      ]);
      setEnv(e);
      setProject(p);
      if (p?.modulePath) {
        setModulePath((prev) => prev || p.modulePath);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoaded(true);
    }
  }, [rootPath]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const offStarted = EventsOn("go:started", (event: { runId?: string; kind?: string } = {}) => {
      if (event.runId) {
        activeRunIdRef.current = event.runId;
        setActiveRunId(event.runId);
      }
    });
    const offOut = EventsOn("go:output", (event: { runId?: string; chunk?: string } = {}) => {
      if (!runningRef.current || !event.chunk) return;
      setOutput((prev) => (prev + event.chunk).slice(-200_000));
    });
    const offDone = EventsOn(
      "go:done",
      (event: { runId?: string; status?: string; error?: string } = {}) => {
        if (event.runId && activeRunIdRef.current && event.runId !== activeRunIdRef.current) {
          return;
        }
        activeRunIdRef.current = null;
        setRunning(false);
        setActiveRunId(null);
        if (event.status && event.status !== "success") {
          setError(event.error || `Go action ${event.status}`);
        } else {
          setMessage("Go action completed.");
        }
        void load();
      },
    );
    const offProg = EventsOn(
      "go:installProgress",
      (event: { message?: string; percent?: number; line?: string; append?: boolean } = {}) => {
        setInstallProgress(event.message || "");
        if (event.line) {
          setInstallLog((prev) =>
            (prev + (event.append ? `${event.line}\n` : event.line)).slice(-80_000),
          );
        }
      },
    );
    return () => {
      offStarted();
      offOut();
      offDone();
      offProg();
    };
  }, [load]);

  const runAction = async (title: string, fn: () => Promise<main.GoResult>) => {
    runningRef.current = true;
    setRunning(true);
    setMessage(null);
    setError(null);
    setOutput("");
    setOutputTitle(title);
    try {
      const res = await fn();
      if (res.output) setOutput(res.output);
      if (!res.success && res.error) setError(res.error);
      if (res.success) setMessage(`${title} completed.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      runningRef.current = false;
      setRunning(false);
      void load();
    }
  };

  const doInstallVersion = async () => {
    const v = versionToInstall.trim();
    if (!v) return;
    setRunning(true);
    setError(null);
    setMessage(null);
    setInstallLog(`$ install Go ${v}\n`);
    setInstallProgress("Starting install...");
    try {
      await GoInstall(v);
      setMessage(`Go ${v} installed and selected.`);
      setVersionToInstall("");
      await load();
    } catch (err) {
      const msg = errorText(err);
      setError(msg);
      setInstallLog((prev) => `${prev}error: ${msg}\n`.slice(-80_000));
    } finally {
      setRunning(false);
      setInstallProgress("");
    }
  };

  const doInstallTool = async (tool: string) => {
    setRunning(true);
    setError(null);
    setMessage(null);
    setInstallLog(`$ install tool ${tool}\n`);
    setInstallProgress(`Installing ${tool}...`);
    try {
      await GoInstallTool(tool);
      setMessage(`${tool} installed.`);
      await load();
    } catch (err) {
      const msg = errorText(err);
      setError(msg);
      setInstallLog((prev) => `${prev}error: ${msg}\n`.slice(-80_000));
    } finally {
      setRunning(false);
      setInstallProgress("");
    }
  };

  const doSelect = async (value: string) => {
    setError(null);
    try {
      await GoSelect(value);
      await load();
      setMessage("Selected Go installation updated.");
    } catch (err) {
      setError(errorText(err));
    }
  };

  const selected = env?.selected;
  const tools = env?.tools || [];
  const installs = env?.installations || [];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-panel text-primary">
      <div className={panelHeaderClass}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onBack}
          title="Back"
          aria-label="Back to Explorer"
          className="text-tertiary hover:text-primary"
        >
          <i className="bi bi-chevron-left text-[14px]" />
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate text-[12.5px] font-medium text-primary">Go</span>
          {selected && (
            <span className="truncate font-mono text-[10.5px] text-tertiary">
              go{selected.version}
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="outline" size="xs"
          onClick={() => {
            setError(null);
            setMessage(null);
            void load();
          }}
          disabled={running}
          title="Refresh Go environment"
        >
          <i className="bi bi-arrow-clockwise text-[11px]" />
          <span className="sr-only">Refresh</span>
        </Button>
      </div>

      <div className="panel-sections min-h-0 flex-1 overflow-y-auto">
        {(message || error || env?.error) && (
          <div className="space-y-1 px-3 pt-2.5">
            {message && (
              <div className="rounded border border-success/25 bg-success/10 px-2.5 py-1.5 text-[11.5px] text-success">
                {message}
              </div>
            )}
            {error && (
              <div className="whitespace-pre-wrap rounded border border-danger/25 bg-danger-soft px-2.5 py-1.5 text-[11.5px] text-danger">
                {error}
              </div>
            )}
            {env?.selected && env.error && (
              <div className="whitespace-pre-wrap rounded border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[11.5px] text-warning">
                {env.error}
              </div>
            )}
          </div>
        )}

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Selected installation</span>
            {selected && (
              <span className="flex items-center gap-1 text-[10px] text-tertiary">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                active
              </span>
            )}
          </div>
          <div className={sectionBodyClass}>
            {!loaded ? (
              <div className="flex items-center gap-2 text-[11.5px] text-tertiary">
                <i className="bi bi-arrow-repeat animate-spin text-[11px]" />
                Detecting Go installations…
              </div>
            ) : selected ? (
              <div className="space-y-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-[12px] font-medium text-primary">
                      Go {selected.version}
                    </span>
                    <span className="shrink-0 rounded border border-subtle bg-surface-2 px-1.5 py-0.5 text-[10px] text-tertiary">
                      {selected.source}
                    </span>
                  </div>
                  <PathValue label="Go executable path" value={selected.path} />
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-[11px]">
                  <dt className="pt-0.5 text-tertiary">GOROOT</dt>
                  <dd className="min-w-0">
                    <PathValue label="GOROOT" value={selected.root} />
                  </dd>
                  <dt className="pt-0.5 text-tertiary">GOPATH</dt>
                  <dd className="min-w-0">
                    {env?.gopath ? (
                      <PathValue label="GOPATH" value={env.gopath} />
                    ) : (
                      <span className="text-[10.5px] text-tertiary">(default)</span>
                    )}
                  </dd>
                  <dt className="pt-0.5 text-tertiary">GOMOD</dt>
                  <dd className="min-w-0">
                    {env?.gomod ? (
                      <PathValue label="go.mod" value={env.gomod} />
                    ) : (
                      <span className="text-[10.5px] text-tertiary">(none)</span>
                    )}
                  </dd>
                  <dt className="pt-0.5 text-tertiary">Platform</dt>
                  <dd className="min-w-0 text-secondary">
                    {env?.goos}/{env?.goarch}
                    <span className="text-tertiary"> · CGO {env?.cgoEnabled ? "on" : "off"}</span>
                  </dd>
                </dl>
              </div>
            ) : (
              <div className="text-[11.5px] text-tertiary">
                No functional Go installation found.
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Install / select</span>
          </div>
          <div className={sectionBodyClass}>
            <div className="flex min-w-0 gap-1.5">
              <Input
                className="flex-1"
                placeholder="Version (e.g. 1.24.4)"
                value={versionToInstall}
                onChange={(e) => setVersionToInstall(e.target.value)}
              />
              <Button
                type="button"
                variant="default" size="xs"
                disabled={running || !versionToInstall.trim()}
                onClick={() => void doInstallVersion()}
              >
                Install
              </Button>
            </div>
            {installs.length > 0 && (
              <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                {installs.map((i) => {
                  const active = selected?.path === i.path;
                  return (
                    <div
                      key={i.path}
                      className={`px-3 py-3 transition-colors ${active ? "bg-accent-soft/40" : ""}`}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <Button
                          type="button" variant="ghost" size="sm"
                          className="h-auto min-w-0 flex-1 items-start justify-start gap-2.5 text-left font-normal"
                          onClick={() => void doSelect(i.path)}
                          disabled={running}
                          title={active ? "Active Go installation" : "Select this Go installation"}
                        >
                          <span
                            className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                              active ? "bg-accent" : "bg-tertiary"
                            }`}
                          />
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="block truncate text-[11.5px] font-medium text-primary">
                              Go {i.version || i.goVersion || "unknown"}
                            </span>
                            <span className="block truncate text-[10px] text-tertiary">
                              {active ? "Active" : "Select to use"}
                            </span>
                          </span>
                        </Button>
                        {!active && (
                          <Button
                            type="button"
                            variant="outline" size="xs"
                            disabled={running}
                            onClick={() => void doSelect(i.path)}
                          >
                            Use
                          </Button>
                        )}
                      </div>
                      <div className="mt-2.5 pl-4">
                        <PathValue label="Go installation path" value={i.path} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Tools</span>
            {tools.length > 0 && (
              <span className="text-[10px] text-tertiary">
                {tools.filter((t) => t.functional).length}/{tools.length} ready
              </span>
            )}
          </div>
          <div className={`${sectionBodyClass} space-y-0`}>
            {tools.length === 0 && (
              <div className="text-[11.5px] text-tertiary">No tool status yet.</div>
            )}
            {tools.length > 0 && (
              <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                {tools.map((tool) => {
                  const statusColor = tool.functional
                    ? "bg-success"
                    : tool.installed
                      ? "bg-warning"
                      : "bg-tertiary";
                  return (
                    <div
                      key={tool.id}
                      className="flex min-w-0 items-start justify-between gap-3 px-3 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusColor}`} />
                          <span className="truncate text-[11.5px] font-medium text-primary">
                            {tool.name}
                          </span>
                          <span className="shrink-0 text-[10px] text-tertiary">
                            {tool.required ? "required" : "optional"}
                          </span>
                        </div>
                        <div
                          className={`truncate text-[10.5px] ${
                            tool.functional
                              ? "text-secondary"
                              : tool.installed
                                ? "text-warning"
                                : "text-tertiary"
                          }`}
                          title={
                            tool.functional
                              ? tool.version || "Installed"
                              : tool.installed
                                ? tool.error || "Broken"
                                : "Missing"
                          }
                        >
                          {tool.functional
                            ? `Installed ${tool.version || ""}`.trim()
                            : tool.installed
                              ? `Broken: ${tool.error || "unknown"}`
                              : "Missing"}
                        </div>
                        {tool.path && <PathValue label={`${tool.name} path`} value={tool.path} />}
                      </div>
                      {!tool.functional && tool.installable && (
                        <Button
                          type="button"
                          variant="outline" size="xs"
                          disabled={running}
                          onClick={() => void doInstallTool(tool.id)}
                        >
                          Install
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Project</span>
            {rootPath ? <span className="text-[10px] text-tertiary">workspace</span> : null}
          </div>
          <div className={sectionBodyClass}>
            {!rootPath ? (
              <div className="text-[11.5px] text-tertiary">
                Open a folder to manage a Go project.
              </div>
            ) : (
              <>
                <div className="space-y-2 text-[11px] leading-relaxed text-tertiary">
                  <PathValue label="Workspace root" value={rootPath} />
                  {project?.hasMod ? (
                    <div className="space-y-1">
                      <div>
                        Module <span className="text-secondary">({project.goVersion || "?"})</span>
                        {project?.vendored ? " · vendored" : ""}
                      </div>
                      <PathValue label="Go module path" value={project.modulePath || ""} />
                    </div>
                  ) : (
                    <div>No go.mod found in root.</div>
                  )}
                  {project?.hasWork && project.workFile ? (
                    <div className="space-y-1">
                      <div>Workspace file</div>
                      <PathValue label="Go workspace file" value={project.workFile} />
                    </div>
                  ) : null}
                </div>

                <div className="flex min-w-0 gap-1.5">
                  <Input
                    className="flex-1"
                    placeholder="module path (for go mod init)"
                    value={modulePath}
                    onChange={(e) => setModulePath(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={running || !modulePath.trim() || !!project?.hasMod}
                    onClick={() =>
                      void runAction("go mod init", () => GoInitModule(rootPath, modulePath.trim()))
                    }
                  >
                    Init
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={running || !rootPath}
                    onClick={() => void runAction("go mod tidy", () => GoModTidy(rootPath))}
                  >
                    Tidy
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={running || !rootPath}
                    onClick={() => void runAction("go mod download", () => GoModDownload(rootPath))}
                  >
                    Download deps
                  </Button>
                </div>

                <div className="space-y-1">
                  <span className="text-[10.5px] text-tertiary">Test target</span>
                  <div className="flex min-w-0 gap-1.5">
                    <Input
                      className="flex-1 font-mono"
                      placeholder="./..."
                      value={testTarget}
                      onChange={(e) => setTestTarget(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="default" size="xs"
                      disabled={running || !rootPath}
                      onClick={() =>
                        void runAction("go test", () =>
                          GoTest(rootPath, testTarget.trim() || "./...", false),
                        )
                      }
                    >
                      Test
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label htmlFor="merv-gopanel-587" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Build package</span>
                    <Input
                      id="merv-gopanel-587"
                      className="font-mono"
                      placeholder="."
                      value={buildPkg}
                      onChange={(e) => setBuildPkg(e.target.value)}
                    />
                  </label>
                  <label htmlFor="merv-gopanel-596" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Run package</span>
                    <Input
                      id="merv-gopanel-596"
                      className="font-mono"
                      placeholder="."
                      value={runPkg}
                      onChange={(e) => setRunPkg(e.target.value)}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={running || !rootPath}
                    onClick={() =>
                      void runAction("go build", () =>
                        GoBuild(rootPath, buildPkg.trim() || ".", ""),
                      )
                    }
                  >
                    Build
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={running || !rootPath}
                    onClick={() =>
                      void runAction("go run", () => GoRun(rootPath, runPkg.trim() || ".", []))
                    }
                  >
                    Run
                  </Button>
                </div>

                <div className="-mx-3 space-y-3 border-y border-subtle px-3 py-3">
                  <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-tertiary">
                    Cross-compile
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input

                      placeholder="GOOS e.g. windows"
                      value={crossOs}
                      onChange={(e) => setCrossOs(e.target.value)}
                    />
                    <Input

                      placeholder="GOARCH e.g. amd64"
                      value={crossArch}
                      onChange={(e) => setCrossArch(e.target.value)}
                    />
                  </div>
                  <div className="flex min-w-0 gap-1.5">
                    <Input
                      className="flex-1"
                      placeholder="output e.g. bin/app.exe"
                      value={crossOutput}
                      onChange={(e) => setCrossOutput(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="outline" size="xs"
                      disabled={
                        running ||
                        !rootPath ||
                        !crossOs.trim() ||
                        !crossArch.trim() ||
                        !crossOutput.trim()
                      }
                      onClick={() =>
                        void runAction("go cross-compile", () =>
                          GoCrossCompile(
                            rootPath,
                            buildPkg.trim() || ".",
                            crossOs.trim(),
                            crossArch.trim(),
                            crossOutput.trim(),
                          ),
                        )
                      }
                    >
                      Build
                    </Button>
                  </div>
                </div>

                {running && activeRunId && (
                  <Button
                    type="button"
                    variant="destructive-outline" size="xs"
                    onClick={() => {
                      void GoCancel(activeRunId);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </>
            )}
          </div>
        </section>

        {(installProgress || installLog) && (
          <section>
            <div className={sectionHeaderClass}>
              <span className={sectionLabelClass}>Install log</span>
              {installProgress && (
                <span className="truncate text-[10px] text-tertiary">{installProgress}</span>
              )}
            </div>
            <div className={sectionBodyClass}>
              {installLog && <pre className={monoClass}>{installLog}</pre>}
            </div>
          </section>
        )}

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Output</span>
            {outputTitle && (
              <span className="truncate text-[10px] text-tertiary">{outputTitle}</span>
            )}
          </div>
          <div className={sectionBodyClass}>
            {output ? (
              <pre className={monoClass}>{output}</pre>
            ) : (
              <div className="text-[11.5px] text-tertiary">No output yet.</div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
