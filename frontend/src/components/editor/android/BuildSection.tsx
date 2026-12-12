import { useCallback, useEffect, useRef, useState } from "react";
import {
  AdbInstall,
  AdbStartApp,
  AndroidBuild,
  AndroidProject,
  AndroidRun,
  CancelAndroidBuild,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import { EventsOn } from "../../../../wailsjs/runtime/runtime";
import {
  buttonClass,
  errorText,
  inputClass,
  monoClass,
  primaryButtonClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
  shortPath,
} from "./shared";

interface BuildSectionProps {
  rootPath: string | null;
  serial: string | null;
}

export default function BuildSection({ rootPath, serial }: BuildSectionProps) {
  const [project, setProject] = useState<main.AndroidProjectInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [variant, setVariant] = useState("debug");
  const [module, setModule] = useState("");
  const [apks, setApks] = useState<string[]>([]);
  const [selectedApk, setSelectedApk] = useState("");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<main.AndroidRunResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runningRef = useRef(false);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    const off = EventsOn(
      "android:buildOutput",
      (event: { runId?: string; chunk?: string } = {}) => {
        if (!runningRef.current || !event.chunk) return;
        setOutput((prev) => (prev + event.chunk).slice(-200_000));
      },
    );
    return () => off();
  }, []);

  const loadProject = useCallback(async () => {
    if (!rootPath) {
      setProject(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const info = await AndroidProject(rootPath);
      setProject(info);
      setApks(info.apks ?? []);
      setSelectedApk(info.apks?.[0] ?? "");
      if (info.variants?.includes("debug")) setVariant("debug");
    } catch (err) {
      setError(errorText(err));
      setProject(null);
    } finally {
      setLoading(false);
    }
  }, [rootPath]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  const request = useCallback(
    (): main.AndroidBuildRequest => ({
      root: project?.root || rootPath || "",
      variant,
      module,
    }),
    [module, project, rootPath, variant],
  );

  const build = useCallback(async () => {
    setRunning(true);
    setOutput("");
    setResult(null);
    setError(null);
    setMessage(null);
    try {
      const res = await AndroidBuild(request());
      setOutput(res.output || "(no output)");
      if (res.apks?.length) {
        setApks(res.apks);
        setSelectedApk(res.apks[0] ?? "");
      }
      setMessage(
        res.ok
          ? `Build succeeded in ${(res.durationMs / 1000).toFixed(1)}s.`
          : `Build failed (exit ${res.exitCode}).`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  }, [request]);

  const buildAndRun = useCallback(async () => {
    if (!serial) {
      setError("Select an authorized device before running.");
      return;
    }
    setRunning(true);
    setOutput("");
    setResult(null);
    setError(null);
    setMessage(null);
    try {
      const res = await AndroidRun(request(), serial);
      setResult(res);
      if (res.apk) {
        setApks((prev) => (prev.includes(res.apk) ? prev : [res.apk, ...prev]));
        setSelectedApk(res.apk);
      }
      setMessage(res.ok ? "Installed and launched." : "Run did not complete.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  }, [request, serial]);

  const installSelected = useCallback(async () => {
    if (!serial || !selectedApk) return;
    setRunning(true);
    setError(null);
    setMessage(null);
    try {
      const res = await AdbInstall(serial, selectedApk, true, false);
      setOutput(res.output);
      setMessage(res.ok ? "APK installed." : `Install failed (exit ${res.exitCode}).`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  }, [selectedApk, serial]);

  const launchApp = useCallback(async () => {
    if (!serial || !project?.applicationId) return;
    setError(null);
    setMessage(null);
    try {
      const res = await AdbStartApp(serial, project.applicationId);
      setOutput(res.output);
      setMessage(res.ok ? "Launch requested." : "Launch command failed.");
    } catch (err) {
      setError(errorText(err));
    }
  }, [project, serial]);

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>Build &amp; run</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={buttonClass}
            disabled={loading || running}
            onClick={() => void loadProject()}
          >
            {loading ? "Scanning…" : "Rescan"}
          </button>
        </div>
      </div>

      <div className={sectionBodyClass}>
        {!rootPath ? (
          <p className="text-[11px] text-tertiary">Open a folder to detect an Android project.</p>
        ) : !project ? (
          <p className="text-[11px] text-tertiary">
            {loading ? "Scanning project…" : "No Android project detected."}
          </p>
        ) : !project.isAndroidProject ? (
          <div className="space-y-1 text-[11px] text-tertiary">
            <p>No Android module or AndroidManifest.xml found.</p>
            {project.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        ) : (
          <>
            <div className="text-[11px] space-y-0.5">
              <p className="text-primary break-all">{shortPath(project.root, 60)}</p>
              <p className="text-tertiary">
                {project.applicationId || "applicationId unknown"}
                {project.gradleWrapper ? " · wrapper" : " · system Gradle"}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <label className="space-y-0.5">
                <span className="text-[10px] text-tertiary">Variant</span>
                <select
                  className={inputClass}
                  value={variant}
                  onChange={(e) => setVariant(e.target.value)}
                >
                  {(project.variants ?? ["debug", "release"]).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-tertiary">Module</span>
                <select
                  className={inputClass}
                  value={module}
                  onChange={(e) => setModule(e.target.value)}
                >
                  <option value="">root project</option>
                  {project.modules
                    .filter((m) => m.path && m.path !== ".")
                    .map((m) => (
                      <option key={m.path} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className={primaryButtonClass}
                disabled={running || !project.gradleAvailable}
                onClick={() => void build()}
              >
                Build
              </button>
              <button
                type="button"
                className={primaryButtonClass}
                disabled={running || !project.gradleAvailable || !serial}
                onClick={() => void buildAndRun()}
                title={!serial ? "Select an authorized device to run" : "Build, install and launch"}
              >
                Run
              </button>
              {running && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    void CancelAndroidBuild().catch((err) => setError(errorText(err)));
                  }}
                >
                  Cancel
                </button>
              )}
            </div>

            {!project.gradleAvailable && (
              <p className="text-[11px] text-yellow-400">
                Gradle was not found. Add a Gradle wrapper (`gradlew`) to the project or install
                Gradle.
              </p>
            )}

            <p className="text-[11px] text-tertiary">
              Run = build → install → launch. MervCode does not attach a debugger (no JDWP/LLDB).
            </p>

            {apks.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-tertiary">APK</span>
                <select
                  className={inputClass}
                  value={selectedApk}
                  onChange={(e) => setSelectedApk(e.target.value)}
                >
                  {apks.map((apk) => (
                    <option key={apk} value={apk}>
                      {shortPath(apk, 56)}
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={running || !selectedApk || !serial}
                    onClick={() => void installSelected()}
                  >
                    Install APK
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={!serial || !project.applicationId}
                    onClick={() => void launchApp()}
                  >
                    Launch app
                  </button>
                </div>
              </div>
            )}

            {message && <p className="text-[11px] text-green-400 break-words">{message}</p>}
            {error && <p className="text-[11px] text-red-400 whitespace-pre-wrap">{error}</p>}

            {result && (
              <div className="space-y-0.5 text-[11px]">
                {result.steps.map((step) => (
                  <div key={step.name} className="flex gap-2">
                    <span className={step.ok ? "text-green-400" : "text-red-400"}>
                      {step.ok ? "✓" : "✗"}
                    </span>
                    <span className="text-secondary">{step.name}</span>
                    <span className="text-tertiary truncate">{step.output}</span>
                  </div>
                ))}
              </div>
            )}

            {output && <pre className={monoClass}>{output}</pre>}

            {project.notes.length > 0 && (
              <ul className="text-[11px] text-tertiary space-y-0.5">
                {project.notes.map((note) => (
                  <li key={note}>• {note}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
