import { useCallback, useEffect, useState } from "react";
import { SelectField } from "@/components/controls/SelectField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CheckLanguageTools,
  CppBuildActiveFile,
  CppEnvironment,
  CppRunBinary,
  CppToolchainCatalog,
  GetCppConfig,
  InstallManagedCppToolchain,
  ListManagedCppToolchains,
  SetCppConfig,
  UninstallManagedCppToolchain,
} from "../../../wailsjs/go/main/App";
import type { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import {
  errorText,
  panelHeaderClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
} from "./android/shared";
import PathValue from "./PathValue";

interface Props {
  onBack: () => void;
  rootPath: string | null;
}

const hostPlatform = navigator.userAgent.includes("Windows")
  ? "windows"
  : navigator.userAgent.includes("Mac")
    ? "darwin"
    : "linux";

export default function CppPanel({ onBack, rootPath }: Props) {
  const [env, setEnv] = useState<main.CppEnvironment | null>(null);
  const [cfg, setCfg] = useState<main.CppConfig | null>(null);
  const [catalog, setCatalog] = useState<main.CppToolchainPackage[]>([]);
  const [managed, setManaged] = useState<main.CppToolchainManifest[]>([]);
  const [toolStatus, setToolStatus] = useState<main.ToolStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileToBuild, setFileToBuild] = useState("");
  const [buildOutput, setBuildOutput] = useState("");
  const [lastBinary, setLastBinary] = useState("");

  const load = useCallback(async () => {
    try {
      const [e, c, cat, man, ts] = await Promise.all([
        CppEnvironment(),
        GetCppConfig(),
        CppToolchainCatalog().catch(() => []),
        ListManagedCppToolchains().catch(() => []),
        CheckLanguageTools("cpp").catch(() => null),
      ]);
      let currentCfg = c;
      // Repair a stale selectedToolchain id left over from an older
      // detection scheme (or a removed toolchain) so config and panel agree.
      if (e.selectedId && c.selectedToolchain !== e.selectedId) {
        try {
          currentCfg = await SetCppConfig({ ...c, selectedToolchain: e.selectedId });
        } catch {
          // Keep the loaded config; selection fallback still works.
        }
      }
      setEnv(e);
      setCfg(currentCfg);
      setCatalog(cat || []);
      setManaged(man || []);
      setToolStatus(ts);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const off = EventsOn(
      "cpp:installProgress",
      (event: { message?: string; status?: string } = {}) => {
        if (event.message) setProgress(event.message);
        if (event.status === "success" || event.status === "error") {
          if (event.status === "error" && event.message) setError(event.message);
        }
      },
    );
    return () => off();
  }, []);

  const selectToolchain = async (id: string) => {
    if (!cfg) return;
    setBusy("select");
    setError(null);
    try {
      const next = await SetCppConfig({ ...cfg, selectedToolchain: id });
      setCfg(next);
      await load();
      setMessage("Selected C/C++ toolchain updated.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const install = async (id: string) => {
    setBusy(`install:${id}`);
    setError(null);
    setMessage(null);
    setProgress("");
    try {
      await InstallManagedCppToolchain(id);
      setMessage("Managed C/C++ package installed.");
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
      setProgress("");
    }
  };

  const uninstall = async (id: string) => {
    setBusy(`uninstall:${id}`);
    setError(null);
    try {
      await UninstallManagedCppToolchain(id);
      setMessage("Managed C/C++ package removed.");
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const saveConfig = async () => {
    if (!cfg) return;
    setBusy("config");
    setError(null);
    setMessage(null);
    try {
      const next = await SetCppConfig({
        selectedToolchain: cfg.selectedToolchain,
        compileCommandsDir: cfg.compileCommandsDir?.trim() || "",
        standardC: cfg.standardC || "c17",
        standardCxx: cfg.standardCxx || "c++20",
      });
      setCfg(next);
      setMessage("C/C++ configuration saved.");
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const buildFile = async () => {
    const target = fileToBuild.trim();
    if (!target) return;
    setBusy("build");
    setError(null);
    setMessage(null);
    try {
      const res = await CppBuildActiveFile(target);
      setBuildOutput(
        [res.command ? `$ ${res.command}` : "", res.output || "", res.error ? res.error : ""]
          .filter(Boolean)
          .join("\n")
          .slice(-20000),
      );
      if (res.success) {
        setLastBinary(res.binary || "");
        setMessage("Build succeeded.");
      } else {
        setError(res.error || "Build failed.");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const runBinary = async () => {
    if (!lastBinary) return;
    setBusy("run");
    setError(null);
    try {
      const res = await CppRunBinary(lastBinary);
      setBuildOutput((prev) =>
        [prev, `$ ${res.command}`, res.output || ""].join("\n").slice(-20000),
      );
      if (!res.success) setError(res.error || "Run failed.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const selected = env?.toolchains?.find((t) => t.id === env.selectedId) || env?.toolchains?.[0];
  const missingRequired = new Set(toolStatus?.missingTools ?? []);
  const missingOptional = new Set(toolStatus?.optionalMissingTools ?? []);
  const toolPackages = new Map(
    catalog.filter((pkg) => Boolean(pkg.tool)).map((pkg) => [pkg.tool as string, pkg]),
  );
  const toolRows = [
    { name: "clangd", required: true, detail: env?.clangd || "" },
    { name: "clang-format", required: false, detail: selected?.clangFormat || "" },
    { name: "clang-tidy", required: false, detail: selected?.clangTidy || "" },
    { name: "cmake", required: false, detail: env?.cmakeVersion || "" },
    { name: "ninja", required: false, detail: env?.ninjaVersion || "" },
    { name: "nasm", required: false, detail: env?.nasmVersion || "" },
  ];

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
          <span className="truncate text-[12.5px] font-medium text-primary">C/C++</span>
          <span className="truncate text-[10.5px] text-tertiary">
            {selected ? selected.name : "No toolchain"}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-tertiary hover:text-primary"
          onClick={() => void load()}
          disabled={!!busy}
          title="Refresh C/C++ environment"
        >
          <i className={`bi bi-arrow-clockwise text-[12px] ${busy ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <div className="panel-sections min-h-0 flex-1 overflow-y-auto">
        {(message || error) && (
          <div className="space-y-2 px-3 pt-3">
            {message && (
              <div className="rounded border border-success/25 bg-success/10 px-2.5 py-2 text-[11.5px] text-success">
                {message}
              </div>
            )}
            {error && (
              <div className="whitespace-pre-wrap rounded border border-danger/25 bg-danger-soft px-2.5 py-2 text-[11.5px] text-danger">
                {error}
              </div>
            )}
          </div>
        )}

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Selected toolchain</span>
            <span className="text-[10px] text-tertiary">{env?.toolchains?.length ?? 0} found</span>
          </div>
          <div className={sectionBodyClass}>
            {selected ? (
              <div className="space-y-2 text-[11px] text-secondary">
                <div className="font-medium text-primary">{selected.name}</div>
                <div className="text-tertiary">{selected.version || "Unknown version"}</div>
                {selected.target && <div className="text-tertiary">Target: {selected.target}</div>}
                {selected.compilerCxx && (
                  <PathValue label="C++ compiler path" value={selected.compilerCxx} />
                )}
                {selected.compilerC && (
                  <PathValue label="C compiler path" value={selected.compilerC} />
                )}
                {selected.debugger && <PathValue label="Debugger path" value={selected.debugger} />}
                {selected.clangd && <PathValue label="clangd" value={selected.clangd} />}
                {selected.clangFormat && (
                  <PathValue label="clang-format" value={selected.clangFormat} />
                )}
                {selected.clangTidy && <PathValue label="clang-tidy" value={selected.clangTidy} />}
                {selected.cmake && <PathValue label="CMake" value={selected.cmake} />}
                {selected.ninja && <PathValue label="Ninja" value={selected.ninja} />}
                {selected.make && <PathValue label="Make" value={selected.make} />}
                {selected.nasm && <PathValue label="NASM" value={selected.nasm} />}
              </div>
            ) : (
              <div className="text-[11.5px] text-tertiary">
                No C/C++ compiler detected. On Windows, install a managed compiler toolchain below;
                on Linux install GCC or Clang through your package manager (clangd and the optional
                tools still have managed installers below). On macOS use Xcode Command Line Tools.
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Toolchains</span>
          </div>
          <div className={`${sectionBodyClass} space-y-0`}>
            {env?.toolchains?.length ? (
              <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
                {env.toolchains.map((t) => (
                  <div
                    key={t.id}
                    className="flex min-w-0 items-start justify-between gap-3 px-3 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${t.available ? "bg-success" : "bg-danger"}`}
                        />
                        <span className="truncate text-[11.5px] font-medium text-primary">
                          {t.name}
                        </span>
                        <span className="text-[10px] text-tertiary">{t.kind}</span>
                      </div>
                      <div className="truncate text-[10.5px] text-tertiary">
                        {t.version || t.target || t.source || ""}
                      </div>
                    </div>
                    {env.selectedId !== t.id && (
                      <Button
                        type="button"
                        variant="outline" size="xs"
                        disabled={!!busy}
                        onClick={() => void selectToolchain(t.id)}
                      >
                        Use
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11.5px] text-tertiary">No toolchains detected yet.</div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Tools</span>
            <span className="text-[10px] text-tertiary">
              {catalog.length > 0 ? `${hostPlatform} installers` : "system tools"}
            </span>
          </div>
          <div className={sectionBodyClass}>
            <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
              {toolRows.map((row) => {
                const missing = missingRequired.has(row.name) || missingOptional.has(row.name);
                const present = toolStatus ? !missing : Boolean(row.detail);
                const pkg = toolPackages.get(row.name);
                const installedManifest = pkg
                  ? managed.find((m) => m.package.id === pkg.id)
                  : undefined;
                const installing = pkg ? busy === `install:${pkg.id}` : false;
                return (
                  <div
                    key={row.name}
                    className="flex min-w-0 items-start justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${present ? "bg-success" : "bg-warning"}`}
                        />
                        <span className="font-mono text-[11px] text-primary">{row.name}</span>
                        {row.required && (
                          <span className="text-[9px] uppercase tracking-wide text-tertiary">
                            required
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10px] text-tertiary" title={row.detail}>
                        {present ? row.detail || "available" : "not found"}
                      </div>
                    </div>
                    {!present && pkg && (
                      <Button
                        type="button"
                        variant="outline" size="xs"
                        disabled={!!busy}
                        onClick={() => void install(pkg.id)}
                      >
                        {installing ? "Installing…" : installedManifest ? "Reinstall" : "Install"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            {!toolStatus && (
              <div className="pt-2 text-[10.5px] text-tertiary">
                Tool status unavailable. Refresh to check required and optional C/C++ tools.
              </div>
            )}
            <div className="space-y-1 pt-2 text-[10.5px] text-tertiary">
              <div>
                GNU Make: <span className="text-secondary">{selected?.make || "not found"}</span>
              </div>
              <div>
                Debugger:{" "}
                <span className="text-secondary">{selected?.debugger || "not found"}</span>
              </div>
            </div>
            {env?.clangdPath && (
              <div className="pt-2">
                <PathValue label="clangd path" value={env.clangdPath} />
              </div>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Configuration</span>
          </div>
          <div className={sectionBodyClass}>
            <div className="grid grid-cols-2 gap-2">
              <label htmlFor="merv-cpppanel-439" className="block space-y-1">
                <span className="text-[11px] text-tertiary">C standard</span>
                <SelectField
                  id="merv-cpppanel-439"
                  value={cfg?.standardC || "c17"}
                  disabled={!cfg || !!busy}
                  onValueChange={(v) =>
                    setCfg((prev) => (prev ? { ...prev, standardC: v } : prev))
                  }
                  options={["c11", "c17", "c23", "gnu11", "gnu17", "gnu23"].map((std) => ({
                    value: std,
                    label: std,
                  }))}
                  aria-label="C standard"
                  className="w-full"
                />
              </label>
              <label htmlFor="merv-cpppanel-455" className="block space-y-1">
                <span className="text-[11px] text-tertiary">C++ standard</span>
                <SelectField
                  id="merv-cpppanel-455"
                  value={cfg?.standardCxx || "c++20"}
                  disabled={!cfg || !!busy}
                  onValueChange={(v) =>
                    setCfg((prev) => (prev ? { ...prev, standardCxx: v } : prev))
                  }
                  options={["c++14", "c++17", "c++20", "c++23", "gnu++17", "gnu++20", "gnu++23"].map(
                    (std) => ({ value: std, label: std }),
                  )}
                  aria-label="C++ standard"
                  className="w-full"
                />
              </label>
            </div>
            <label htmlFor="merv-cpppanel-471" className="block space-y-1">
              <span className="text-[11px] text-tertiary">
                Compile commands directory (optional)
              </span>
              <Input
                id="merv-cpppanel-471"

                value={cfg?.compileCommandsDir || ""}
                disabled={!cfg || !!busy}
                onChange={(e) =>
                  setCfg((prev) => (prev ? { ...prev, compileCommandsDir: e.target.value } : prev))
                }
                placeholder="build (relative to workspace) or absolute path"
                spellCheck={false}
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-tertiary">
                Used by clangd, clang-tidy, and single-file builds.
              </span>
              <Button
                type="button"
                variant="default" size="xs"
                disabled={!cfg || !!busy}
                onClick={() => void saveConfig()}
              >
                {busy === "config" ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Managed installs</span>
            <span className="text-[10px] text-tertiary">
              {catalog[0] ? `${catalog[0].platform}/${catalog[0].arch}` : hostPlatform}
            </span>
          </div>
          <div className={sectionBodyClass}>
            <p className="text-[10.5px] leading-snug text-tertiary">
              OS-tailored standalone tools and compiler toolchains installed into MervCode&apos;s
              toolchains directory. Every archive is checked against a pinned SHA-256 and inspected
              before activation. On Linux, NASM is built from its pinned official source archive
              using your installed Make and C compiler. No global PATH changes.
            </p>
            <div className="-mx-3 divide-y divide-subtle border-y border-subtle">
              {catalog.map((pkg) => {
                const installed = managed.find((m) => m.package.id === pkg.id);
                return (
                  <div key={pkg.id} className="px-3 py-3 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-primary">{pkg.name}</div>
                        <div className="text-[10px] text-tertiary">
                          {pkg.tool ? "tool" : "toolchain"} · {pkg.version} · {pkg.platform}/
                          {pkg.arch}
                        </div>
                      </div>
                      {installed ? (
                        <Button
                          type="button"
                          variant="destructive-outline" size="xs"
                          disabled={!!busy}
                          onClick={() => void uninstall(pkg.id)}
                        >
                          Remove
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="default" size="xs"
                          disabled={!!busy}
                          onClick={() => void install(pkg.id)}
                        >
                          {busy === `install:${pkg.id}` ? "Installing…" : "Install"}
                        </Button>
                      )}
                    </div>
                    <div className="text-[10.5px] text-tertiary">{pkg.notes}</div>
                    {installed && (
                      <div className="text-[10.5px] text-success">
                        Installed: {installed.health}
                      </div>
                    )}
                    {installed?.binDir && (
                      <PathValue label={`${pkg.name} bin directory`} value={installed.binDir} />
                    )}
                  </div>
                );
              })}
              {catalog.length === 0 && (
                <div className="px-3 py-3 text-[11.5px] text-tertiary">
                  No managed packages are cataloged for {hostPlatform} yet. Use your system package
                  manager or Xcode Command Line Tools.
                </div>
              )}
            </div>
            {progress && <div className="text-[11px] text-tertiary">{progress}</div>}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Build / Run</span>
          </div>
          <div className={sectionBodyClass}>
            <label htmlFor="merv-cpppanel-577" className="block space-y-1">
              <span className="text-[11.5px] text-tertiary">Source file path</span>
              <Input
                id="merv-cpppanel-577"
                className="h-7 w-full min-w-0 rounded border border-subtle-strong bg-surface-2 px-2 text-[12px] text-primary outline-none transition-colors duration-100 placeholder:text-faint hover:border-(--border-strong) focus:border-(--border-focus)"
                value={fileToBuild}
                onChange={(e) => setFileToBuild(e.target.value)}
                placeholder={rootPath ? `${rootPath}/main.cpp` : "Path to .c/.cpp file"}
                spellCheck={false}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="default" size="xs"
                disabled={!!busy || !fileToBuild.trim()}
                onClick={() => void buildFile()}
              >
                {busy === "build" ? "Building…" : "Build file"}
              </Button>
              <Button
                type="button"
                variant="outline" size="xs"
                disabled={!!busy || !lastBinary}
                onClick={() => void runBinary()}
              >
                {busy === "run" ? "Running…" : "Run binary"}
              </Button>
            </div>
            {lastBinary && <PathValue label="Built binary" value={lastBinary} />}
            {buildOutput && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-subtle bg-canvas p-2 font-mono text-[10.5px] leading-4 text-secondary">
                {buildOutput}
              </pre>
            )}
          </div>
        </section>

        <section>
          <div className={sectionHeaderClass}>
            <span className={sectionLabelClass}>Project</span>
          </div>
          <div className={sectionBodyClass}>
            {rootPath ? (
              <PathValue label="Workspace root" value={rootPath} />
            ) : (
              <div className="text-[11.5px] text-tertiary">
                Open a folder to configure project C/C++ settings.
              </div>
            )}
            <div className="text-[10.5px] leading-snug text-tertiary">
              clangd uses compile_commands.json / compile_flags.txt when present. Managed toolchains
              are injected into C/C++ terminal profiles and LSP only for the selected toolchain.
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
