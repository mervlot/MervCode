import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SelectField } from "@/components/controls/SelectField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DetectJDKs,
  GradleBuild,
  GradleCancel,
  GradleClean,
  GradleInfo,
  GradleInstall,
  GradleSync,
  GradleTasks,
  GradleTest,
  JavaEnv,
  KotlinEnvironment,
  KPMAdd,
  KPMInfo,
  KPMInit,
  KPMKill,
  KPMManifest,
  KPMRemove,
  KPMRun,
  KPMTasks,
  ResolveJDK,
  SetJVMConfig,
} from "../../../wailsjs/go/main/App";
import { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  errorText,
  monoClass,
  panelHeaderClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
  shortPath,
} from "./android/shared";
import PathValue from "./PathValue";

interface JvmPanelProps {
  onBack: () => void;
  rootPath: string | null;
}

const OFFLINE_HINT =
  "Offline mode never touches the network. Turn it off when adding or resolving new dependencies.";

function jdkLabel(jdk: main.JDKInfo): string {
  const vendor = jdk.vendor ? `${jdk.vendor} ` : "";
  return `${vendor}${jdk.version || `Java ${jdk.major}`} — ${shortPath(jdk.home, 42)}`;
}

export default function JvmPanel({ onBack, rootPath }: JvmPanelProps) {
  const [env, setEnv] = useState<main.JavaEnvironment | null>(null);
  const [config, setConfig] = useState<main.JVMConfig | null>(null);
  const [jdks, setJdks] = useState<main.JDKInfo[]>([]);
  const [resolved, setResolved] = useState<main.JDKInfo | null>(null);
  const [jdkError, setJdkError] = useState<string | null>(null);
  const [kotlinEnv, setKotlinEnv] = useState<main.KotlinEnvironment | null>(null);
  const [kotlinEnvError, setKotlinEnvError] = useState<string | null>(null);
  const [kotlinLspPath, setKotlinLspPath] = useState("");

  const [gradle, setGradle] = useState<main.GradleProjectInfo | null>(null);
  const [gradleTasksList, setGradleTasksList] = useState<string[]>([]);
  const [installVersion, setInstallVersion] = useState("");
  const [gradleInstallProgress, setGradleInstallProgress] = useState("");

  const [kpm, setKpm] = useState<main.KPMStatus | null>(null);
  const [manifest, setManifest] = useState<main.KPMManifest | null>(null);
  const [kpmTasksList, setKpmTasksList] = useState<string[]>([]);
  const [coordinateToAdd, setCoordinateToAdd] = useState("");
  const [coordinateToRemove, setCoordinateToRemove] = useState("");
  const [kpmTask, setKpmTask] = useState("");
  const [initName, setInitName] = useState("");
  const [initGroup, setInitGroup] = useState("com.example");
  const [initVersion, setInitVersion] = useState("1.0.0");

  const [running, setRunning] = useState<"gradle" | "gradle-install" | "kpm" | null>(null);
  const runningRef = useRef(false);
  const [outputTitle, setOutputTitle] = useState("");
  const [output, setOutput] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    runningRef.current = running !== null;
  }, [running]);

  useEffect(() => {
    setKotlinLspPath(config?.kotlinLspPath ?? "");
  }, [config?.kotlinLspPath]);

  useEffect(() => {
    const offGradle = EventsOn(
      "gradle:output",
      (event: { runId?: string; chunk?: string } = {}) => {
        if (!runningRef.current || !event.chunk) return;
        setOutput((prev) => (prev + event.chunk).slice(-200_000));
      },
    );
    const offGradleInstall = EventsOn(
      "gradle:installProgress",
      (event: { status?: string; message?: string; percent?: number } = {}) => {
        if (event.message) setGradleInstallProgress(event.message);
      },
    );
    const offKpm = EventsOn("kpm:output", (event: { runId?: string; chunk?: string } = {}) => {
      if (!runningRef.current || !event.chunk) return;
      setOutput((prev) => (prev + event.chunk).slice(-200_000));
    });
    return () => {
      offGradle();
      offGradleInstall();
      offKpm();
    };
  }, []);

  const loadEnvironment = useCallback(async () => {
    setError(null);
    setKotlinEnvError(null);
    try {
      const [javaEnv, detected, resolvedJdk, kotlinEnvironment] = await Promise.all([
        JavaEnv(),
        DetectJDKs(),
        ResolveJDK().catch((err: unknown) => {
          setJdkError(errorText(err));
          return null;
        }),
        KotlinEnvironment().catch((err: unknown) => {
          setKotlinEnvError(errorText(err));
          return null;
        }),
      ]);
      setEnv(javaEnv);
      setConfig(javaEnv.config);
      setJdks(detected);
      setResolved(resolvedJdk);
      if (resolvedJdk) setJdkError(null);
      setKotlinEnv(kotlinEnvironment);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const loadGradle = useCallback(async () => {
    if (!rootPath) {
      setGradle(null);
      return;
    }
    try {
      let info = await GradleInfo(rootPath);
      // Gradle needs a background import to discover modules; only ask for
      // the task list when the build is usable, otherwise the list is noise
      // on top of the sync error.
      setGradle(info);
      // Only ask for tasks when this folder actually is a Gradle project.
      // Managed Gradle being installed does not make an arbitrary folder a
      // Gradle build, and `gradle tasks` on one can take tens of seconds.
      if (info.isGradle && info.status?.available) {
        const tasks = await GradleTasks(rootPath).catch(() => [] as string[]);
        setGradleTasksList(tasks);
        info = await GradleInfo(rootPath);
        setGradle(info);
      } else {
        setGradleTasksList([]);
      }
    } catch (err) {
      setError(errorText(err));
      setGradle(null);
    }
  }, [rootPath]);

  const loadKpm = useCallback(async () => {
    if (!rootPath) {
      setKpm(null);
      setManifest(null);
      return;
    }
    try {
      const info = await KPMInfo(rootPath);
      setKpm(info);
      if (info.isProject) {
        const [m, tasks] = await Promise.all([
          KPMManifest(rootPath).catch(() => null),
          KPMTasks(rootPath).catch(() => [] as string[]),
        ]);
        setManifest(m);
        setKpmTasksList(tasks);
        setKpmTask((prev) => prev || tasks[0] || "");
      } else {
        setManifest(null);
        setKpmTasksList([]);
      }
    } catch (err) {
      setError(errorText(err));
      setKpm(null);
      setManifest(null);
    }
  }, [rootPath]);

  useEffect(() => {
    void loadEnvironment();
  }, [loadEnvironment]);

  useEffect(() => {
    void loadGradle();
  }, [loadGradle]);

  useEffect(() => {
    void loadKpm();
  }, [loadKpm]);

  const saveConfig = useCallback(
    async (patch: Partial<main.JVMConfig>) => {
      const current = config ?? env?.config;
      if (!current) return;
      setError(null);
      try {
        const payload = main.JVMConfig.createFrom({ ...current, ...patch });
        const saved = await SetJVMConfig(payload);
        setConfig(saved);
        // JDK / Gradle / offline changes affect resolution, so refresh.
        await loadEnvironment();
        await loadGradle();
        await loadKpm();
      } catch (err) {
        setError(errorText(err));
      }
    },
    [config, env?.config, loadEnvironment, loadGradle, loadKpm],
  );

  const finishGradle = useCallback((title: string, result: main.GradleResult) => {
    setOutput(result.output || "(no output)");
    setOutputTitle(title);
    if (result.ok) {
      setMessage(`${title} succeeded in ${(result.durationMs / 1000).toFixed(1)}s.`);
    } else if (result.cancelled) {
      setMessage(`${title} cancelled.`);
    } else if (result.timedOut) {
      setMessage(`${title} timed out.`);
    } else {
      setMessage(`${title} failed (exit ${result.exitCode}).`);
    }
  }, []);

  const runGradle = useCallback(
    async (title: string, action: () => Promise<main.GradleResult>) => {
      if (running) return;
      setRunning("gradle");
      setOutput("");
      setOutputTitle(title);
      setMessage(null);
      setError(null);
      try {
        // Give the event listener a chance to see the run start before the
        // backend floods it with output chunks.
        runningRef.current = true;
        const result = await action();
        finishGradle(title, result);
        await loadGradle();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setRunning(null);
      }
    },
    [finishGradle, loadGradle, running],
  );

  const finishKpm = useCallback((title: string, result: main.KPMResult) => {
    setOutput(result.output || "(no output)");
    setOutputTitle(title);
    if (result.ok) {
      setMessage(`${title} succeeded in ${(result.durationMs / 1000).toFixed(1)}s.`);
    } else if (result.cancelled) {
      setMessage(`${title} cancelled.`);
    } else {
      setMessage(`${title} failed (exit ${result.exitCode}).`);
    }
  }, []);

  const runKpm = useCallback(
    async (title: string, action: () => Promise<main.KPMResult>) => {
      if (running) return;
      setRunning("kpm");
      setOutput("");
      setOutputTitle(title);
      setMessage(null);
      setError(null);
      try {
        runningRef.current = true;
        const result = await action();
        finishKpm(title, result);
        await loadKpm();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setRunning(null);
      }
    },
    [finishKpm, loadKpm, running],
  );

  const jdkOptions = useMemo(() => {
    const options = jdks.map((jdk) => ({ value: jdk.home, label: jdkLabel(jdk) }));
    if (resolved && !options.some((o) => o.value === resolved.home)) {
      options.unshift({ value: resolved.home, label: jdkLabel(resolved) });
    }
    return options;
  }, [jdks, resolved]);

  const gradleStatus = gradle?.status ?? env?.gradle;
  const offline = config?.offline ?? env?.config.offline ?? false;
  const kpmOffline = config?.kpmOffline ?? env?.config.kpmOffline ?? false;
  const busy = running !== null;
  const installingGradle = running === "gradle-install";
  const projectReady = Boolean(rootPath);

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
          <span className="truncate text-[12.5px] font-medium text-primary">Java &amp; Kotlin</span>
          <span className="truncate font-mono text-[10.5px] text-tertiary">
            {resolved ? `JDK ${resolved.major}` : "No JDK"}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          onClick={() => {
            void loadEnvironment();
            void loadGradle();
            void loadKpm();
          }}
          title="Refresh Java & Kotlin environment"
          aria-label="Refresh Java and Kotlin environment"
          className="text-tertiary hover:text-primary disabled:opacity-40"
        >
          <i className={`bi bi-arrow-clockwise text-[12px] ${busy ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <div className="panel-sections min-h-0 flex-1 overflow-y-auto">
        {/* ── JDK ─────────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>JDK</span>
            <span className="text-[11px] text-tertiary">
              {resolved ? `Java ${resolved.major}` : "not resolved"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            <div className="space-y-1">
              <div className="text-xs text-secondary">
                Language server JDK:{" "}
                <span className="text-primary">
                  {resolved ? `${resolved.vendor || "JDK"} ${resolved.version}` : "—"}
                </span>
              </div>
              {resolved && (
                <div className="space-y-1">
                  <PathValue label="Resolved JDK home" value={resolved.home} />
                  <div className="text-[10.5px] text-tertiary">Source: {resolved.source}</div>
                </div>
              )}
              {jdkError && <div className="text-[11.5px] text-warning">{jdkError}</div>}
              {!resolved && (
                <div className="text-[11.5px] text-danger">
                  No compatible JDK found. Install JDK 17+ or set one below.
                </div>
              )}
            </div>
            <label htmlFor="merv-jvmpanel-390" className="block space-y-1">
              <span className="text-[11.5px] text-tertiary">Preferred JDK</span>
              <SelectField
                id="merv-jvmpanel-390"
                value={config?.jdkPath || ""}
                disabled={busy || !config}
                onValueChange={(v) => void saveConfig({ jdkPath: v })}
                options={[
                  { value: "", label: "Auto-detect (JAVA_HOME → PATH → discovered)" },
                  ...jdkOptions,
                ]}
                aria-label="Preferred JDK"
                className="w-full"
              />
            </label>
            <div className="grid grid-cols-2 gap-2 text-[11.5px] text-tertiary">
              <div>
                JDTLS:{" "}
                <span className={env?.jdtlsAvailable ? "text-success" : "text-danger"}>
                  {env?.jdtlsAvailable ? "available" : "missing"}
                </span>
                {/* The server runs on its own JDK - it may differ from the
                    project JDK above, and it has a floor of its own. */}
                {env?.jdtlsRequiredJava ? (
                  <span className="text-faint"> · needs JDK {env.jdtlsRequiredJava}+</span>
                ) : null}
              </div>
              <div>
                Kotlin LSP:{" "}
                <span className={env?.kotlinAvailable ? "text-success" : "text-danger"}>
                  {env?.kotlinAvailable ? "available" : "missing"}
                </span>
              </div>
            </div>
            {env?.jdtlsRunJdk && (
              <div className="space-y-1">
                <div className="text-[11.5px] text-tertiary">
                  Language server JDK:{" "}
                  <span className="text-primary">
                    {env.jdtlsRunJdk.vendor || "JDK"} {env.jdtlsRunJdk.version}
                  </span>
                </div>
                <PathValue label="Server JDK home" value={env.jdtlsRunJdk.home} />
              </div>
            )}
            {env?.jdtlsError && (
              <div className="text-[11.5px] break-words text-danger">JDTLS: {env.jdtlsError}</div>
            )}
            {env?.kotlinError && (
              <div className="text-[11.5px] text-danger">Kotlin: {env.kotlinError}</div>
            )}
          </div>
        </section>

        {/* ── Kotlin ──────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Kotlin</span>
            <span
              className={`text-[11px] ${
                kotlinEnv?.languageServer?.functional ? "text-success" : "text-warning"
              }`}
            >
              {kotlinEnv
                ? kotlinEnv.languageServer?.functional
                  ? kotlinEnv.languageServer.version
                    ? `LSP ${kotlinEnv.languageServer.version}`
                    : "LSP ready"
                  : "LSP unavailable"
                : kotlinEnvError
                  ? "error"
                  : "checking…"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {kotlinEnvError && (
              <div className="whitespace-pre-wrap text-[11.5px] text-danger">{kotlinEnvError}</div>
            )}
            {!kotlinEnv && !kotlinEnvError && (
              <div className="text-[11.5px] text-tertiary">Reading Kotlin environment…</div>
            )}
            {kotlinEnv && (
              <div className="space-y-3">
                <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                  {kotlinEnv.components.map((component) => {
                    const ready = component.installed && component.functional;
                    return (
                      <div
                        key={component.id}
                        className="flex items-start gap-2.5 px-3 py-3 text-[11.5px]"
                      >
                        <span
                          className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                            ready ? "bg-success" : component.required ? "bg-danger" : "bg-warning"
                          }`}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-baseline gap-2">
                            <span className="text-secondary">{component.name}</span>
                            {component.version && (
                              <span className="font-mono text-[10.5px] text-tertiary">
                                {component.version}
                              </span>
                            )}
                          </div>
                          {ready && component.path && (
                            <PathValue label={`${component.name} path`} value={component.path} />
                          )}
                          {!component.functional && component.error && (
                            <div className="text-[10.5px] break-words text-warning">
                              {component.error}
                            </div>
                          )}
                          {!ready && component.installHint && (
                            <div className="text-[10.5px] leading-relaxed break-words text-tertiary">
                              {component.installHint}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10.5px] leading-snug text-tertiary">
                  Kotlin toolchain components are installed outside MervCode. Use the paths above or
                  configure overrides below.
                </p>
              </div>
            )}
            <label htmlFor="merv-jvmpanel-502" className="block space-y-1">
              <span className="text-[11.5px] text-tertiary">Kotlin LSP directory override</span>
              <div className="flex min-w-0 gap-1.5">
                <Input
                  id="merv-jvmpanel-502"

                  value={kotlinLspPath}
                  placeholder="Auto-detect bundled runtime/kotlin/kotlin-lsp-<platform>"
                  disabled={busy || !config}
                  spellCheck={false}
                  onChange={(e) => setKotlinLspPath(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={
                    busy || !config || kotlinLspPath.trim() === (config.kotlinLspPath ?? "")
                  }
                  onClick={() => void saveConfig({ kotlinLspPath: kotlinLspPath.trim() })}
                >
                  Save
                </Button>
              </div>
            </label>
          </div>
        </section>

        {/* ── Gradle ──────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Gradle</span>
            <span
              className={`text-[11px] ${gradleStatus?.available ? "text-success" : "text-danger"}`}
            >
              {gradleStatus?.available
                ? `${gradleStatus.source}${gradleStatus.version ? ` ${gradleStatus.version}` : ""}`
                : "unavailable"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {!projectReady && (
              <div className="text-[11.5px] text-tertiary">Open a folder to inspect Gradle.</div>
            )}
            {projectReady && gradleStatus && (
              <>
                <div className="space-y-2">
                  <div className="text-[11px] text-tertiary">
                    <span className="mb-1 block">Command</span>
                    {gradleStatus.command ? (
                      <PathValue label="Gradle command" value={gradleStatus.command} />
                    ) : (
                      <span className="font-mono text-[10.5px]">—</span>
                    )}
                  </div>
                  {gradleStatus.javaHome && (
                    <div className="text-[11px] text-tertiary">
                      <span className="mb-1 block">Java home</span>
                      <PathValue label="Gradle Java home" value={gradleStatus.javaHome} />
                    </div>
                  )}
                  {gradleStatus.wrapper && (
                    <div className="text-[11px] text-tertiary">
                      <span className="mb-1 block">Wrapper</span>
                      <PathValue label="Gradle wrapper" value={gradleStatus.wrapper} />
                    </div>
                  )}
                </div>
                {gradleStatus.error && (
                  <div className="text-[11.5px] text-danger">{gradleStatus.error}</div>
                )}
                {gradle && !gradle.isGradle && (
                  <div className="text-[11.5px] text-warning">
                    No build.gradle(.kts) or settings.gradle(.kts) found at the workspace root.
                  </div>
                )}
                {gradle?.modules?.length ? (
                  <div className="space-y-1 text-[11px] text-tertiary">
                    <div>Modules ({gradle.modules.length})</div>
                    <div className="flex flex-wrap gap-1">
                      {gradle.modules.slice(0, 6).map((m) => (
                        <span
                          key={m.path}
                          className="max-w-full truncate rounded border border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-secondary"
                          title={m.path}
                        >
                          {m.path}
                        </span>
                      ))}
                      {gradle.modules.length > 6 && (
                        <span className="text-[10px] text-tertiary">
                          +{gradle.modules.length - 6} more
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}
                <label htmlFor="merv-jvmpanel-597" className="flex items-center gap-2 text-[11.5px] text-secondary">
                  <Checkbox
                    id="merv-jvmpanel-597"
                    checked={offline}
                    disabled={busy || !config}
                    onCheckedChange={(checked) => void saveConfig({ offline: checked === true })}
                  />
                  Offline mode
                </label>
                <div className="text-[11px] text-tertiary">{OFFLINE_HINT}</div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="default" size="xs"
                    disabled={busy}
                    onClick={() => void runGradle("Build", () => GradleBuild(rootPath ?? "", []))}
                  >
                    Build
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={busy}
                    onClick={() => void runGradle("Test", () => GradleTest(rootPath ?? "", []))}
                  >
                    Test
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={busy}
                    onClick={() => void runGradle("Sync", () => GradleSync(rootPath ?? ""))}
                  >
                    Sync
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={busy}
                    onClick={() => void runGradle("Clean", () => GradleClean(rootPath ?? ""))}
                  >
                    Clean
                  </Button>
                  <Button
                    type="button"
                    variant="destructive-outline" size="xs"
                    disabled={running !== "gradle"}
                    onClick={() => void GradleCancel()}
                  >
                    Cancel
                  </Button>
                </div>
                {gradleTasksList.length > 0 && (
                  <details className="-mx-3 border-y border-subtle">
                    <summary className="cursor-pointer px-3 py-2.5 text-[11.5px] text-tertiary">
                      Tasks ({gradleTasksList.length})
                    </summary>
                    <div className="max-h-48 overflow-auto border-t border-subtle">
                      {gradleTasksList.map((task) => (
                        <Button
                          type="button" variant="ghost" size="sm"
                          key={task}
                          disabled={busy}
                          className="block h-auto w-full justify-start px-3 py-2 text-left font-mono text-[11px] font-normal text-secondary disabled:opacity-40"
                          onClick={() =>
                            void runGradle(task, () => GradleBuild(rootPath ?? "", [task]))
                          }
                        >
                          {task}
                        </Button>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
            {projectReady && !gradleStatus && (
              <div className="text-[11.5px] text-tertiary">Reading Gradle status…</div>
            )}
            <div className="-mx-3 space-y-3 border-t border-subtle px-3 pt-3">
              <div className="flex items-end gap-2">
                <label htmlFor="merv-jvmpanel-677" className="min-w-0 flex-1 space-y-1">
                  <span className="text-[11.5px] text-tertiary">
                    Install managed Gradle (default 9.9.4)
                  </span>
                  <Input
                    id="merv-jvmpanel-677"

                    value={installVersion}
                    placeholder="9.9.4"
                    disabled={busy}
                    onChange={(e) => setInstallVersion(e.target.value)}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={busy}
                  onClick={() => {
                    const version = installVersion.trim();
                    setRunning("gradle-install");
                    runningRef.current = true;
                    setGradleInstallProgress("");
                    setMessage(null);
                    setError(null);
                    void GradleInstall(version)
                      .then(async (status) => {
                        setMessage(
                          status.available
                            ? `Gradle ${status.version || version || "managed"} ready (${status.source}).`
                            : status.error || "Install finished but Gradle is still unavailable.",
                        );
                        await loadEnvironment();
                        await loadGradle();
                      })
                      .catch((err: unknown) => setError(errorText(err)))
                      .finally(() => {
                        runningRef.current = false;
                        setRunning(null);
                      });
                  }}
                >
                  {installingGradle ? "Installing…" : "Install"}
                </Button>
              </div>
              {gradleInstallProgress && (
                <div className="text-[11px] break-words text-tertiary">{gradleInstallProgress}</div>
              )}
              <p className="text-[10.5px] leading-snug text-tertiary">
                Managed Gradle is downloaded from gradle.org, checksum-verified, and stored in
                MervCode&apos;s data directory. It works even without an open project.
              </p>
            </div>
          </div>
        </section>

        {/* ── KPM ─────────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>KPM</span>
            <span className={`text-[11px] ${kpm?.available ? "text-success" : "text-danger"}`}>
              {kpm?.available ? (kpm.version ? `v${kpm.version}` : "available") : "not installed"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {kpm?.path && <PathValue label="KPM path" value={kpm.path} />}
            {kpm?.error && <div className="text-[11.5px] text-danger">{kpm.error}</div>}
            {kpm?.available && (
              <>
                <label htmlFor="merv-jvmpanel-744" className="flex items-center gap-2 text-[11.5px] text-secondary">
                  <Checkbox
                    id="merv-jvmpanel-744"
                    checked={kpmOffline}
                    disabled={busy || !config}
                    onCheckedChange={(checked) => void saveConfig({ kpmOffline: checked === true })}
                  />
                  KPM offline mode
                </label>
                {kpm.isProject ? (
                  <>
                    <div className="text-[11.5px] text-secondary">
                      {manifest?.name || "project"}
                      {manifest?.version ? ` ${manifest.version}` : ""}
                      {manifest?.group ? ` · ${manifest.group}` : ""}
                    </div>
                    <div className="space-y-1 text-[11px] text-tertiary">
                      <div>Lockfile: {kpm.hasLock ? "present" : "missing"}</div>
                      {kpm.cacheDir ? (
                        <PathValue label="KPM cache directory" value={kpm.cacheDir} />
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant="default" size="xs"
                        disabled={busy || !kpmTask}
                        onClick={() =>
                          void runKpm(`kpm ${kpmTask}`, () => KPMRun(rootPath ?? "", kpmTask, []))
                        }
                      >
                        Run task
                      </Button>
                      <Button
                        type="button"
                        variant="destructive-outline" size="xs"
                        disabled={running !== "kpm"}
                        onClick={() => void KPMKill()}
                      >
                        Cancel
                      </Button>
                    </div>
                    <div className="flex min-w-0 gap-1.5">
                      <SelectField
                        value={kpmTask}
                        disabled={busy || kpmTasksList.length === 0}
                        onValueChange={setKpmTask}
                        options={
                          kpmTasksList.length === 0
                            ? [{ value: "", label: "No tasks" }]
                            : kpmTasksList.map((task) => ({ value: task, label: task }))
                        }
                        aria-label="KPM task"
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11.5px] text-tertiary">Dependencies</div>
                      {(manifest?.dependencies && Object.keys(manifest.dependencies).length > 0) ||
                      (manifest?.devDependencies &&
                        Object.keys(manifest.devDependencies).length > 0) ? (
                        <ul className="space-y-0.5">
                          {Object.entries(manifest?.dependencies ?? {}).map(([name, ver]) => (
                            <li
                              key={`dep-${name}`}
                              className="font-mono text-[11px] text-secondary"
                            >
                              {name}: {String(ver)}
                            </li>
                          ))}
                          {Object.entries(manifest?.devDependencies ?? {}).map(([name, ver]) => (
                            <li key={`dev-${name}`} className="font-mono text-[11px] text-tertiary">
                              {name}: {String(ver)} (dev)
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="text-[11px] text-tertiary">No dependencies recorded.</div>
                      )}
                    </div>
                    <div className="flex min-w-0 gap-1.5">
                      <Input

                        placeholder="group:artifact:version"
                        value={coordinateToAdd}
                        disabled={busy}
                        onChange={(e) => setCoordinateToAdd(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="outline" size="xs"
                        disabled={busy || !coordinateToAdd.trim()}
                        onClick={() => {
                          const coordinate = coordinateToAdd.trim();
                          void runKpm(`kpm add ${coordinate}`, () =>
                            KPMAdd(rootPath ?? "", coordinate),
                          ).then(() => setCoordinateToAdd(""));
                        }}
                      >
                        Add
                      </Button>
                    </div>
                    <div className="flex min-w-0 gap-1.5">
                      <Input

                        placeholder="coordinate to remove"
                        value={coordinateToRemove}
                        disabled={busy}
                        onChange={(e) => setCoordinateToRemove(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="destructive-outline" size="xs"
                        disabled={busy || !coordinateToRemove.trim()}
                        onClick={() => {
                          const coordinate = coordinateToRemove.trim();
                          void runKpm(`kpm remove ${coordinate}`, () =>
                            KPMRemove(rootPath ?? "", coordinate),
                          ).then(() => setCoordinateToRemove(""));
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[11.5px] text-tertiary">
                      No kpm.json in this folder. Create a KPM project:
                    </div>
                    <Input

                      placeholder="project name"
                      value={initName}
                      disabled={busy || !projectReady}
                      onChange={(e) => setInitName(e.target.value)}
                    />
                    <div className="flex min-w-0 gap-1.5">
                      <Input

                        placeholder="group"
                        value={initGroup}
                        disabled={busy || !projectReady}
                        onChange={(e) => setInitGroup(e.target.value)}
                      />
                      <Input

                        placeholder="version"
                        value={initVersion}
                        disabled={busy || !projectReady}
                        onChange={(e) => setInitVersion(e.target.value)}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="default" size="xs"
                      disabled={busy || !projectReady}
                      onClick={() =>
                        void runKpm("kpm init", () =>
                          KPMInit(
                            main.KPMInitRequest.createFrom({
                              root: rootPath ?? "",
                              name: initName.trim(),
                              group: initGroup.trim(),
                              version: initVersion.trim(),
                            }),
                          ),
                        )
                      }
                    >
                      Initialise KPM project
                    </Button>
                  </>
                )}
              </>
            )}
            {!kpm && projectReady && (
              <div className="text-[11.5px] text-tertiary">Looking for a KPM binary…</div>
            )}
          </div>
        </section>

        {/* ── Output ──────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>{outputTitle || "Output"}</span>
            {output && (
              <Button
                type="button"
                variant="outline" size="xs"
                onClick={() => {
                  setOutput("");
                  setOutputTitle("");
                }}
              >
                Clear
              </Button>
            )}
          </div>
          <div className={sectionBodyClass}>
            {message && (
              <div
                className={`text-[11.5px] ${
                  message.includes("succeeded") ? "text-success" : "text-warning"
                }`}
              >
                {message}
              </div>
            )}
            {error && <div className="text-[11.5px] text-danger">{error}</div>}
            {output ? (
              <pre className={monoClass}>{output}</pre>
            ) : (
              <div className="text-[11.5px] text-tertiary">
                Run a Gradle or KPM action to see its output here.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
