import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FileDialog,
  FolderDialog,
  AndroidConfig as LoadConfig,
  RefreshAndroidEnvironment,
  ResetAndroidConfig,
  SetAndroidConfig,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import PathValue from "../PathValue";
import {
  errorText,
  monoClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
} from "./shared";

interface ToolsSectionProps {
  environment: main.AndroidEnvironment | null;
  onEnvironment: (env: main.AndroidEnvironment) => void;
  loading?: boolean;
  error?: string | null;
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

export default function ToolsSection({
  environment,
  onEnvironment,
  loading = false,
  error: parentError,
}: ToolsSectionProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const displayError = error ?? parentError;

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

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>SDK &amp; tools</span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            variant="outline" size="xs"
          >
            Re-detect
          </Button>
          <Button
            type="button"
            onClick={() => (editing ? setEditing(false) : void openEditor())}
            variant="outline" size="xs"
          >
            {editing ? "Close" : "Configure"}
          </Button>
        </div>
      </div>

      <div className={sectionBodyClass}>
        {!environment ? (
          <div className="space-y-2">
            {displayError ? (
              <>
                <p className="whitespace-pre-wrap text-[11.5px] text-danger">{displayError}</p>
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={busy || loading}
                  onClick={() => void refresh()}
                >
                  Retry detection
                </Button>
              </>
            ) : (
              <p className="text-xs text-tertiary">
                {loading ? "Detecting Android toolchain…" : "Not detected yet."}
              </p>
            )}
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-xs">
              <dt className="pt-0.5 text-tertiary">SDK</dt>
              <dd className="min-w-0 text-primary">
                {environment.sdkPath ? (
                  <div className="space-y-1">
                    <PathValue label="Android SDK path" value={environment.sdkPath} />
                    {environment.sdkSource ? (
                      <div className="text-[10.5px] text-tertiary">
                        Source: {environment.sdkSource}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  "Not detected"
                )}
              </dd>
              <dt className="pt-0.5 text-tertiary">ADB</dt>
              <dd className="min-w-0 break-words text-primary">
                {environment.adbVersion || "Not found"}
              </dd>
              <dt className="pt-0.5 text-tertiary">Gradle</dt>
              <dd className="min-w-0 break-words text-primary">
                {environment.gradleVersion || "Not found"}
              </dd>
              <dt className="pt-0.5 text-tertiary">Java</dt>
              <dd className="min-w-0 break-words text-primary">
                {environment.javaVersion || "Not found"}
              </dd>
              <dt className="pt-0.5 text-tertiary">scrcpy</dt>
              <dd className="min-w-0 break-words text-primary">
                {environment.scrcpyVersion || "Not found"}
              </dd>
              <dt className="pt-0.5 text-tertiary">Platforms</dt>
              <dd className="min-w-0 text-primary">
                {environment.platforms.length > 0
                  ? environment.platforms
                      .map((p) => (p.api > 0 ? `API ${p.api}` : p.dir))
                      .join(", ")
                  : "None installed"}
              </dd>
              <dt className="pt-0.5 text-tertiary">Build tools</dt>
              <dd className="min-w-0 text-primary">
                {environment.buildTools[0] ?? "None installed"}
              </dd>
            </dl>

            <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
              {environment.tools.map((tool) => (
                <div
                  key={tool.id}
                  className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 text-[11px]"
                >
                  <span
                    className={`mt-1 h-1.5 w-1.5 rounded-full shrink-0 ${
                      tool.available ? "bg-success" : tool.required ? "bg-danger" : "bg-tertiary"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-secondary">{tool.name}</span>
                      <span
                        className={`shrink-0 text-[10px] ${tool.available ? "text-tertiary" : tool.required ? "text-danger" : "text-tertiary"}`}
                      >
                        {tool.available ? tool.version || "available" : "Missing"}
                      </span>
                    </div>
                    {tool.available && tool.path ? (
                      <PathValue label={`${tool.name} path`} value={tool.path} />
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {editing && (
              <div className="-mx-3 space-y-3 border-y border-subtle px-3 py-3">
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
                  <Button
                    type="button"
                    variant="default" size="xs"
                    disabled={busy}
                    onClick={() => void apply(form)}
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="outline" size="xs"
                    disabled={busy}
                    onClick={() => void reset()}
                  >
                    Reset overrides
                  </Button>
                </div>
              </div>
            )}

            {environment.missing.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer text-warning">
                  Missing: {environment.missing.join(", ")}
                </summary>
                <ul className="mt-1 space-y-1 text-tertiary">
                  {environment.guidance.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
            {displayError && (
              <pre className="text-[11px] text-danger whitespace-pre-wrap">{displayError}</pre>
            )}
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
    <label htmlFor="merv-toolssection-349" className="block space-y-1">
      <span className="text-[11px] text-tertiary">{label}</span>
      <span className="flex gap-1">
        <Input
          id="merv-toolssection-349"

          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
        {onBrowse && (
          <Button type="button" variant="outline" size="xs" onClick={() => void onBrowse()}>
            {browseLabel}
          </Button>
        )}
      </span>
    </label>
  );
}

export { monoClass };
