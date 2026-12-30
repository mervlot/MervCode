import { useCallback, useEffect, useRef, useState } from "react";
import { SelectField } from "@/components/controls/SelectField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  GetRustConfig,
  InstallTools,
  RustAddDependency,
  RustBuild,
  RustCancel,
  RustCheck,
  RustClean,
  RustClippy,
  RustCreateProject,
  RustEnvironment,
  RustFormat,
  RustRemoveDependency,
  RustRun,
  RustTest,
  SetRustConfig,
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

interface RustPanelProps {
  onBack: () => void;
  rootPath: string | null;
}

type RustProfile = "debug" | "release";

const CREATE_KINDS = [
  { value: "binary", label: "Hello World binary" },
  { value: "cli", label: "CLI app" },
  { value: "library", label: "Library" },
  { value: "workspace", label: "Cargo workspace" },
  { value: "multi-module", label: "Multi-module binary" },
] as const;

function splitFeatures(value: string): string[] {
  return value
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Splits Cargo run arguments without invoking a shell. Quotes group words. */
function splitArgs(value: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (const ch of value) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) args.push(current);
  return args;
}

function joinPath(parent: string, name: string): string {
  const trimmedParent = parent.trim();
  const trimmedName = name.trim();
  if (!trimmedParent || !trimmedName) return "";
  const separator = trimmedParent.includes("\\") ? "\\" : "/";
  const cleanParent = trimmedParent.replace(/[\\/]+$/, "");
  return `${cleanParent}${separator}${trimmedName}`;
}

function toolSummary(tool: main.RustToolStatus): string {
  if (tool.functional) return tool.version ? `Ready · ${tool.version}` : "Ready";
  if (tool.installed) return "Found but not usable";
  return "Not found";
}

