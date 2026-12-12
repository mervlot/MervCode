import { useCallback, useEffect, useState } from "react";
import {
  FileDialog,
  FolderDialog,
  AndroidConfig as LoadConfig,
  RefreshAndroidEnvironment,
  ResetAndroidConfig,
  SetAndroidConfig,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import {
  buttonClass,
  errorText,
  inputClass,
  monoClass,
  primaryButtonClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
} from "./shared";

interface ToolsSectionProps {
  environment: main.AndroidEnvironment | null;
  onEnvironment: (env: main.AndroidEnvironment) => void;
}

interface FormState {
  sdkPath: string;
  gradlePath: string;
  javaHome: string;
  scrcpyPath: string;
}

const emptyForm: FormState = {
  sdkPath: "",
  gradlePath: "",
  javaHome: "",
  scrcpyPath: "",
};

export default function ToolsSection({ environment, onEnvironment }: ToolsSectionProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openEditor = useCallback(async () => {
    setError(null);
    try {
      const cfg = await LoadConfig();
      setForm({
        sdkPath: cfg.sdkPath ?? "",
        gradlePath: cfg.gradlePath ?? "",
        javaHome: cfg.javaHome ?? "",
        scrcpyPath: cfg.scrcpyPath ?? "",
      });
      setEditing(true);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const apply = useCallback(
    async (next: FormState) => {
      setBusy(true);
      setError(null);
      try {
        const env = await SetAndroidConfig({
          sdkPath: next.sdkPath,
          gradlePath: next.gradlePath,
          javaHome: next.javaHome,
          scrcpyPath: next.scrcpyPath,
        });
        onEnvironment(env);
        setEditing(false);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [onEnvironment],
  );

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const env = await RefreshAndroidEnvironment();
      onEnvironment(env);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }, [onEnvironment]);

  const reset = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const env = await ResetAndroidConfig();
      onEnvironment(env);
      setForm(emptyForm);
      setEditing(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }, [onEnvironment]);

  useEffect(() => {
    // Load detection once when the panel first shows if the parent has none.
    if (!environment) void refresh();
  }, [environment, refresh]);

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>SDK &amp; tools</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            className={buttonClass}
          >
            Re-detect
          </button>
          <button
            type="button"
            onClick={() => (editing ? setEditing(false) : void openEditor())}
            className={buttonClass}
          >
            {editing ? "Close" : "Configure"}
          </button>
        </div>
      </div>

      <div className={sectionBodyClass}>
        {!environment ? (
          <p className="text-xs text-tertiary">Detecting Android toolchain…</p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs">
              <dt className="text-tertiary">SDK</dt>
              <dd className="text-primary break-words">
                {environment.sdkPath || "Not detected"}
                {environment.sdkSource ? (
                  <span className="text-tertiary"> · {environment.sdkSource}</span>
                ) : null}
              </dd>
              <dt className="text-tertiary">ADB</dt>
              <dd className="text-primary break-words">{environment.adbVersion || "Not found"}</dd>
              <dt className="text-tertiary">Gradle</dt>
              <dd className="text-primary break-words">
                {environment.gradleVersion || "Not found"}
              </dd>
              <dt className="text-tertiary">Java</dt>
              <dd className="text-primary break-words">{environment.javaVersion || "Not found"}</dd>
              <dt className="text-tertiary">scrcpy</dt>
              <dd className="text-primary break-words">
                {environment.scrcpyVersion || "Not found"}
              </dd>
              <dt className="text-tertiary">Platforms</dt>
              <dd className="text-primary">
                {environment.platforms.length > 0
                  ? environment.platforms
                      .map((p) => (p.api > 0 ? `API ${p.api}` : p.dir))
                      .join(", ")
                  : "None installed"}
              </dd>
              <dt className="text-tertiary">Build tools</dt>
              <dd className="text-primary">{environment.buildTools[0] ?? "None installed"}</dd>
            </dl>

            <div className="space-y-1">
              {environment.tools.map((tool) => (
                <div key={tool.id} className="flex items-center gap-2 text-[11px]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                      tool.available ? "bg-green-400" : tool.required ? "bg-red-400" : "bg-zinc-600"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-secondary w-24 shrink-0 truncate">{tool.name}</span>
                  <span className="text-tertiary truncate" title={tool.path}>
                    {tool.available ? tool.version || tool.path : "Missing"}
                  </span>
                </div>
              ))}
            </div>

            {editing && (
              <div className="space-y-2 rounded border border-subtle p-2">
                <Field
                  label="Android SDK path"
                  value={form.sdkPath}
                  placeholder={environment.sdkPath || "~/Android/Sdk"}
                  onChange={(sdkPath) => setForm((f) => ({ ...f, sdkPath }))}
                  onBrowse={async () => {
                    const dir = await FolderDialog();
                    if (dir) setForm((f) => ({ ...f, sdkPath: dir }));
                  }}
                  browseLabel="Browse"
                />
                <Field
                  label="Gradle executable"
                  value={form.gradlePath}
                  placeholder="Optional: project wrapper is preferred"
                  onChange={(gradlePath) => setForm((f) => ({ ...f, gradlePath }))}
                  onBrowse={async () => {
                    const file = await FileDialog("Select Gradle", "*");
                    if (file) setForm((f) => ({ ...f, gradlePath: file }));
                  }}
                />
                <Field
                  label="Java home"
                  value={form.javaHome}
                  placeholder="Optional JAVA_HOME override"
                  onChange={(javaHome) => setForm((f) => ({ ...f, javaHome }))}
                  onBrowse={async () => {
                    const dir = await FolderDialog();
                    if (dir) setForm((f) => ({ ...f, javaHome: dir }));
                  }}
                  browseLabel="Browse"
                />
                <Field
                  label="scrcpy executable"
                  value={form.scrcpyPath}
                  placeholder="Optional path to scrcpy"
                  onChange={(scrcpyPath) => setForm((f) => ({ ...f, scrcpyPath }))}
                  onBrowse={async () => {
                    const file = await FileDialog("Select scrcpy", "*");
                    if (file) setForm((f) => ({ ...f, scrcpyPath: file }));
                  }}
                />
                <p className="text-[11px] text-tertiary">
                  Overrides are stored in MervCode&apos;s own config file. ANDROID_HOME and
                  ANDROID_SDK_ROOT are never modified.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={primaryButtonClass}
                    disabled={busy}
                    onClick={() => void apply(form)}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => void reset()}
                  >
                    Reset overrides
                  </button>
                </div>
              </div>
            )}

            {environment.missing.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer text-yellow-400">
                  Missing: {environment.missing.join(", ")}
                </summary>
                <ul className="mt-1 space-y-1 text-tertiary">
                  {environment.guidance.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
            {error && <pre className="text-[11px] text-red-400 whitespace-pre-wrap">{error}</pre>}
          </>
        )}
      </div>
    </section>
  );
}

function Field({
  label,
  value,
  placeholder,
  onChange,
  onBrowse,
  browseLabel = "File",
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onBrowse?: () => Promise<void>;
  browseLabel?: string;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] text-tertiary">{label}</span>
      <span className="flex gap-1">
        <input
          className={inputClass}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
        {onBrowse && (
          <button type="button" className={buttonClass} onClick={() => void onBrowse()}>
            {browseLabel}
          </button>
        )}
      </span>
    </label>
  );
}

export { monoClass };
