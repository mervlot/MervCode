import { useCallback, useState } from "react";
import { AdbPull, AdbPush, FileDialog, SaveFileDialog } from "../../../../wailsjs/go/main/App";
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

interface FilesSectionProps {
  serial: string | null;
}

export default function FilesSection({ serial }: FilesSectionProps) {
  const [open, setOpen] = useState(false);
  const [localPath, setLocalPath] = useState("");
  const [remotePath, setRemotePath] = useState("/sdcard/Download/");
  const [pullRemote, setPullRemote] = useState("/sdcard/Download/");
  const [busy, setBusy] = useState<string | null>(null);
  const [output, setOutput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((res: main.AdbResult) => {
    setOutput(`${res.ok ? "OK" : `exit ${res.exitCode}`}\n${res.output}`);
  }, []);

  const push = useCallback(async () => {
    if (!serial || !localPath.trim()) return;
    setBusy("push");
    setError(null);
    try {
      show(await AdbPush(serial, localPath.trim(), remotePath.trim()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [localPath, remotePath, serial, show]);

  const pull = useCallback(async () => {
    if (!serial || !pullRemote.trim()) return;
    const base = pullRemote.split("/").filter(Boolean).pop() ?? "pulled-file";
    const dest = await SaveFileDialog("Save pulled file", base);
    if (!dest) return;
    setBusy("pull");
    setError(null);
    try {
      show(await AdbPull(serial, pullRemote.trim(), dest));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [pullRemote, serial, show]);

  if (!serial) return null;

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>Files</span>
        <button type="button" className={buttonClass} onClick={() => setOpen((v) => !v)}>
          {open ? "Collapse" : "Open"}
        </button>
      </div>

      {open && (
        <div className={sectionBodyClass}>
          <div className="space-y-1">
            <span className="text-[11px] text-tertiary">Push to device</span>
            <div className="flex gap-1">
              <input
                className={inputClass}
                value={localPath}
                placeholder="local file"
                onChange={(e) => setLocalPath(e.target.value)}
                spellCheck={false}
              />
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  void FileDialog("Select file to push", "*").then((file) => {
                    if (file) setLocalPath(file);
                  });
                }}
              >
                File
              </button>
            </div>
            <div className="flex gap-1">
              <input
                className={inputClass}
                value={remotePath}
                placeholder="/sdcard/Download/"
                onChange={(e) => setRemotePath(e.target.value)}
                spellCheck={false}
              />
              <button
                type="button"
                className={primaryButtonClass}
                disabled={busy !== null || !localPath.trim()}
                onClick={() => void push()}
              >
                Push
              </button>
            </div>
          </div>

          <div className="space-y-1 pt-1">
            <span className="text-[11px] text-tertiary">Pull from device</span>
            <div className="flex gap-1">
              <input
                className={inputClass}
                value={pullRemote}
                placeholder="/sdcard/Download/file"
                onChange={(e) => setPullRemote(e.target.value)}
                spellCheck={false}
              />
              <button
                type="button"
                className={primaryButtonClass}
                disabled={busy !== null || !pullRemote.trim()}
                onClick={() => void pull()}
              >
                Pull
              </button>
            </div>
          </div>

          {output && <pre className={monoClass}>{output}</pre>}
          {error && <p className="text-[11px] text-red-400 whitespace-pre-wrap">{error}</p>}
        </div>
      )}
    </section>
  );
}
