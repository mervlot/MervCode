import { useEffect, useState } from "react";
import {
  CheckLanguageTools,
  CppToolchainCatalog,
  InstallManagedCppToolchain,
  InstallTools,
  ListManagedCppToolchains,
} from "../../../wailsjs/go/main/App";
import type { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";

interface ToolchainPromptProps {
  language: string;
  onResolved: () => void;
  onDismiss: () => void;
}

interface ToolchainState {
  missingType: "language" | "tools" | null;
  installCommand?: string | undefined;
  installHint?: string | undefined;
  runtimeVersion?: string | undefined;
  missingTools?: string[] | undefined;
  optionalMissingTools?: string[] | undefined;
  autoInstallable?: boolean | undefined;
}

const CPP_TOOL_ROWS = [
  {
    name: "clangd",
    required: true,
    note: "Language server (completion, diagnostics, hover, definitions)",
  },
  { name: "clang-format", required: false, note: "Formatter (on-save and Format Document)" },
  { name: "clang-tidy", required: false, note: "Static analysis / linter markers" },
  { name: "cmake", required: false, note: "CMake configure and build generation" },
  { name: "ninja", required: false, note: "Fast CMake build backend" },
  { name: "nasm", required: false, note: "Netwide Assembler" },
] as const;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function stateFromStatus(status: main.ToolStatus): ToolchainState {
  if (!status.languageInstalled) {
    return {
      missingType: "language",
      installCommand: status.installCommand,
      installHint: status.installHint,
      autoInstallable: Boolean(status.autoInstallable),
    };
  }
  if (!status.toolsInstalled && (status.missingTools?.length ?? 0) > 0) {
    return {
      missingType: "tools",
      missingTools: status.missingTools || [],
      optionalMissingTools: status.optionalMissingTools || [],
      runtimeVersion: status.runtimeVersion,
      installHint: status.installHint,
      autoInstallable: Boolean(status.autoInstallable),
    };
  }
  return { missingType: null };
}

export default function ToolchainPrompt({ language, onResolved, onDismiss }: ToolchainPromptProps) {
  const isCpp = language === "cpp" || language === "c";
  const [state, setState] = useState<ToolchainState>({ missingType: null });
  const [status, setStatus] = useState<main.ToolStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installingTool, setInstallingTool] = useState<string | null>(null);
  const [cppCatalog, setCppCatalog] = useState<main.CppToolchainPackage[]>([]);
  const [cppManaged, setCppManaged] = useState<main.CppToolchainManifest[]>([]);
  const [progress, setProgress] = useState("");
  const [progressLog, setProgressLog] = useState("");
  const [error, setError] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per language check
  useEffect(() => {
    let cancelled = false;
    CheckLanguageTools(language)
      .then((nextStatus) => {
        if (cancelled) return;
        setStatus(nextStatus);
        const next = stateFromStatus(nextStatus);
        if (next.missingType) {
          setState(next);
        } else {
          setState({ missingType: null });
          onResolved();
        }
      })
      .catch(() => {
        if (!cancelled) setState({ missingType: "language" });
      });
    return () => {
      cancelled = true;
    };
  }, [language]);

  useEffect(() => {
    if (!isCpp) {
      setCppCatalog([]);
      setCppManaged([]);
      return;
    }
    let cancelled = false;
    Promise.all([CppToolchainCatalog(), ListManagedCppToolchains()])
      .then(([catalog, managed]) => {
        if (cancelled) return;
        setCppCatalog(catalog || []);
        setCppManaged(managed || []);
      })
      .catch(() => {
        if (!cancelled) {
          setCppCatalog([]);
          setCppManaged([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isCpp]);

  useEffect(() => {
    const onProgress = (
      data: {
        tool?: string;
        status?: string;
        message?: string;
        line?: string;
        append?: boolean;
      } = {},
    ) => {
      const fallback =
        data.status === "installing"
          ? `Installing ${data.tool ?? language}...`
          : data.status === "success"
            ? `${data.tool ?? language} installed`
            : data.status === "error"
              ? `Failed to install ${data.tool ?? language}`
              : "";
      const line = data.line || data.message || fallback;
      if (!line) return;
      setProgress(line);
      setProgressLog((prev) => `${prev}${line}\n`.slice(-120_000));
    };
    const unsub = EventsOn("toolchain:installProgress", onProgress);
    const unsubCpp = EventsOn("cpp:installProgress", onProgress);
    return () => {
      unsub();
      unsubCpp();
    };
  }, [language]);

  const refreshCpp = async () => {
    const [nextStatus, managed, catalog] = await Promise.all([
      CheckLanguageTools(language),
      ListManagedCppToolchains().catch(() => []),
      CppToolchainCatalog().catch(() => []),
    ]);
    setStatus(nextStatus);
    setCppManaged(managed || []);
    setCppCatalog(catalog || []);
    const next = stateFromStatus(nextStatus);
    if (next.missingType) setState(next);
    return nextStatus;
  };

  const handleInstall = async () => {
    setInstalling(true);
    setError("");
    setProgressLog("");

    let installError: string | null = null;
    try {
      await InstallTools(language);
    } catch (err) {
      installError = errorMessage(err);
    }

    if (isCpp) {
      try {
        // Keep the dialog open after a managed install so optional tools can
        // still be installed from the same OS-tailored list.
        const nextStatus = await refreshCpp();
        const next = stateFromStatus(nextStatus);
        if (next.missingType) {
          setError(installError || "Some required C/C++ items are still missing.");
        } else {
          setProgress("Required C/C++ tools installed.");
        }
      } catch (err) {
        setError(installError || errorMessage(err));
      } finally {
        setInstalling(false);
      }
      return;
    }

    try {
      // Verify instead of assuming success: some tools may still be missing
      // after a partial install or a previously missing runtime.
      const nextStatus = await CheckLanguageTools(language);
      const next = stateFromStatus(nextStatus);
      if (next.missingType) {
        setState(next);
        setError(installError || "Some required tools are still missing.");
      } else {
        setState({ missingType: null });
        onResolved();
      }
    } catch (err) {
      setError(installError || errorMessage(err));
    } finally {
      setInstalling(false);
    }
  };

  const installCppPackage = async (id: string, name: string) => {
    setInstallingTool(id);
    setError("");
    setProgress(`Installing ${name}...`);
    try {
      await InstallManagedCppToolchain(id);
      const nextStatus = await refreshCpp();
      const next = stateFromStatus(nextStatus);
      if (next.missingType) {
        setProgress(`${name} installed. Some required C/C++ items are still missing.`);
      } else {
        setProgress(`${name} installed. All required C/C++ tools are available.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setInstallingTool(null);
    }
  };

  if (isCpp) {
    if (!status) return null;
  } else if (!state.missingType) {
    return null;
  }

  const cppStatus = isCpp ? status : null;
  const isLanguageMissing = cppStatus
    ? !cppStatus.languageInstalled
    : state.missingType === "language";
  const canAutoInstall = isCpp
    ? Boolean(cppStatus?.autoInstallable) && !cppStatus?.toolsInstalled
    : !isLanguageMissing && Boolean(state.autoInstallable);
  const title = isCpp
    ? isLanguageMissing
      ? "C/C++ Toolchain Required"
      : "C/C++ Tools"
    : isLanguageMissing
      ? `${language} Runtime Required`
      : "Install Missing Tools";

  const cppMissingRequired = new Set(cppStatus?.missingTools ?? []);
  const cppMissingOptional = new Set(cppStatus?.optionalMissingTools ?? []);
  const cppToolPackages = new Map(
    cppCatalog.filter((pkg) => Boolean(pkg.tool)).map((pkg) => [pkg.tool as string, pkg]),
  );
  const cppCompilerPackages = cppCatalog.filter((pkg) => !pkg.tool);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-md border border-subtle-strong bg-surface shadow-app"
      >
        <div className="flex shrink-0 items-start gap-3 border-b border-subtle px-4 py-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded bg-accent-soft text-accent-fg">
            <i className="bi bi-tools text-[15px]" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold leading-tight text-primary">{title}</h3>
            <p className="mt-0.5 text-[12px] leading-snug text-tertiary">
              {isCpp
                ? isLanguageMissing
                  ? "No C/C++ compiler was detected. Install a compiler, then install the required and optional tools for this OS."
                  : "Required C/C++ tools are missing. Install clangd and any optional tools from the list below."
                : isLanguageMissing
                  ? `Install the ${language} runtime to work with ${language} files.`
                  : `Required ${language} tools are missing for full language support.`}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {isCpp && cppStatus ? (
            <>
              {cppStatus.runtimeVersion && (
                <p className="text-[11.5px] text-tertiary">
                  Detected compiler:{" "}
                  <span className="font-mono text-secondary">{cppStatus.runtimeVersion}</span>
                </p>
              )}
              {isLanguageMissing && (
                <>
                  {cppStatus.installCommand && (
                    <div className="overflow-hidden rounded border border-subtle bg-canvas">
                      <div className="border-b border-subtle px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                        Install command / download
                      </div>
                      <code className="block break-all px-3 py-2 font-mono text-[11.5px] text-success">
                        {cppStatus.installCommand}
                      </code>
                    </div>
                  )}
                  {cppStatus.installHint && (
                    <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-tertiary">
                      {cppStatus.installHint}
                    </p>
                  )}
                </>
              )}

              {cppCompilerPackages.length > 0 && isLanguageMissing && (
                <div className="overflow-hidden rounded border border-subtle bg-canvas">
                  <div className="border-b border-subtle px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                    Managed compiler toolchains ({cppCompilerPackages[0]?.platform}/
                    {cppCompilerPackages[0]?.arch})
                  </div>
                  <ul className="divide-y divide-subtle">
                    {cppCompilerPackages.map((pkg) => {
                      const installed = cppManaged.find((m) => m.package.id === pkg.id);
                      const busyThis = installingTool === pkg.id || installing;
                      return (
                        <li
                          key={pkg.id}
                          className="flex items-start justify-between gap-2 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[11.5px] font-medium text-primary">{pkg.name}</div>
                            <div className="text-[10px] text-tertiary">
                              {pkg.version} · {pkg.components.join(", ")}
                            </div>
                            {installed?.binDir && (
                              <div
                                className="truncate font-mono text-[10px] text-tertiary"
                                title={installed.binDir}
                              >
                                {installed.binDir}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={busyThis}
                            onClick={() => void installCppPackage(pkg.id, pkg.name)}
                            className="shrink-0 rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {installingTool === pkg.id
                              ? "Installing..."
                              : installed
                                ? "Reinstall"
                                : "Install"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="overflow-hidden rounded border border-subtle bg-canvas">
                <div className="flex items-center justify-between gap-2 border-b border-subtle px-3 py-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                    {cppStatus.languageInstalled
                      ? "Required and optional tools"
                      : "Tools (install after or alongside a compiler)"}
                  </span>
                  {cppCatalog[0] && (
                    <span className="text-[10px] text-tertiary">
                      {cppCatalog[0].platform}/{cppCatalog[0].arch}
                    </span>
                  )}
                </div>
                <ul className="divide-y divide-subtle">
                  {CPP_TOOL_ROWS.map((row) => {
                    const missing =
                      cppMissingRequired.has(row.name) || cppMissingOptional.has(row.name);
                    const present = !missing;
                    const pkg = cppToolPackages.get(row.name);
                    const installed = pkg
                      ? cppManaged.find((m) => m.package.id === pkg.id)
                      : undefined;
                    const busyThis = (pkg && installingTool === pkg.id) || installing;
                    return (
                      <li
                        key={row.name}
                        className="flex items-start justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                present ? "bg-success" : "bg-warning"
                              }`}
                            />
                            <span className="font-mono text-[11.5px] text-primary">{row.name}</span>
                            <span className="text-[9px] uppercase tracking-wide text-tertiary">
                              {row.required ? "required" : "optional"}
                            </span>
                          </div>
                          <div
                            className="text-[10.5px] leading-snug text-tertiary"
                            title={pkg?.notes || row.note}
                          >
                            {present
                              ? row.note
                              : pkg
                                ? `${pkg.name} · ${pkg.version} — ${row.note}`
                                : `${row.note} — no managed package for this OS/arch`}
                          </div>
                          {installed?.binDir && (
                            <div
                              className="truncate font-mono text-[10px] text-tertiary"
                              title={installed.binDir}
                            >
                              {installed.binDir}
                            </div>
                          )}
                        </div>
                        {!present && pkg && (
                          <button
                            type="button"
                            disabled={busyThis}
                            onClick={() => void installCppPackage(pkg.id, pkg.name)}
                            className="shrink-0 rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {installingTool === pkg.id
                              ? "Installing..."
                              : installed
                                ? "Reinstall"
                                : "Install"}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>

              {cppCatalog.length === 0 && (
                <p className="text-[11.5px] leading-snug text-tertiary">
                  No managed tool packages are cataloged for this OS/architecture yet. Install
                  clangd and the optional tools through your system package manager.
                </p>
              )}
              {cppStatus.installHint && !isLanguageMissing && (
                <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-tertiary">
                  {cppStatus.installHint}
                </p>
              )}
              <p className="text-[11.5px] text-secondary">
                {canAutoInstall
                  ? "MervCode can install the missing required C/C++ items using pinned, verified packages for this OS."
                  : "Pick any missing tool above to install a pinned package for this OS, or use your system package manager."}
              </p>
            </>
          ) : isLanguageMissing ? (
            <>
              {state.installCommand && (
                <div className="overflow-hidden rounded border border-subtle bg-canvas">
                  <div className="border-b border-subtle px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                    Install command / download
                  </div>
                  <code className="block break-all px-3 py-2 font-mono text-[11.5px] text-success">
                    {state.installCommand}
                  </code>
                </div>
              )}
              {state.installHint && (
                <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-tertiary">
                  {state.installHint}
                </p>
              )}
              <p className="text-[12px] text-secondary">
                Install {language}, then reopen the file or restart MervCode.
              </p>
            </>
          ) : (
            <>
              {state.runtimeVersion && (
                <p className="text-[11.5px] text-tertiary">
                  Detected runtime:{" "}
                  <span className="font-mono text-secondary">{state.runtimeVersion}</span>
                </p>
              )}
              <div className="overflow-hidden rounded border border-subtle bg-canvas">
                <div className="border-b border-subtle px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                  Missing tools
                </div>
                <ul className="divide-y divide-(--border)">
                  {state.missingTools?.map((tool) => (
                    <li
                      key={tool}
                      className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-secondary"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                      <span className="font-mono text-[11.5px]">{tool}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {(state.optionalMissingTools?.length ?? 0) > 0 && (
                <div className="text-[11.5px] leading-snug text-tertiary">
                  Optional (not required): {state.optionalMissingTools?.join(", ")}
                </div>
              )}
              {state.installHint && (
                <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-tertiary">
                  {state.installHint}
                </p>
              )}
              <p className="text-[12px] text-secondary">
                {canAutoInstall
                  ? "MervCode can install these tools automatically using the detected toolchain."
                  : "Automatic installation is not available for these tools on this machine. Install them manually, then reopen the file."}
              </p>
            </>
          )}

          {progress && (
            <div className="flex items-center gap-2 rounded border border-subtle bg-panel px-3 py-2 text-[11.5px] text-secondary">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  installing || installingTool ? "bg-accent" : "bg-success"
                }`}
              />
              <span className="min-w-0 break-words">{progress}</span>
            </div>
          )}

          {progressLog && (
            <div className="overflow-hidden rounded border border-subtle bg-canvas">
              <div className="flex items-center gap-2 border-b border-subtle px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                <i className="bi bi-terminal text-[11px]" />
                Install log
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-5 text-secondary">
                {progressLog}
              </pre>
            </div>
          )}

          {error && (
            <div className="whitespace-pre-wrap rounded border border-danger/30 bg-danger-soft px-3 py-2 text-[11.5px] text-danger">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 gap-2 border-t border-subtle bg-panel px-4 py-3">
          {canAutoInstall && (
            <button
              type="button"
              onClick={handleInstall}
              disabled={installing || Boolean(installingTool)}
              className="flex-1 rounded bg-accent px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              {installing
                ? "Installing..."
                : isCpp
                  ? isLanguageMissing
                    ? "Install Required Toolchain"
                    : "Install Required Tools"
                  : "Install Tools"}
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            disabled={installing || Boolean(installingTool)}
            className={`${canAutoInstall ? "" : "flex-1"} rounded border border-subtle-strong bg-surface px-3.5 py-1.5 text-[12px] font-medium text-secondary transition-colors hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {isCpp ? "Close" : isLanguageMissing || !canAutoInstall ? "Close" : "Skip"}
          </button>
        </div>
      </div>
    </div>
  );
}
