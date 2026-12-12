import { useCallback, useEffect, useState } from "react";
import {
  AdbDumpsysPackage,
  AdbForceStop,
  AdbInstall,
  AdbListPackages,
  AdbStartApp,
  AdbUninstall,
  FileDialog,
} from "../../../../wailsjs/go/main/App";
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
} from "./shared";

interface AppsSectionProps {
  serial: string | null;
}

export default function AppsSection({ serial }: AppsSectionProps) {
  const [open, setOpen] = useState(false);
  const [packages, setPackages] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [includeSystem, setIncludeSystem] = useState(false);
  const [selectedPkg, setSelectedPkg] = useState("");
  const [details, setDetails] = useState("");
  const [confirmPkg, setConfirmPkg] = useState<string | null>(null);
  const [apkPath, setApkPath] = useState("");
  const [reinstall, setReinstall] = useState(true);
  const [grantPermissions, setGrantPermissions] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPackages = useCallback(async () => {
    if (!serial) return;
    setBusy("packages");
    setError(null);
    try {
      const list = await AdbListPackages(serial, includeSystem, "");
      setPackages(list);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [includeSystem, serial]);

  useEffect(() => {
    if (!open) return;
    void loadPackages();
  }, [loadPackages, open]);

  useEffect(() => {
    setSelectedPkg((current) => (packages.includes(current) ? current : (packages[0] ?? "")));
  }, [packages]);

  useEffect(() => {
    if (!confirmPkg) return;
    const timer = setTimeout(() => setConfirmPkg(null), 5000);
    return () => clearTimeout(timer);
  }, [confirmPkg]);

  const filtered = filter.trim()
    ? packages.filter((pkg) => pkg.toLowerCase().includes(filter.trim().toLowerCase()))
    : packages;

  const run = useCallback(
    async (label: string, action: () => Promise<unknown>, success: string) => {
      setBusy(label);
      setError(null);
      setMessage(null);
      try {
        await action();
        setMessage(success);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  if (!serial) return null;

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>Applications</span>
        <button type="button" className={buttonClass} onClick={() => setOpen((v) => !v)}>
          {open ? "Collapse" : "Open"}
        </button>
      </div>

      {open && (
        <div className={sectionBodyClass}>
          <div className="space-y-1">
            <span className="text-[11px] text-tertiary">Install APK</span>
            <div className="flex gap-1">
              <input
                className={inputClass}
                value={apkPath}
                placeholder="path/to/app-debug.apk"
                onChange={(e) => setApkPath(e.target.value)}
                spellCheck={false}
              />
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  void FileDialog("Select APK", "*.apk").then((file) => {
                    if (file) setApkPath(file);
                  });
                }}
              >
                Browse
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-tertiary">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={reinstall}
                  onChange={(e) => setReinstall(e.target.checked)}
                />
                Reinstall (-r)
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={grantPermissions}
                  onChange={(e) => setGrantPermissions(e.target.checked)}
                />
                Grant permissions (-g)
              </label>
              <button
                type="button"
                className={primaryButtonClass}
                disabled={busy !== null || !apkPath.trim()}
                onClick={() =>
                  void run(
                    "install",
                    () => AdbInstall(serial, apkPath.trim(), reinstall, grantPermissions),
                    "Install command finished. Check the output below.",
                  )
                }
              >
                Install
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] uppercase tracking-wider text-tertiary">Packages</span>
            <label className="flex items-center gap-1 text-[11px] text-tertiary">
              <input
                type="checkbox"
                checked={includeSystem}
                onChange={(e) => setIncludeSystem(e.target.checked)}
              />
              System
            </label>
          </div>

          <input
            className={inputClass}
            value={filter}
            placeholder={`Filter ${packages.length} packages`}
            onChange={(e) => setFilter(e.target.value)}
            spellCheck={false}
          />

          <div className="max-h-40 overflow-auto rounded border border-subtle">
            {busy === "packages" ? (
              <p className="px-2 py-1 text-[11px] text-tertiary">Loading…</p>
            ) : filtered.length === 0 ? (
              <p className="px-2 py-1 text-[11px] text-tertiary">No packages.</p>
            ) : (
              filtered.map((pkg) => (
                <button
                  type="button"
                  key={pkg}
                  onClick={() => setSelectedPkg(pkg)}
                  className={`w-full text-left px-2 py-1 text-[11px] truncate ${
                    pkg === selectedPkg
                      ? "bg-accent-soft text-primary"
                      : "text-secondary hover:bg-hover"
                  }`}
                  title={pkg}
                >
                  {pkg}
                </button>
              ))
            )}
          </div>

          {selectedPkg && (
            <div className="space-y-1">
              <p className="text-[11px] text-primary break-all">{selectedPkg}</p>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      "launch",
                      () => AdbStartApp(serial, selectedPkg),
                      `Launch requested for ${selectedPkg}.`,
                    )
                  }
                >
                  Launch
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      "stop",
                      () => AdbForceStop(serial, selectedPkg),
                      `Stopped ${selectedPkg}.`,
                    )
                  }
                >
                  Force stop
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      "details",
                      async () => {
                        setDetails(await AdbDumpsysPackage(serial, selectedPkg));
                      },
                      "Package dump loaded.",
                    )
                  }
                >
                  Details
                </button>
                <button
                  type="button"
                  className={confirmPkg === selectedPkg ? dangerButtonClass : buttonClass}
                  disabled={busy !== null}
                  onClick={() => {
                    if (confirmPkg !== selectedPkg) {
                      setConfirmPkg(selectedPkg);
                      return;
                    }
                    setConfirmPkg(null);
                    void run(
                      "uninstall",
                      () => AdbUninstall(serial, selectedPkg),
                      `Uninstall requested for ${selectedPkg}.`,
                    );
                  }}
                >
                  {confirmPkg === selectedPkg ? "Confirm uninstall" : "Uninstall"}
                </button>
              </div>
              {details && <pre className={monoClass}>{details}</pre>}
            </div>
          )}

          {message && <p className="text-[11px] text-green-400 break-words">{message}</p>}
          {error && <p className="text-[11px] text-red-400 whitespace-pre-wrap">{error}</p>}
        </div>
      )}
    </section>
  );
}
