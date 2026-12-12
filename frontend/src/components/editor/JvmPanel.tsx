import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  buttonClass,
  dangerButtonClass,
  errorText,
  inputClass,
  monoClass,
  primaryButtonClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
  shortPath,
} from "./android/shared";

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

  const [gradle, setGradle] = useState<main.GradleProjectInfo | null>(null);
  const [gradleTasksList, setGradleTasksList] = useState<string[]>([]);
  const [installVersion, setInstallVersion] = useState("");

  const [kpm, setKpm] = useState<main.KPMStatus | null>(null);
  const [manifest, setManifest] = useState<main.KPMManifest | null>(null);
  const [kpmTasksList, setKpmTasksList] = useState<string[]>([]);
  const [coordinateToAdd, setCoordinateToAdd] = useState("");
  const [coordinateToRemove, setCoordinateToRemove] = useState("");
  const [kpmTask, setKpmTask] = useState("");
  const [initName, setInitName] = useState("");
  const [initGroup, setInitGroup] = useState("com.example");
  const [initVersion, setInitVersion] = useState("1.0.0");

  const [running, setRunning] = useState<"gradle" | "kpm" | null>(null);
  const runningRef = useRef(false);
  const [outputTitle, setOutputTitle] = useState("");
  const [output, setOutput] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    runningRef.current = running !== null;
  }, [running]);

  useEffect(() => {
    const offGradle = EventsOn(
      "gradle:output",
      (event: { runId?: string; chunk?: string } = {}) => {
        if (!runningRef.current || !event.chunk) return;
        setOutput((prev) => (prev + event.chunk).slice(-200_000));
      },
    );
    const offKpm = EventsOn(
      "kpm:output",
      (event: { runId?: string; chunk?: string } = {}) => {
        if (!runningRef.current || !event.chunk) return;
        setOutput((prev) => (prev + event.chunk).slice(-200_000));
      },
    );
    return () => {
      offGradle();
      offKpm();
    };
  }, []);

  const loadEnvironment = useCallback(async () => {
    setError(null);
    try {
      const [javaEnv, detected, resolvedJdk] = await Promise.all([
        JavaEnv(),
        DetectJDKs(),
        ResolveJDK().catch((err: unknown) => {
          setJdkError(errorText(err));
          return null;
        }),
      ]);
      setEnv(javaEnv);
      setConfig(javaEnv.config);
      setJdks(detected);
      setResolved(resolvedJdk);
      if (resolvedJdk) setJdkError(null);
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
      if (info.status?.available) {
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

  const finishGradle = useCallback(
    (title: string, result: main.GradleResult) => {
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
    },
    [],
  );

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
  const projectReady = Boolean(rootPath);

  return (
    <div className="flex h-full flex-col bg-panel text-primary">
      <div className={sectionHeaderClass}>
        <div className="flex items-center gap-2">
          <button type="button" className={buttonClass} onClick={onBack}>
            Back
          </button>
          <span className={sectionLabelClass}>Java &amp; Kotlin</span>
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => {
            void loadEnvironment();
            void loadGradle();
            void loadKpm();
          }}
        >
          Refresh
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        {/* ── JDK ─────────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>JDK</span>
            <span className="text-[10px] text-tertiary">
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
                <div className="font-mono text-[10px] break-words text-tertiary">
                  {resolved.home} ({resolved.source})
                </div>
              )}
              {jdkError && <div className="text-[11px] text-yellow-400">{jdkError}</div>}
              {!resolved && (
                <div className="text-[11px] text-red-400">
                  No compatible JDK found. Install JDK 17+ or set one below.
                </div>
              )}
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-tertiary">Preferred JDK</span>
              <select
                className={inputClass}
                value={config?.jdkPath || ""}
                disabled={busy || !config}
                onChange={(e) => void saveConfig({ jdkPath: e.target.value })}
              >
                <option value="">Auto-detect (JAVA_HOME → PATH → discovered)</option>
                {jdkOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-tertiary">
              <div>
                JDTLS:{" "}
                <span className={env?.jdtlsAvailable ? "text-green-400" : "text-red-400"}>
                  {env?.jdtlsAvailable ? "available" : "missing"}
                </span>
              </div>
              <div>
                Kotlin LSP:{" "}
                <span className={env?.kotlinAvailable ? "text-green-400" : "text-red-400"}>
                  {env?.kotlinAvailable ? "available" : "missing"}
                </span>
              </div>
            </div>
            {env?.jdtlsError && (
              <div className="text-[11px] text-red-400">JDTLS: {env.jdtlsError}</div>
            )}
            {env?.kotlinError && (
              <div className="text-[11px] text-red-400">Kotlin: {env.kotlinError}</div>
            )}
          </div>
        </section>

        {/* ── Gradle ──────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Gradle</span>
            <span
              className={`text-[10px] ${
                gradleStatus?.available ? "text-green-400" : "text-red-400"
              }`}
            >
              {gradleStatus?.available
                ? `${gradleStatus.source}${gradleStatus.version ? ` ${gradleStatus.version}` : ""}`
                : "unavailable"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {!projectReady && (
              <div className="text-[11px] text-tertiary">Open a folder to inspect Gradle.</div>
            )}
            {projectReady && gradleStatus && (
              <>
                <div className="font-mono text-[10px] break-words text-tertiary">
                  {gradleStatus.command || "—"}
                </div>
                {gradleStatus.javaHome && (
                  <div className="text-[10px] text-tertiary">
                    Java home: <span className="font-mono">{gradleStatus.javaHome}</span>
                  </div>
                )}
                {gradleStatus.wrapper && (
                  <div className="text-[10px] text-tertiary">
                    Wrapper: <span className="font-mono">{gradleStatus.wrapper}</span>
                  </div>
                )}
                {gradleStatus.error && (
                  <div className="text-[11px] text-red-400">{gradleStatus.error}</div>
                )}
                {gradle && !gradle.isGradle && (
                  <div className="text-[11px] text-yellow-400">
                    No build.gradle(.kts) or settings.gradle(.kts) found at the workspace root.
                  </div>
                )}
                {gradle?.modules?.length ? (
                  <div className="text-[10px] text-tertiary">
                    Modules: {gradle.modules.map((m) => m.path).join(", ")}
                  </div>
                ) : null}
                <label className="flex items-center gap-2 text-[11px] text-secondary">
                  <input
                    type="checkbox"
                    checked={offline}
                    disabled={busy || !config}
                    onChange={(e) => void saveConfig({ offline: e.target.checked })}
                  />
                  Offline mode
                </label>
                <div className="text-[10px] text-tertiary">{OFFLINE_HINT}</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={primaryButtonClass}
                    disabled={busy}
                    onClick={() => void runGradle("Build", () => GradleBuild(rootPath ?? "", []))}
                  >
                    Build
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => void runGradle("Test", () => GradleTest(rootPath ?? "", []))}
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => void runGradle("Sync", () => GradleSync(rootPath ?? ""))}
                  >
                    Sync
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => void runGradle("Clean", () => GradleClean(rootPath ?? ""))}
                  >
                    Clean
                  </button>
                  <button
                    type="button"
                    className={dangerButtonClass}
                    disabled={running !== "gradle"}
                    onClick={() => void GradleCancel()}
                  >
                    Cancel
                  </button>
                </div>
                {gradleTasksList.length > 0 && (
                  <details className="rounded border border-subtle">
                    <summary className="cursor-pointer px-2 py-1 text-[11px] text-tertiary">
                      Tasks ({gradleTasksList.length})
                    </summary>
                    <div className="max-h-48 overflow-auto border-t border-subtle">
                      {gradleTasksList.map((task) => (
                        <button
                          type="button"
                          key={task}
                          disabled={busy}
                          className="block w-full px-2 py-1 text-left font-mono text-[10px] text-secondary transition-colors hover:bg-hover disabled:opacity-40"
                          onClick={() =>
                            void runGradle(task, () =>
                              GradleBuild(rootPath ?? "", [task]),
                            )
                          }
                        >
                          {task}
                        </button>
                      ))}
                    </div>
                  </details>
                )}
                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1 space-y-1">
                    <span className="text-[11px] text-tertiary">
                      Install managed Gradle (e.g. 9.9.4)
                    </span>
                    <input
                      className={inputClass}
                      value={installVersion}
                      placeholder="9.9.4"
                      disabled={busy}
                      onChange={(e) => setInstallVersion(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy || !installVersion.trim()}
                    onClick={() => {
                      const version = installVersion.trim();
                      setRunning("gradle");
                      setMessage(null);
                      setError(null);
                      void GradleInstall(version)
                        .then(async (status) => {
                          setMessage(
                            status.available
                              ? `Gradle ${status.version || version} ready (${status.source}).`
                              : status.error || "Install finished but Gradle is still unavailable.",
                          );
                          await loadEnvironment();
                          await loadGradle();
                        })
                        .catch((err: unknown) => setError(errorText(err)))
                        .finally(() => setRunning(null));
                    }}
                  >
                    Install
                  </button>
                </div>
              </>
            )}
            {projectReady && !gradleStatus && (
              <div className="text-[11px] text-tertiary">Reading Gradle status…</div>
            )}
          </div>
        </section>

        {/* ── KPM ─────────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>KPM</span>
            <span
              className={`text-[10px] ${
                kpm?.available ? "text-green-400" : "text-red-400"
              }`}
            >
              {kpm?.available
                ? kpm.version
                  ? `v${kpm.version}`
                  : "available"
                : "not installed"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            {kpm?.path && (
              <div className="font-mono text-[10px] break-words text-tertiary">{kpm.path}</div>
            )}
            {kpm?.error && <div className="text-[11px] text-red-400">{kpm.error}</div>}
            {kpm?.available && (
              <>
                <label className="flex items-center gap-2 text-[11px] text-secondary">
                  <input
                    type="checkbox"
                    checked={kpmOffline}
                    disabled={busy || !config}
                    onChange={(e) => void saveConfig({ kpmOffline: e.target.checked })}
                  />
                  KPM offline mode
                </label>
                {kpm.isProject ? (
                  <>
                    <div className="text-[11px] text-secondary">
                      {manifest?.name || "project"}
                      {manifest?.version ? ` ${manifest.version}` : ""}
                      {manifest?.group ? ` · ${manifest.group}` : ""}
                    </div>
                    <div className="text-[10px] text-tertiary">
                      Lockfile: {kpm.hasLock ? "present" : "missing"} · Cache:{" "}
                      <span className="font-mono">{shortPath(kpm.cacheDir || "—", 40)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={primaryButtonClass}
                        disabled={busy || !kpmTask}
                        onClick={() =>
                          void runKpm(`kpm ${kpmTask}`, () =>
                            KPMRun(rootPath ?? "", kpmTask, []),
                          )
                        }
                      >
                        Run task
                      </button>
                      <button
                        type="button"
                        className={dangerButtonClass}
                        disabled={running !== "kpm"}
                        onClick={() => void KPMKill()}
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <select
                        className={inputClass}
                        value={kpmTask}
                        disabled={busy || kpmTasksList.length === 0}
                        onChange={(e) => setKpmTask(e.target.value)}
                      >
                        {kpmTasksList.length === 0 && <option value="">No tasks</option>}
                        {kpmTasksList.map((task) => (
                          <option key={task} value={task}>
                            {task}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] text-tertiary">Dependencies</div>
                      {(manifest?.dependencies &&
                        Object.keys(manifest.dependencies).length > 0) ||
                      (manifest?.devDependencies &&
                        Object.keys(manifest.devDependencies).length > 0) ? (
                        <ul className="space-y-0.5">
                          {Object.entries(manifest?.dependencies ?? {}).map(([name, ver]) => (
                            <li key={`dep-${name}`} className="font-mono text-[10px] text-secondary">
                              {name}: {String(ver)}
                            </li>
                          ))}
                          {Object.entries(manifest?.devDependencies ?? {}).map(([name, ver]) => (
                            <li
                              key={`dev-${name}`}
                              className="font-mono text-[10px] text-tertiary"
                            >
                              {name}: {String(ver)} (dev)
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="text-[10px] text-tertiary">No dependencies recorded.</div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        className={inputClass}
                        placeholder="group:artifact:version"
                        value={coordinateToAdd}
                        disabled={busy}
                        onChange={(e) => setCoordinateToAdd(e.target.value)}
                      />
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy || !coordinateToAdd.trim()}
                        onClick={() => {
                          const coordinate = coordinateToAdd.trim();
                          void runKpm(`kpm add ${coordinate}`, () =>
                            KPMAdd(rootPath ?? "", coordinate),
                          ).then(() => setCoordinateToAdd(""));
                        }}
                      >
                        Add
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        className={inputClass}
                        placeholder="coordinate to remove"
                        value={coordinateToRemove}
                        disabled={busy}
                        onChange={(e) => setCoordinateToRemove(e.target.value)}
                      />
                      <button
                        type="button"
                        className={dangerButtonClass}
                        disabled={busy || !coordinateToRemove.trim()}
                        onClick={() => {
                          const coordinate = coordinateToRemove.trim();
                          void runKpm(`kpm remove ${coordinate}`, () =>
                            KPMRemove(rootPath ?? "", coordinate),
                          ).then(() => setCoordinateToRemove(""));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[11px] text-tertiary">
                      No kpm.json in this folder. Create a KPM project:
                    </div>
                    <input
                      className={inputClass}
                      placeholder="project name"
                      value={initName}
                      disabled={busy || !projectReady}
                      onChange={(e) => setInitName(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <input
                        className={inputClass}
                        placeholder="group"
                        value={initGroup}
                        disabled={busy || !projectReady}
                        onChange={(e) => setInitGroup(e.target.value)}
                      />
                      <input
                        className={inputClass}
                        placeholder="version"
                        value={initVersion}
                        disabled={busy || !projectReady}
                        onChange={(e) => setInitVersion(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className={primaryButtonClass}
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
                    </button>
                  </>
                )}
              </>
            )}
            {!kpm && projectReady && (
              <div className="text-[11px] text-tertiary">Looking for a KPM binary…</div>
            )}
          </div>
        </section>

        {/* ── Output ──────────────────────────────────────────────────── */}
        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>{outputTitle || "Output"}</span>
            {output && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setOutput("");
                  setOutputTitle("");
                }}
              >
                Clear
              </button>
            )}
          </div>
          <div className={sectionBodyClass}>
            {message && (
              <div
                className={`text-[11px] ${
                  message.includes("succeeded") ? "text-green-400" : "text-yellow-400"
                }`}
              >
                {message}
              </div>
            )}
            {error && <div className="text-[11px] text-red-400">{error}</div>}
            {output ? (
              <pre className={monoClass}>{output}</pre>
            ) : (
              <div className="text-[11px] text-tertiary">
                Run a Gradle or KPM action to see its output here.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
