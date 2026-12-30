import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  ListScrcpySessions,
  SaveFileDialog,
  StartScrcpy,
  StopScrcpy,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import { EventsOn } from "../../../../wailsjs/runtime/runtime";
import {
  errorText,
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
        <Button type="button" variant="outline" size="xs" onClick={() => setOpen((v) => !v)}>
          {open ? "Collapse" : "Open"}
        </Button>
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

              <label htmlFor="merv-mirrorsection-178" className="flex items-center gap-2 text-[11px] text-secondary">
                <Checkbox
                  id="merv-mirrorsection-178"
                  checked={options.lowResource}
                  onCheckedChange={(checked) => applyLowResource(checked === true)}
                />
                Low-resource preset (1024px, 30 fps, 4 Mbps, no audio)
              </label>

              <div className="grid grid-cols-3 gap-1">
                <label htmlFor="merv-mirrorsection-187" className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Max size</span>
                  <Input
                    id="merv-mirrorsection-187"
                    type="number"

                    min={0}
                    max={4096}
                    value={options.maxSize || ""}
                    placeholder="native"
                    onChange={(e) => set("maxSize", Number(e.target.value) || 0)}
                  />
                </label>
                <label htmlFor="merv-mirrorsection-199" className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Max FPS</span>
                  <Input
                    id="merv-mirrorsection-199"
                    type="number"

                    min={0}
                    max={240}
                    value={options.maxFps || ""}
                    placeholder="auto"
                    onChange={(e) => set("maxFps", Number(e.target.value) || 0)}
                  />
                </label>
                <label htmlFor="merv-mirrorsection-211" className="space-y-0.5">
                  <span className="text-[10px] text-tertiary">Mbps</span>
                  <Input
                    id="merv-mirrorsection-211"
                    type="number"

                    min={0}
                    max={100}
                    value={options.bitRateMbps || ""}
                    placeholder="default"
                    onChange={(e) => set("bitRateMbps", Number(e.target.value) || 0)}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-secondary">
                <label htmlFor="merv-mirrorsection-226" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-226"
                    checked={options.noAudio}
                    onCheckedChange={(checked) => set("noAudio", checked === true)}
                  />
                  No audio
                </label>
                <label htmlFor="merv-mirrorsection-233" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-233"
                    checked={options.noClipboard}
                    onCheckedChange={(checked) => set("noClipboard", checked === true)}
                  />
                  No clipboard sync
                </label>
                <label htmlFor="merv-mirrorsection-240" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-240"
                    checked={options.fullscreen}
                    onCheckedChange={(checked) => set("fullscreen", checked === true)}
                  />
                  Fullscreen
                </label>
                <label htmlFor="merv-mirrorsection-247" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-247"
                    checked={options.turnScreenOff}
                    onCheckedChange={(checked) => set("turnScreenOff", checked === true)}
                  />
                  Screen off
                </label>
                <label htmlFor="merv-mirrorsection-254" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-254"
                    checked={options.camera}
                    onCheckedChange={(checked) => set("camera", checked === true)}
                  />
                  Camera source
                </label>
                <label htmlFor="merv-mirrorsection-261" className="flex items-center gap-1">
                  <Checkbox
                    id="merv-mirrorsection-261"
                    checked={options.wireless || serial.includes(":")}
                    disabled={serial.includes(":")}
                    onCheckedChange={(checked) => set("wireless", checked === true)}
                  />
                  Wireless
                </label>
              </div>

              <div className="flex gap-1">
                <Input

                  value={options.record}
                  placeholder="record to file (optional)"
                  onChange={(e) => set("record", e.target.value)}
                  spellCheck={false}
                />
                <Button
                  type="button"
                  variant="outline" size="xs"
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
                </Button>
              </div>

              <div className="flex flex-wrap gap-1">
                <Button
                  type="button"
                  variant="default" size="xs"
                  disabled={busy !== null || Boolean(active)}
                  onClick={() => void start()}
                  title={active ? "A session is already running" : undefined}
                >
                  Start mirror
                </Button>
                <Button
                  type="button"
                  variant="destructive-outline" size="xs"
                  disabled={busy !== null || !active}
                  onClick={() => void stop(serial)}
                >
                  Stop
                </Button>
              </div>

              {message && <p className="text-[11px] text-success break-words">{message}</p>}
              {error && (
                <p className="text-[11px] text-danger whitespace-pre-wrap break-words">{error}</p>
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
                      <Button
                        type="button"
                        variant="outline" size="xs"
                        disabled={busy !== null}
                        onClick={() => void stop(session.serial)}
                      >
                        Stop
                      </Button>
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
