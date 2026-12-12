import { useCallback, useEffect, useState } from "react";
import { AdbDevices, AndroidEnvironment } from "../../../wailsjs/go/main/App";
import type { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import AppsSection from "./android/AppsSection";
import BuildSection from "./android/BuildSection";
import DevicesSection from "./android/DevicesSection";
import FilesSection from "./android/FilesSection";
import MirrorSection from "./android/MirrorSection";
import { errorText, sectionHeaderClass, sectionLabelClass } from "./android/shared";
import ToolsSection from "./android/ToolsSection";

interface AndroidPanelProps {
  onBack: () => void;
  rootPath: string | null;
}

export default function AndroidPanel({ onBack, rootPath }: AndroidPanelProps) {
  const [devices, setDevices] = useState<main.AdbDevice[]>([]);
  const [selectedSerial, setSelectedSerial] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [environment, setEnvironment] = useState<main.AndroidEnvironment | null>(null);

  const applyDevices = useCallback((next: main.AdbDevice[]) => {
    setDevices(next);
    setSelectedSerial((current) => {
      if (current && next.some((d) => d.serial === current)) return current;
      const authorized = next.find((d) => d.state === "device");
      return authorized?.serial ?? next[0]?.serial ?? null;
    });
  }, []);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      applyDevices(await AdbDevices());
    } catch (err) {
      applyDevices([]);
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [applyDevices]);

  const loadEnvironment = useCallback(async () => {
    try {
      setEnvironment(await AndroidEnvironment());
    } catch {
      // detection failures are shown by ToolsSection guidance
    }
  }, []);

  useEffect(() => {
    void loadDevices();
    void loadEnvironment();

    const off = EventsOn("android:devicesChanged", (event: { devices?: main.AdbDevice[] } = {}) => {
      if (Array.isArray(event.devices)) {
        applyDevices(event.devices);
        setLoading(false);
      } else {
        void loadDevices();
      }
    });
    return () => off();
  }, [applyDevices, loadDevices, loadEnvironment]);

  const selected = devices.find((d) => d.serial === selectedSerial);
  const authorizedSerial = selected?.state === "device" ? selected.serial : null;

  return (
    <div className="h-full bg-panel flex flex-col">
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>Android</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              void loadDevices();
              void loadEnvironment();
            }}
            className="text-xs px-2 py-1 rounded hover:bg-hover"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={onBack}
            className="text-xs px-2 py-1 rounded hover:bg-hover"
          >
            Back
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto divide-y divide-(--border)">
        <ToolsSection environment={environment} onEnvironment={setEnvironment} />
        <DevicesSection
          devices={devices}
          selectedSerial={selectedSerial}
          onSelect={setSelectedSerial}
          onRefresh={loadDevices}
          loading={loading}
          error={error}
        />
        <MirrorSection serial={authorizedSerial} available={Boolean(environment?.scrcpyPath)} />
        <AppsSection serial={authorizedSerial} />
        <FilesSection serial={authorizedSerial} />
        <BuildSection rootPath={rootPath} serial={authorizedSerial} />
      </div>
    </div>
  );
}
