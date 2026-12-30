import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
  errorText,
  monoClass,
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
        <Button type="button" variant="outline" size="xs" onClick={() => setOpen((v) => !v)}>
          {open ? "Collapse" : "Open"}
        </Button>
      </div>

      {open && (
        <div className={sectionBodyClass}>
          <div className="space-y-1">
            <span className="text-[11px] text-tertiary">Install APK</span>
            <div className="flex gap-1">
              <Input

                value={apkPath}
                placeholder="path/to/app-debug.apk"
                onChange={(e) => setApkPath(e.target.value)}
                spellCheck={false}
              />
              <Button
                type="button"
                variant="outline" size="xs"
                onClick={() => {
                  void FileDialog("Select APK", "*.apk").then((file) => {
                    if (file) setApkPath(file);
                  });
                }}
              >
                Browse
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-tertiary">
              <label htmlFor="merv-appssection-127" className="flex items-center gap-1">
                <Checkbox
                  id="merv-appssection-127"
                  checked={reinstall}
                  onCheckedChange={(checked) => setReinstall(checked === true)}
                />
                Reinstall (-r)
              </label>
              <label htmlFor="merv-appssection-134" className="flex items-center gap-1">
                <Checkbox
                  id="merv-appssection-134"
                  checked={grantPermissions}
                  onCheckedChange={(checked) => setGrantPermissions(checked === true)}
                />
                Grant permissions (-g)
              </label>
              <Button
                type="button"
                variant="default" size="xs"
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
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] uppercase tracking-wider text-tertiary">Packages</span>
            <label htmlFor="merv-appssection-160" className="flex items-center gap-1 text-[11px] text-tertiary">
              <Checkbox
                id="merv-appssection-160"
                checked={includeSystem}
                onCheckedChange={(checked) => setIncludeSystem(checked === true)}
              />
              System
            </label>
          </div>

          <Input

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
                <Button
                  type="button" variant="ghost" size="xs"
                  key={pkg}
                  onClick={() => setSelectedPkg(pkg)}
                  className={`h-auto w-full justify-start truncate px-2 py-1 text-left text-[11px] font-normal ${
                    pkg === selectedPkg
                      ? "bg-accent-soft text-primary"
                      : "text-secondary hover:bg-hover"
                  }`}
                  title={pkg}
                >
                  {pkg}
                </Button>
              ))
            )}
          </div>

          {selectedPkg && (
            <div className="space-y-1">
              <p className="text-[11px] text-primary break-all">{selectedPkg}</p>
              <div className="flex flex-wrap gap-1">
                <Button
                  type="button"
                  variant="outline" size="xs"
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
                </Button>
                <Button
                  type="button"
                  variant="outline" size="xs"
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
                </Button>
                <Button
                  type="button"
                  variant="outline" size="xs"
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
                </Button>
                <Button
                  type="button"
                  variant={confirmPkg === selectedPkg ? "destructive-outline" : "outline"} size="xs"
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
                </Button>
              </div>
              {details && <pre className={monoClass}>{details}</pre>}
            </div>
          )}

          {message && <p className="text-[11px] text-success break-words">{message}</p>}
          {error && <p className="text-[11px] text-danger whitespace-pre-wrap">{error}</p>}
        </div>
      )}
    </section>
  );
}
