import { useCallback, useEffect, useState } from "react";
import {
  ListScrcpySessions,
  SaveFileDialog,
  StartScrcpy,
  StopScrcpy,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import { EventsOn } from "../../../../wailsjs/runtime/runtime";
import {
  buttonClass,
  dangerButtonClass,
  errorText,
  inputClass,
  primaryButtonClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
} from "./shared";

interface MirrorSectionProps {
  serial: string | null;
  available: boolean;
}

interface Options {
  maxSize: number;
  maxFps: number;
  bitRateMbps: number;
  noAudio: boolean;
  record: string;
  noClipboard: boolean;
  fullscreen: boolean;
  turnScreenOff: boolean;
  camera: boolean;
  wireless: boolean;
  lowResource: boolean;
}

const defaultOptions: Options = {
  maxSize: 0,
  maxFps: 0,
  bitRateMbps: 0,
  noAudio: false,
  record: "",
  noClipboard: false,
  fullscreen: false,
  turnScreenOff: false,
  camera: false,
  wireless: false,
  lowResource: false,
};

export default function MirrorSection({ serial, available }: MirrorSectionProps) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options>(defaultOptions);
  const [sessions, setSessions] = useState<main.ScrcpySession[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await ListScrcpySessions());
    } catch {
      // detection errors surface on start
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
    const offChanged = EventsOn("android:scrcpyChanged", () => {
      void refreshSessions();
    });
    const offExit = EventsOn(
      "android:scrcpyExit",
      (event: { serial?: string; exitCode?: number; ok?: boolean; output?: string } = {}) => {
        if (event.ok === false) {
          setError(
            `scrcpy for ${event.serial ?? "device"} exited with code ${event.exitCode ?? 1}${
              event.output ? `\n${event.output}` : ""
            }`,
          );
        }
      },
    );
    return () => {
      offChanged();
      offExit();
    };
  }, [refreshSessions]);

  const active = serial ? sessions.find((s) => s.serial === serial) : undefined;

  const set = useCallback(<K extends keyof Options>(key: K, value: Options[K]) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  }, []);

  const applyLowResource = useCallback((enabled: boolean) => {
    setOptions((prev) => ({
      ...prev,
      lowResource: enabled,
      maxSize: enabled ? 1024 : 0,
      maxFps: enabled ? 30 : 0,
      bitRateMbps: enabled ? 4 : 0,
      noAudio: enabled ? true : prev.noAudio,
    }));
  }, []);

  const start = useCallback(async () => {
    if (!serial) return;
    setBusy("start");
    setError(null);
    setMessage(null);
    try {
      const session = await StartScrcpy(serial, {
        maxSize: options.maxSize,
        maxFps: options.maxFps,
        bitRateMbps: options.bitRateMbps,
        noAudio: options.noAudio,
        record: options.record,
        noClipboard: options.noClipboard,
        fullscreen: options.fullscreen,
        turnScreenOff: options.turnScreenOff,
        camera: options.camera,
        wireless: options.wireless || serial.includes(":"),
      });
      setMessage(`scrcpy started (pid ${session.pid}).`);
      await refreshSessions();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [options, refreshSessions, serial]);

  const stop = useCallback(
    async (target: string) => {
      setBusy("stop");
      setError(null);
      try {
        await StopScrcpy(target);
        setMessage(`Stopped scrcpy for ${target}.`);
        await refreshSessions();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(null);
      }
    },
    [refreshSessions],
  );

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>Screen mirroring</span>
        <button type="button" className={buttonClass} onClick={() => setOpen((v) => !v)}>
          {open ? "Collapse" : "Open"}
        </button>
      </div>

      {open && (
        <div className={sectionBodyClass}>
          {!available ? (
            <p className="text-[11px] text-tertiary">
              scrcpy was not detected. Install it from the official project
              (github.com/Genymobile/scrcpy) or set its path in SDK &amp; tools.
            </p>
          ) : !serial ? (
            <p className="text-[11px] text-tertiary">Select an authorized device to mirror.</p>
          ) : (
            <>
              <p className="text-[11px] text-tertiary">
                scrcpy opens its own window. MervCode tracks and stops the process; it does not
                embed the mirror.
              </p>

              <label className="flex items-center gap-2 text-[11px] text-secondary">
                <input
                  type="checkbox"
                  checked={options.lowResource}
                  onChange={(e) => applyLowResource(e.target.checked)}
                />
                Low-resource preset (1024px, 30 fps, 4 Mbps, no audio)
              </label>

              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Max size</span>
                  <input
                    type="number"
                    className={inputClass}
                    min={0}
                    max={4096}
                    value={options.maxSize || ""}
                    placeholder="native"
                    onChange={(e) => set("maxSize", Number(e.target.value) || 0)}
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Max FPS</span>
                  <input
                    type="number"
                    className={inputClass}
                    min={0}
                    max={240}
                    value={options.maxFps || ""}
                    placeholder="auto"
                    onChange={(e) => set("maxFps", Number(e.target.value) || 0)}
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Mbps</span>
                  <input
                    type="number"
                    className={inputClass}
                    min={0}
                    max={100}
                    value={options.bitRateMbps || ""}
                    placeholder="default"
                    onChange={(e) => set("bitRateMbps", Number(e.target.value) || 0)}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-secondary">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.noAudio}
                    onChange={(e) => set("noAudio", e.target.checked)}
                  />
                  No audio
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.noClipboard}
                    onChange={(e) => set("noClipboard", e.target.checked)}
                  />
                  No clipboard sync
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.fullscreen}
                    onChange={(e) => set("fullscreen", e.target.checked)}
                  />
                  Fullscreen
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.turnScreenOff}
                    onChange={(e) => set("turnScreenOff", e.target.checked)}
                  />
                  Screen off
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.camera}
                    onChange={(e) => set("camera", e.target.checked)}
                  />
                  Camera source
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={options.wireless || serial.includes(":")}
                    disabled={serial.includes(":")}
                    onChange={(e) => set("wireless", e.target.checked)}
                  />
                  Wireless
                </label>
              </div>

              <div className="flex gap-1">
                <input
                  className={inputClass}
                  value={options.record}
                  placeholder="record to file (optional)"
                  onChange={(e) => set("record", e.target.value)}
                  spellCheck={false}
                />
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    void SaveFileDialog(
                      "Record mirror",
                      `mirror-${serial.replace(/[^A-Za-z0-9_-]/g, "_")}.mkv`,
                    ).then((file) => {
                      if (file) set("record", file);
                    });
                  }}
                >
                  File
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  className={primaryButtonClass}
                  disabled={busy !== null || Boolean(active)}
                  onClick={() => void start()}
                  title={active ? "A session is already running" : undefined}
                >
                  Start mirror
                </button>
                <button
                  type="button"
                  className={dangerButtonClass}
                  disabled={busy !== null || !active}
                  onClick={() => void stop(serial)}
                >
                  Stop
                </button>
              </div>

              {message && <p className="text-[11px] text-green-400 break-words">{message}</p>}
              {error && (
                <p className="text-[11px] text-red-400 whitespace-pre-wrap break-words">{error}</p>
              )}

              {sessions.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-tertiary">
                    Sessions
                  </span>
                  {sessions.map((session) => (
                    <div
                      key={session.serial}
                      className="flex items-center justify-between gap-2 rounded border border-subtle px-2 py-1 text-[11px]"
                    >
                      <span className="min-w-0">
                        <span className="block text-primary truncate">
                          {session.device || session.serial}
                        </span>
                        <span className="block text-tertiary truncate">
                          pid {session.pid}
                          {session.recording ? ` · ${session.recording}` : ""}
                        </span>
                      </span>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy !== null}
                        onClick={() => void stop(session.serial)}
                      >
                        Stop
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
