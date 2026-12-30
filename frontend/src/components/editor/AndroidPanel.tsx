import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AdbDevices,
  AndroidEnvironment,
  RefreshAndroidEnvironment,
} from "../../../wailsjs/go/main/App";
import type { main } from "../../../wailsjs/go/models";
import { EventsOn } from "../../../wailsjs/runtime/runtime";
import AppsSection from "./android/AppsSection";
import BuildSection from "./android/BuildSection";
import DevicesSection from "./android/DevicesSection";
import FilesSection from "./android/FilesSection";
import MirrorSection from "./android/MirrorSection";
import { errorText, panelHeaderClass } from "./android/shared";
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
  const [environmentError, setEnvironmentError] = useState<string | null>(null);
  const [environmentLoading, setEnvironmentLoading] = useState(false);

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

  const loadEnvironment = useCallback(async (force = false) => {
    setEnvironmentLoading(true);
    setEnvironmentError(null);
    try {
      const env = force ? await RefreshAndroidEnvironment() : await AndroidEnvironment();
      setEnvironment(env);
    } catch (err) {
      setEnvironmentError(errorText(err));
    } finally {
      setEnvironmentLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
    void loadEnvironment(false);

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
    <div className="flex h-full flex-col overflow-hidden bg-panel text-primary">
      <div className={panelHeaderClass}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onBack}
          title="Back"
          aria-label="Back to Explorer"
          className="size-6 shrink-0 text-tertiary hover:text-primary"
        >
          <i className="bi bi-chevron-left text-[14px]" />
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate text-[12.5px] font-medium text-primary">Android</span>
          {environment?.sdkPath && (
            <span className="truncate font-mono text-[10.5px] text-tertiary">SDK</span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => {
            void loadDevices();
            void loadEnvironment(true);
          }}
          title="Refresh Android environment"
          aria-label="Refresh Android environment"
          className="size-6 shrink-0 text-tertiary hover:text-primary"
        >
          <i
            className={`bi bi-arrow-clockwise text-[12px] ${
              loading || environmentLoading ? "animate-spin" : ""
            }`}
          />
        </Button>
      </div>

      <div className="panel-sections min-h-0 flex-1 overflow-y-auto">
        <ToolsSection
          environment={environment}
          onEnvironment={(env) => {
            setEnvironment(env);
            setEnvironmentError(null);
          }}
          loading={environmentLoading}
          error={environmentError}
        />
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