export default function RustPanel({ onBack, rootPath }: RustPanelProps) {
  const [env, setEnv] = useState<main.RustEnvironment | null>(null);
  const [cfg, setCfg] = useState<main.RustConfig | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const installingRef = useRef(false);

  const [profile, setProfile] = useState<RustProfile>("debug");
  const [target, setTarget] = useState("");
  const [featuresText, setFeaturesText] = useState("");
  const [pkg, setPkg] = useState("");
  const [runArgs, setRunArgs] = useState("");

  const [output, setOutput] = useState("");
  const [outputTitle, setOutputTitle] = useState("");
  const [activeCommand, setActiveCommand] = useState("");
  const [diagnostics, setDiagnostics] = useState<main.LintDiagnostic[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const [installLog, setInstallLog] = useState("");

  const [depName, setDepName] = useState("");
  const [depVersion, setDepVersion] = useState("");
  const [depPath, setDepPath] = useState("");
  const [depGit, setDepGit] = useState("");
  const [depFeatures, setDepFeatures] = useState("");
  const [depOptional, setDepOptional] = useState(false);
  const [depDev, setDepDev] = useState(false);
  const [depBuild, setDepBuild] = useState(false);
  const [depNoDefault, setDepNoDefault] = useState(false);

  const [createKind, setCreateKind] = useState<string>("binary");
  const [createName, setCreateName] = useState("");
  const [createParent, setCreateParent] = useState(rootPath ?? "");

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    activeRunIdRef.current = activeRunId;
  }, [activeRunId]);

  useEffect(() => {
    setPkg("");
    setCreateParent(rootPath ?? "");
  }, [rootPath]);

  const load = useCallback(
    async (syncForm = false) => {
      try {
        const [nextEnv, nextCfg] = await Promise.all([
          RustEnvironment(rootPath ?? ""),
          syncForm ? GetRustConfig() : Promise.resolve(null),
        ]);
        setEnv(nextEnv);
        if (nextCfg) {
          setCfg(nextCfg);
          setProfile(nextCfg.defaultProfile === "release" ? "release" : "debug");
          setTarget(nextCfg.target || "");
          setFeaturesText((nextCfg.features ?? []).join(", "));
        }
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoaded(true);
      }
    },
    [rootPath],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const offStarted = EventsOn(
      "rust:started",
      (event: { runId?: string; kind?: string; command?: string } = {}) => {
        if (!runningRef.current) return;
        if (event.runId) {
          activeRunIdRef.current = event.runId;
          setActiveRunId(event.runId);
        }
        if (event.command) setActiveCommand(event.command);
      },
    );
    const offOutput = EventsOn(
      "rust:output",
      (event: { runId?: string; chunk?: string } = {}) => {
        if (!runningRef.current || !event.chunk) return;
        if (
          event.runId &&
          activeRunIdRef.current &&
          event.runId !== activeRunIdRef.current
        ) {
          return;
        }
        setOutput((prev) => (prev + event.chunk).slice(-200_000));
      },
    );
    const offDone = EventsOn(
      "rust:done",
      (
        event: {
          runId?: string;
          status?: string;
          diagnostics?: main.LintDiagnostic[];
        } = {},
      ) => {
        if (
          event.runId &&
          activeRunIdRef.current &&
          event.runId !== activeRunIdRef.current
        ) {
          return;
        }
        activeRunIdRef.current = null;
        setActiveRunId(null);
        runningRef.current = false;
        setRunning(false);
        if (Array.isArray(event.diagnostics)) setDiagnostics(event.diagnostics);
      },
    );
    const offInstall = EventsOn(
      "toolchain:installProgress",
      (
        event: {
          tool?: string;
          status?: string;
          message?: string;
          line?: string;
          append?: boolean;
        } = {},
      ) => {
        if (!installingRef.current) return;
        const line =
          event.line ||
          event.message ||
          (event.status ? `${event.tool ?? "Rust"}: ${event.status}` : "");
        if (!line) return;
        setProgress(event.message || event.line || "");
        setInstallLog((prev) =>
          (prev + (event.append ? `${event.line ?? ""}\n` : `${line}\n`)).slice(-80_000),
        );
      },
    );
    return () => {
      offStarted();
      offOutput();
      offDone();
      offInstall();
    };
  }, []);

  const runAction = async (title: string, fn: () => Promise<main.RustResult>) => {
    runningRef.current = true;
    activeRunIdRef.current = null;
    setActiveRunId(null);
    setRunning(true);
    setBusy(title);
    setMessage(null);
    setError(null);
    setOutput("");
    setActiveCommand("");
    setDiagnostics([]);
    setOutputTitle(title);
    try {
      const res = await fn();
      if (res.command) setActiveCommand(res.command);
      if (res.output) setOutput(res.output);
      if (res.diagnostics) setDiagnostics(res.diagnostics);
      if (!res.success && res.error) setError(res.error);
      if (res.success) setMessage(`${title} completed.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      runningRef.current = false;
      setRunning(false);
      activeRunIdRef.current = null;
      setActiveRunId(null);
      setBusy(null);
      void load(false);
    }
  };

  const updateCfg = (patch: Partial<main.RustConfig>) => {
    setCfg((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const saveConfig = async () => {
    if (!cfg || busy) return;
    setBusy("save-config");
    setError(null);
    setMessage(null);
    try {
      const payload: main.RustConfig = {
        ...cfg,
        rustcPath: cfg.rustcPath.trim(),
        cargoPath: cfg.cargoPath.trim(),
        rustupPath: cfg.rustupPath.trim(),
        analyzerPath: cfg.analyzerPath.trim(),
        rustfmtPath: cfg.rustfmtPath.trim(),
        defaultProfile: profile,
        target: target.trim(),
        toolchain: cfg.toolchain.trim(),
        features: splitFeatures(featuresText),
        allFeatures: Boolean(cfg.allFeatures),
      };
      const saved = await SetRustConfig(payload);
      setEnv(saved);
      setCfg(saved.config);
      setProfile(saved.config.defaultProfile === "release" ? "release" : "debug");
      setTarget(saved.config.target || "");
      setFeaturesText((saved.config.features ?? []).join(", "));
      await load(false);
      setMessage(
        "Rust configuration saved. Restart rust-analyzer from the LSP Inspector to apply analyzer setting changes.",
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const installComponents = async () => {
    if (busy) return;
    installingRef.current = true;
    setBusy("install");
    setError(null);
    setMessage(null);
    setProgress("Installing missing Rust components...");
    setInstallLog("");
    try {
      await InstallTools("rust");
      setMessage("Rust components installed.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      installingRef.current = false;
      await load(false);
      setBusy(null);
      setProgress("");
    }
  };

  const createProject = async () => {
    const name = createName.trim();
    const destination = joinPath(createParent, name);
    if (!name || !destination) {
      setError("Enter a project name and parent folder.");
      return;
    }
    await runAction(`create ${createKind} project`, () =>
      RustCreateProject(destination, createKind, name),
    );
  };

  const addDependency = async () => {
    if (!rootPath) {
      setError("Open a Cargo project folder first.");
      return;
    }
    const name = depName.trim();
    const pathValue = depPath.trim();
    const git = depGit.trim();
    if (!name && !pathValue && !git) {
      setError("Enter a dependency name, local path, or Git URL.");
      return;
    }
    if (git && !name) {
      setError("A dependency name is required when adding a Git dependency.");
      return;
    }
    const req: main.RustDependencyRequest = {
      root: rootPath,
      name,
      version: depVersion.trim(),
      path: pathValue,
      git,
      features: splitFeatures(depFeatures),
      optional: depOptional,
      dev: depDev,
      build: depBuild,
      noDefaultFeatures: depNoDefault,
      package: pkg,
    };
    await runAction("add dependency", () => RustAddDependency(req));
  };

  const removeDependency = async () => {
    if (!rootPath) {
      setError("Open a Cargo project folder first.");
      return;
    }
    const name = depName.trim();
    if (!name) {
      setError("Enter the dependency name to remove.");
      return;
    }
    await runAction("remove dependency", () =>
      RustRemoveDependency(rootPath, pkg, name, depDev),
    );
  };

  const cancelActive = async () => {
    if (!activeRunId) return;
    try {
      const cancelled = await RustCancel(activeRunId);
      if (!cancelled) setError("No active Rust action to cancel.");
    } catch (err) {
      setError(errorText(err));
    }
  };

  const selected = env?.selected;
  const tools = env?.tools ?? [];
  const project = env?.project ?? null;
  const packages = project?.packages ?? [];
  const rustupTool = tools.find((tool) => tool.id === "rustup");
  const rustupReady = Boolean(rustupTool?.functional);
  const canInstallComponents = tools.some((tool) => tool.installable && !tool.functional);
  const readyTools = tools.filter((tool) => tool.functional).length;
  const hasCargoProject = Boolean(project?.manifestPath && !project.error);
  const projectBusy = Boolean(busy);
  const createDestination = joinPath(createParent, createName.trim());
  const activeOutput = `${activeCommand ? `$ ${activeCommand}\n` : ""}${output}`;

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
          <span className="truncate text-[12.5px] font-medium text-primary">Rust</span>
          {selected && (
            <span className="truncate font-mono text-[10.5px] text-tertiary">
              rustc {selected.version}
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-tertiary hover:text-primary"
          onClick={() => {
            setError(null);
            setMessage(null);
            void load(false);
          }}
          disabled={projectBusy}
          title="Refresh Rust environment"
        >
          <i className={`bi bi-arrow-clockwise text-[12px] ${projectBusy ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <div className="panel-sections min-h-0 flex-1 overflow-y-auto">
        {(message || error) && (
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
          </div>
        )}

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Selected toolchain</span>
            {selected && (
              <span className="flex items-center gap-1 text-[10px] text-tertiary">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    selected.functional ? "bg-success" : "bg-danger"
                  }`}
                />
                {selected.functional ? "active" : "not usable"}
              </span>
            )}
          </div>
          <div className={sectionBodyClass}>
            {!loaded ? (
              <div className="flex items-center gap-2 text-[11.5px] text-tertiary">
                <i className="bi bi-arrow-repeat animate-spin text-[11px]" />
                Detecting Rust toolchain…
              </div>
            ) : selected ? (
              <div className="space-y-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-[12px] font-medium text-primary">
                      rustc {selected.version || "unknown version"}
                    </span>
                    {selected.source && (
                      <span className="shrink-0 rounded border border-subtle bg-surface-2 px-1.5 py-0.5 text-[10px] text-tertiary">
                        {selected.source}
                      </span>
                    )}
                  </div>
                  <PathValue label="rustc path" value={selected.path} />
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-[11px]">
                  <dt className="pt-0.5 text-tertiary">Cargo</dt>
                  <dd className="min-w-0">
                    {selected.cargoPath ? (
                      <PathValue label="cargo path" value={selected.cargoPath} />
                    ) : (
                      <span className="text-[10.5px] text-tertiary">not found</span>
                    )}
                  </dd>
                  <dt className="pt-0.5 text-tertiary">Rustup</dt>
                  <dd className="min-w-0">
                    {selected.rustupPath ? (
                      <PathValue label="rustup path" value={selected.rustupPath} />
                    ) : (
                      <span className="text-[10.5px] text-tertiary">not found</span>
                    )}
                  </dd>
                  <dt className="pt-0.5 text-tertiary">Root</dt>
                  <dd className="min-w-0">
                    {selected.root ? (
                      <PathValue label="Rust root path" value={selected.root} />
                    ) : (
                      <span className="text-[10.5px] text-tertiary">(unknown)</span>
                    )}
                  </dd>
                </dl>
                {selected.error && (
                  <div className="whitespace-pre-wrap break-words rounded border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                    {selected.error}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-[11.5px] text-tertiary">
                  No Rust toolchain (rustc and cargo) was detected.
                </div>
                {env?.error && (
                  <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-tertiary">
                    {env.error}
                  </div>
                )}
                <div className="space-y-1 rounded border border-subtle bg-canvas p-2.5">
                  <div className="text-[10.5px] text-secondary">Official setup steps:</div>
                  <code className="block whitespace-pre-wrap break-all font-mono text-[10.5px] text-success">
                    {"https://rustup.rs/\nrustup component add rust-analyzer rustfmt clippy"}
                  </code>
                  <div className="text-[10.5px] leading-snug text-tertiary">
                    Install Rust with rustup, restart MervCode, or set explicit tool paths in Cargo
                    settings below.
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Tools</span>
            <span className="text-[10px] text-tertiary">
              {tools.length > 0 ? `${readyTools}/${tools.length} ready` : "probing"}
            </span>
          </div>
          <div className={`${sectionBodyClass} space-y-2.5`}>
            {tools.length === 0 ? (
              <div className="text-[11.5px] text-tertiary">No Rust tool status yet.</div>
            ) : (
              <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                {tools.map((tool) => {
                  const statusColor = tool.functional
                    ? "bg-success"
                    : tool.installed
                      ? "bg-warning"
                      : "bg-tertiary";
                  return (
                    <div key={tool.id} className="min-w-0 space-y-1 px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusColor}`} />
                        <span className="truncate font-mono text-[11.5px] font-medium text-primary">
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
                        title={tool.path || tool.name}
                      >
                        {toolSummary(tool)}
                      </div>
                      {tool.installed && !tool.functional && tool.error && (
                        <div
                          className="break-words whitespace-pre-wrap text-[10px] leading-snug text-warning"
                          title={tool.error}
                        >
                          {tool.error.slice(0, 500)}
                        </div>
                      )}
                      {!tool.functional && tool.path && (
                        <PathValue label={`${tool.name} path`} value={tool.path} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {canInstallComponents ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] leading-snug text-tertiary">
                  rustup is functional and can add missing components.
                </span>
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={projectBusy}
                  onClick={() => void installComponents()}
                >
                  Install missing
                </Button>
              </div>
            ) : (
              tools.some((tool) => !tool.functional && tool.id !== "rustup") && (
                <div className="space-y-1 rounded border border-subtle bg-canvas p-2.5 text-[10.5px] leading-snug text-tertiary">
                  <div>
                    {rustupReady
                      ? "Check the tool errors above and refresh after repairing them."
                      : "Install or repair rustup from https://rustup.rs/, then run:"}
                  </div>
                  {!rustupReady && (
                    <code className="block break-all font-mono text-[10.5px] text-success">
                      rustup component add rust-analyzer rustfmt clippy
                    </code>
                  )}
                  <div>
                    rust-analyzer shims can exist on disk while their component is missing; the probe
                    above checks whether the real component runs.
                  </div>
                </div>
              )
            )}
            {(progress || installLog) && (
              <div className="space-y-1.5">
                {progress && <div className="text-[10.5px] text-secondary">{progress}</div>}
                {installLog && <pre className={monoClass}>{installLog}</pre>}
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Cargo settings</span>
            <Button
              type="button"
              variant="outline" size="xs"
              disabled={!cfg || projectBusy}
              onClick={() => void saveConfig()}
            >
              {busy === "save-config" ? "Saving…" : "Save"}
            </Button>
          </div>
          <div className={sectionBodyClass}>
            {!cfg ? (
              <div className="text-[11.5px] text-tertiary">Loading Rust configuration…</div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <label htmlFor="merv-rustpanel-703" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Profile</span>
                    <SelectField
                      id="merv-rustpanel-703"
                      value={profile}
                      onValueChange={(v) => setProfile(v === "release" ? "release" : "debug")}
                      disabled={projectBusy}
                      options={[
                        { value: "debug", label: "debug" },
                        { value: "release", label: "release" },
                      ]}
                      aria-label="Profile"
                      className="w-full"
                    />
                  </label>
                  <label htmlFor="merv-rustpanel-717" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Target</span>
                    <Input
                      id="merv-rustpanel-717"
                      className="font-mono"
                      placeholder="host default"
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                      disabled={projectBusy}
                    />
                  </label>
                </div>
                <label htmlFor="merv-rustpanel-728" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Toolchain override</span>
                  <Input
                    id="merv-rustpanel-728"
                    className="font-mono"
                    placeholder="e.g. stable or nightly"
                    value={cfg.toolchain}
                    onChange={(e) => updateCfg({ toolchain: e.target.value })}
                    disabled={projectBusy}
                  />
                </label>
                <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[10.5px] text-secondary">
                  <label htmlFor="merv-rustpanel-739" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-739"
                      checked={Boolean(cfg.offline)}
                      onCheckedChange={(checked) => updateCfg({ offline: checked === true })}
                      disabled={projectBusy}
                    />
                    Offline
                  </label>
                  <label htmlFor="merv-rustpanel-747" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-747"
                      checked={Boolean(cfg.locked)}
                      onCheckedChange={(checked) => updateCfg({ locked: checked === true })}
                      disabled={projectBusy}
                    />
                    Locked
                  </label>
                  <label htmlFor="merv-rustpanel-755" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-755"
                      checked={Boolean(cfg.allFeatures)}
                      onCheckedChange={(checked) => updateCfg({ allFeatures: checked === true })}
                      disabled={projectBusy}
                    />
                    All features
                  </label>
                </div>
                <label htmlFor="merv-rustpanel-764" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Features</span>
                  <Input
                    id="merv-rustpanel-764"
                    className="font-mono"
                    placeholder="feature-a, feature-b"
                    value={featuresText}
                    onChange={(e) => setFeaturesText(e.target.value)}
                    disabled={projectBusy || Boolean(cfg.allFeatures)}
                  />
                </label>
                <div className="text-[10px] leading-snug text-tertiary">
                  Profile, target, offline, locked, and features apply to Cargo actions and are
                  saved for rust-analyzer. Restart rust-analyzer from the LSP Inspector after
                  changing analyzer settings.
                </div>
                <details className="rounded border border-subtle bg-canvas/50">
                  <summary className="cursor-pointer px-2.5 py-2 text-[10.5px] text-tertiary select-none hover:text-primary">
                    Custom tool paths
                  </summary>
                  <div className="space-y-2 border-t border-subtle px-2.5 py-2.5">
                    <label htmlFor="merv-rustpanel-784" className="block min-w-0 space-y-1">
                      <span className="block text-[10px] text-tertiary">rustc executable</span>
                      <Input
                        id="merv-rustpanel-784"
                        className="font-mono"
                        placeholder="auto-detect"
                        value={cfg.rustcPath}
                        onChange={(e) => updateCfg({ rustcPath: e.target.value })}
                        disabled={projectBusy}
                      />
                    </label>
                    <label htmlFor="merv-rustpanel-794" className="block min-w-0 space-y-1">
                      <span className="block text-[10px] text-tertiary">cargo executable</span>
                      <Input
                        id="merv-rustpanel-794"
                        className="font-mono"
                        placeholder="auto-detect"
                        value={cfg.cargoPath}
                        onChange={(e) => updateCfg({ cargoPath: e.target.value })}
                        disabled={projectBusy}
                      />
                    </label>
                    <label htmlFor="merv-rustpanel-804" className="block min-w-0 space-y-1">
                      <span className="block text-[10px] text-tertiary">rustup executable</span>
                      <Input
                        id="merv-rustpanel-804"
                        className="font-mono"
                        placeholder="auto-detect"
                        value={cfg.rustupPath}
                        onChange={(e) => updateCfg({ rustupPath: e.target.value })}
                        disabled={projectBusy}
                      />
                    </label>
                    <label htmlFor="merv-rustpanel-814" className="block min-w-0 space-y-1">
                      <span className="block text-[10px] text-tertiary">rust-analyzer executable</span>
                      <Input
                        id="merv-rustpanel-814"
                        className="font-mono"
                        placeholder="auto-detect"
                        value={cfg.analyzerPath}
                        onChange={(e) => updateCfg({ analyzerPath: e.target.value })}
                        disabled={projectBusy}
                      />
                    </label>
                    <label htmlFor="merv-rustpanel-824" className="block min-w-0 space-y-1">
                      <span className="block text-[10px] text-tertiary">rustfmt executable</span>
                      <Input
                        id="merv-rustpanel-824"
                        className="font-mono"
                        placeholder="auto-detect"
                        value={cfg.rustfmtPath}
                        onChange={(e) => updateCfg({ rustfmtPath: e.target.value })}
                        disabled={projectBusy}
                      />
                    </label>
                  </div>
                </details>
              </>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Project</span>
            {rootPath && <span className="truncate text-[10px] text-tertiary">workspace</span>}
          </div>
          <div className={sectionBodyClass}>
            {!rootPath ? (
              <div className="text-[11.5px] text-tertiary">
                Open a folder containing Cargo.toml to inspect a Cargo project.
              </div>
            ) : !loaded ? (
              <div className="flex items-center gap-2 text-[11.5px] text-tertiary">
                <i className="bi bi-arrow-repeat animate-spin text-[11px]" />
                Inspecting Cargo project…
              </div>
            ) : project?.error ? (
              <div className="whitespace-pre-wrap break-words rounded border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                {project.error}
              </div>
            ) : project ? (
              <div className="space-y-2 text-[11px] leading-relaxed text-tertiary">
                <PathValue label="Cargo.toml path" value={project.manifestPath || ""} />
                <div>
                  {project.workspace ? "Cargo workspace" : "Cargo package"}
                  {project.packageName ? ` · ${project.packageName}` : ""}
                  {project.version ? ` ${project.version}` : ""}
                  {project.edition ? ` · edition ${project.edition}` : ""}
                </div>
                {packages.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.07em] text-tertiary">
                      Packages
                    </div>
                    <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                      {packages.map((p) => (
                        <div key={p.manifestPath} className="min-w-0 px-3 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-mono text-[10.5px] text-secondary">
                              {p.name}
                            </span>
                            {p.version && (
                              <span className="shrink-0 text-[10px] text-tertiary">
                                {p.version}
                              </span>
                            )}
                            {p.kind && (
                              <span className="shrink-0 rounded border border-subtle bg-surface-2 px-1 text-[9px] text-tertiary">
                                {p.kind}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  Dependencies:{" "}
                  <span className="text-secondary">
                    {project.dependencies && project.dependencies.length > 0
                      ? project.dependencies.join(", ")
                      : "none"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-[11.5px] text-tertiary">No Cargo project info available.</div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Cargo actions</span>
            {running && activeRunId && (
              <span className="text-[10px] text-tertiary">running</span>
            )}
          </div>
          <div className={sectionBodyClass}>
            {!rootPath || !hasCargoProject ? (
              <div className="text-[11.5px] text-tertiary">
                Open or create a Cargo project in the workspace root to build, run, test, check,
                format, lint, or clean.
              </div>
            ) : (
              <>
                <label htmlFor="merv-rustpanel-927" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Package</span>
                  <SelectField
                    id="merv-rustpanel-927"
                    value={pkg}
                    onValueChange={setPkg}
                    disabled={projectBusy}
                    options={[
                      { value: "", label: "Default / workspace root" },
                      ...packages.map((p) => ({
                        value: p.name,
                        label: `${p.name}${p.kind ? ` (${p.kind})` : ""}`,
                      })),
                    ]}
                    aria-label="Package"
                    className="w-full"
                  />
                </label>
                <label htmlFor="merv-rustpanel-944" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Run arguments</span>
                  <Input
                    id="merv-rustpanel-944"
                    className="font-mono"
                    placeholder="e.g. --name Rust"
                    value={runArgs}
                    onChange={(e) => setRunArgs(e.target.value)}
                    disabled={projectBusy}
                  />
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    variant="outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() =>
                      void runAction("cargo build", () =>
                        RustBuild(rootPath, pkg, profile, target.trim()),
                      )
                    }
                  >
                    Build
                  </Button>
                  <Button
                    type="button"
                    variant="default" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() =>
                      void runAction("cargo run", () =>
                        RustRun(rootPath, pkg, profile, target.trim(), splitArgs(runArgs)),
                      )
                    }
                  >
                    Run
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() =>
                      void runAction("cargo check", () =>
                        RustCheck(rootPath, pkg, profile, target.trim()),
                      )
                    }
                  >
                    Check
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() =>
                      void runAction("cargo test", () =>
                        RustTest(rootPath, pkg, profile, target.trim()),
                      )
                    }
                  >
                    Test
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <Button
                    type="button"
                    variant="outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() =>
                      void runAction("cargo clippy", () =>
                        RustClippy(rootPath, pkg, profile, target.trim()),
                      )
                    }
                  >
                    Clippy
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() => void runAction("cargo fmt", () => RustFormat(rootPath))}
                  >
                    Format
                  </Button>
                  <Button
                    type="button"
                    variant="destructive-outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() => void runAction("cargo clean", () => RustClean(rootPath, pkg))}
                  >
                    Clean
                  </Button>
                </div>
                <div className="text-[10px] leading-snug text-tertiary">
                  Uses profile <span className="font-mono text-secondary">{profile}</span>
                  {target.trim() ? (
                    <>
                      {" "}
                      and target <span className="font-mono text-secondary">{target.trim()}</span>
                    </>
                  ) : (
                    " and the host target"
                  )}
                  . Action output streams below and can be cancelled while running.
                </div>
                {running && activeRunId && (
                  <Button
                    type="button"
                    variant="destructive-outline" size="xs" className="w-full"
                    onClick={() => void cancelActive()}
                  >
                    Cancel running Cargo action
                  </Button>
                )}
              </>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Dependencies</span>
            {hasCargoProject && pkg && (
              <span className="truncate text-[10px] text-tertiary">package {pkg}</span>
            )}
          </div>
          <div className={sectionBodyClass}>
            {!hasCargoProject ? (
              <div className="text-[11.5px] text-tertiary">
                Dependency editing uses Cargo for the selected package.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <label htmlFor="merv-rustpanel-1075" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Name</span>
                    <Input
                      id="merv-rustpanel-1075"
                      className="font-mono"
                      placeholder="crate name"
                      value={depName}
                      onChange={(e) => setDepName(e.target.value)}
                      disabled={projectBusy}
                    />
                  </label>
                  <label htmlFor="merv-rustpanel-1085" className="min-w-0 space-y-1">
                    <span className="block text-[10.5px] text-tertiary">Version</span>
                    <Input
                      id="merv-rustpanel-1085"
                      className="font-mono"
                      placeholder="optional"
                      value={depVersion}
                      onChange={(e) => setDepVersion(e.target.value)}
                      disabled={projectBusy}
                    />
                  </label>
                </div>
                <label htmlFor="merv-rustpanel-1096" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Local path</span>
                  <Input
                    id="merv-rustpanel-1096"
                    className="font-mono"
                    placeholder="path to crate (optional)"
                    value={depPath}
                    onChange={(e) => setDepPath(e.target.value)}
                    disabled={projectBusy}
                  />
                </label>
                <label htmlFor="merv-rustpanel-1106" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Git URL</span>
                  <Input
                    id="merv-rustpanel-1106"
                    className="font-mono"
                    placeholder="https://… (name required)"
                    value={depGit}
                    onChange={(e) => setDepGit(e.target.value)}
                    disabled={projectBusy}
                  />
                </label>
                <label htmlFor="merv-rustpanel-1116" className="block min-w-0 space-y-1">
                  <span className="block text-[10.5px] text-tertiary">Features</span>
                  <Input
                    id="merv-rustpanel-1116"
                    className="font-mono"
                    placeholder="feature-a, feature-b"
                    value={depFeatures}
                    onChange={(e) => setDepFeatures(e.target.value)}
                    disabled={projectBusy}
                  />
                </label>
                <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[10.5px] text-secondary">
                  <label htmlFor="merv-rustpanel-1127" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-1127"
                      checked={depOptional}
                      onCheckedChange={(checked) => setDepOptional(checked === true)}
                      disabled={projectBusy}
                    />
                    Optional
                  </label>
                  <label htmlFor="merv-rustpanel-1135" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-1135"
                      checked={depDev}
                      onCheckedChange={(checked) => setDepDev(checked === true)}
                      disabled={projectBusy}
                    />
                    Dev
                  </label>
                  <label htmlFor="merv-rustpanel-1143" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-1143"
                      checked={depBuild}
                      onCheckedChange={(checked) => setDepBuild(checked === true)}
                      disabled={projectBusy}
                    />
                    Build
                  </label>
                  <label htmlFor="merv-rustpanel-1151" className="flex items-center gap-1.5">
                    <Checkbox
                      id="merv-rustpanel-1151"
                      checked={depNoDefault}
                      onCheckedChange={(checked) => setDepNoDefault(checked === true)}
                      disabled={projectBusy}
                    />
                    No default features
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    variant="default" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() => void addDependency()}
                  >
                    Add dependency
                  </Button>
                  <Button
                    type="button"
                    variant="destructive-outline" size="xs" className="w-full"
                    disabled={projectBusy}
                    onClick={() => void removeDependency()}
                  >
                    Remove dependency
                  </Button>
                </div>
              </>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Create project</span>
          </div>
          <div className={sectionBodyClass}>
            <label htmlFor="merv-rustpanel-1188" className="block min-w-0 space-y-1">
              <span className="block text-[10.5px] text-tertiary">Template</span>
              <SelectField
                id="merv-rustpanel-1188"
                value={createKind}
                onValueChange={setCreateKind}
                disabled={projectBusy}
                options={CREATE_KINDS.map((kind) => ({ value: kind.value, label: kind.label }))}
                aria-label="Template"
                className="w-full"
              />
            </label>
            <label htmlFor="merv-rustpanel-1199" className="block min-w-0 space-y-1">
              <span className="block text-[10.5px] text-tertiary">Package / folder name</span>
              <Input
                id="merv-rustpanel-1199"
                className="font-mono"
                placeholder="hello_world"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                disabled={projectBusy}
              />
            </label>
            <label htmlFor="merv-rustpanel-1209" className="block min-w-0 space-y-1">
              <span className="block text-[10.5px] text-tertiary">Parent folder</span>
              <div className="flex min-w-0 gap-1.5">
                <Input
                  id="merv-rustpanel-1209"
                  className="min-w-0 flex-1 font-mono"
                  placeholder="/path/to/parent"
                  value={createParent}
                  onChange={(e) => setCreateParent(e.target.value)}
                  disabled={projectBusy}
                />
                {rootPath && (
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={projectBusy}
                    onClick={() => setCreateParent(rootPath)}
                  >
                    Workspace
                  </Button>
                )}
              </div>
            </label>
            <div
              className="truncate font-mono text-[10px] text-tertiary"
              title={createDestination || undefined}
            >
              Target: {createDestination || "—"}
            </div>
            <Button
              type="button"
              variant="default" size="xs" className="w-full"
              disabled={projectBusy || !createName.trim() || !createDestination}
              onClick={() => void createProject()}
            >
              Create project
            </Button>
            <div className="text-[10px] leading-snug text-tertiary">
              Creates real Cargo source files. Refuses to overwrite a non-empty directory.
            </div>
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Output</span>
            <span className="truncate text-[10px] text-tertiary">
              {diagnostics.length > 0
                ? `${diagnostics.length} diagnostic${diagnostics.length === 1 ? "" : "s"}`
                : outputTitle}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {activeOutput ? (
              <pre className={monoClass}>{activeOutput}</pre>
            ) : (
              <div className="text-[11.5px] text-tertiary">No output yet.</div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
