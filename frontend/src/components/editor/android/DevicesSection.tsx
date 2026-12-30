import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdbBugreport,
  AdbConnect,
  AdbDeviceDetails,
  AdbDisconnect,
  AdbKillServer,
  AdbLogcat,
  AdbLogcatClear,
  AdbPair,
  AdbReconnect,
  AdbScreencap,
  AdbStartServer,
  AdbTcpip,
  SaveFileDialog,
} from "../../../../wailsjs/go/main/App";
import type { main } from "../../../../wailsjs/go/models";
import {
  deviceName,
  errorText,
  formatKB,
  monoClass,
  sectionBodyClass,
  sectionHeaderClass,
  sectionLabelClass,
  stateColor,
} from "./shared";

interface DevicesSectionProps {
  devices: main.AdbDevice[];
  selectedSerial: string | null;
  onSelect: (serial: string) => void;
  onRefresh: () => Promise<void>;
  loading: boolean;
  error: string | null;
}

export default function DevicesSection({
  devices,
  selectedSerial,
  onSelect,
  onRefresh,
  loading,
  error,
}: DevicesSectionProps) {
  const [wirelessOpen, setWirelessOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [pairAddress, setPairAddress] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const selected = devices.find((d) => d.serial === selectedSerial);

  const run = useCallback(
    async (label: string, action: () => Promise<unknown>, success: string) => {
      setBusy(label);
      setActionError(null);
      setMessage(null);
      try {
        await action();
        setMessage(success);
        await onRefresh();
      } catch (err) {
        setActionError(errorText(err));
      } finally {
        setBusy(null);
      }
    },
    [onRefresh],
  );

  const restartAdb = useCallback(async () => {
    setBusy("restart");
    setActionError(null);
    setMessage(null);
    try {
      await AdbKillServer();
      await AdbStartServer();
      setMessage("ADB server restarted.");
      await onRefresh();
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [onRefresh]);

  return (
    <section>
      <div className={sectionHeaderClass}>
        <span className={sectionLabelClass}>
          Devices{devices.length > 0 ? ` (${devices.length})` : ""}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline" size="xs"
            disabled={busy !== null}
            onClick={() => void restartAdb()}
            title="Run adb kill-server then start-server"
          >
            Restart ADB
          </Button>
          <Button
            type="button"
            variant="outline" size="xs"
            disabled={loading}
            onClick={() => void onRefresh()}
          >
            Refresh
          </Button>
        </div>
      </div>

      <div className="border-b border-subtle">
        {loading && devices.length === 0 ? (
          <p className="px-3 py-2 text-xs text-tertiary">Detecting devices…</p>
        ) : error ? (
          <p className="px-3 py-2 text-xs text-danger" role="alert">
            {error}
          </p>
        ) : devices.length === 0 ? (
          <div className="px-3 py-2 text-xs text-tertiary space-y-1">
            <p>No ADB devices connected.</p>
            <p>
              Connect over USB, or use Wireless debugging and connect to{" "}
              <code className="font-mono text-secondary">host:port</code> below.
            </p>
          </div>
        ) : (
          devices.map((device) => (
            <Button
              type="button" variant="ghost" size="sm"
              key={device.serial}
              onClick={() => onSelect(device.serial)}
              className={`h-auto w-full justify-start flex-col items-stretch gap-0 whitespace-normal rounded-none border-b border-subtle px-3 py-2 text-left font-normal ${
                device.serial === selectedSerial ? "bg-accent-soft" : "hover:bg-hover"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-primary font-medium truncate">
                  {deviceName(device)}
                </span>
                <span className={`text-[11px] shrink-0 ${stateColor(device.state)}`}>
                  {device.state}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-tertiary">
                <span className="truncate">{device.serial}</span>
                <span className="shrink-0">
                  {device.connection}
                  {device.android ? ` · Android ${device.android}` : ""}
                </span>
              </div>
            </Button>
          ))
        )}
      </div>

      <div className={sectionBodyClass}>
        <Button
          type="button" variant="link" size="xs"
          className="h-auto p-0 text-[11px]"
          onClick={() => setWirelessOpen((v) => !v)}
        >
          {wirelessOpen ? "Hide wireless debugging" : "Wireless debugging…"}
        </Button>

        {wirelessOpen && (
          <div className="space-y-2 rounded border border-subtle p-2">
            <div className="space-y-1">
              <span className="text-[11px] text-tertiary">Connect to a device (pair first)</span>
              <div className="flex gap-1">
                <Input

                  value={address}
                  placeholder="192.168.1.20:5555"
                  onChange={(e) => setAddress(e.target.value)}
                  spellCheck={false}
                />
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={busy !== null || !address.trim()}
                  onClick={() =>
                    void run(
                      "connect",
                      () => AdbConnect(address.trim()),
                      `Connect requested for ${address.trim()}.`,
                    )
                  }
                >
                  Connect
                </Button>
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={busy !== null || !address.trim()}
                  onClick={() =>
                    void run(
                      "disconnect",
                      () => AdbDisconnect(address.trim()),
                      `Disconnected ${address.trim()}.`,
                    )
                  }
                >
                  Disconnect
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] text-tertiary">
                Pair (code is never stored or logged)
              </span>
              <div className="flex gap-1">
                <Input

                  value={pairAddress}
                  placeholder="pair host:port"
                  onChange={(e) => setPairAddress(e.target.value)}
                  spellCheck={false}
                />
                <Input
                  className="w-24"
                  value={pairCode}
                  placeholder="code"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(e) => setPairCode(e.target.value)}
                  spellCheck={false}
                />
                <Button
                  type="button"
                  variant="outline" size="xs"
                  disabled={
                    busy !== null || !pairAddress.trim() || !/^\d{6}$/.test(pairCode.trim())
                  }
                  onClick={() =>
                    void run(
                      "pair",
                      () => AdbPair(pairAddress.trim(), pairCode.trim()),
                      "Pairing completed.",
                    )
                  }
                >
                  Pair
                </Button>
              </div>
            </div>

            {selected?.serial && (
              <Button
                type="button"
                variant="outline" size="xs"
                disabled={busy !== null || selected.state !== "device"}
                onClick={() =>
                  void run(
                    "tcpip",
                    () => AdbTcpip(selected.serial, 5555),
                    "TCP/IP mode enabled on port 5555. Reconnect with this device's IP.",
                  )
                }
                title="adb tcpip 5555"
              >
                Enable TCP/IP on {deviceName(selected)}
              </Button>
            )}
          </div>
        )}

        {message && <p className="text-[11px] text-success">{message}</p>}
        {actionError && (
          <p className="text-[11px] text-danger whitespace-pre-wrap">{actionError}</p>
        )}

        {selected?.state === "unauthorized" && (
          <p className="text-[11px] text-warning">
            Unlock the device and accept the USB debugging authorization prompt, then refresh.
          </p>
        )}

        {selected && selected.state === "device" && (
          <SelectedDevicePanel key={selected.serial} device={selected} onRefresh={onRefresh} />
        )}

        {selected && selected.state !== "device" && (
          <Button
            type="button"
            variant="outline" size="xs"
            disabled={busy !== null}
            onClick={() =>
              void run("reconnect", () => AdbReconnect(selected.serial), "Reconnect requested.")
            }
          >
            Reconnect {selected.serial}
          </Button>
        )}
      </div>
    </section>
  );
}

function SelectedDevicePanel({
  device,
  onRefresh,
}: {
  device: main.AdbDevice;
  onRefresh: () => Promise<void>;
}) {
  const [details, setDetails] = useState<main.AdbDeviceDetails | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [logcat, setLogcat] = useState("");
  const [lines, setLines] = useState(300);
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    setBusy("details");
    setDetailsError(null);
    try {
      setDetails(await AdbDeviceDetails(device.serial));
    } catch (err) {
      setDetailsError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [device.serial]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const openShell = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent("mervcode:terminal:open", {
        detail: {
          profile: "adb",
          serial: device.serial,
          label: deviceName(device),
        },
      }),
    );
  }, [device]);

  const capture = useCallback(async () => {
    const dest = await SaveFileDialog(
      "Save screenshot",
      `screenshot-${device.serial.replace(/[^A-Za-z0-9_-]/g, "_")}.png`,
    );
    if (!dest) return;
    setBusy("screenshot");
    setDetailsError(null);
    try {
      const path = await AdbScreencap(device.serial, dest);
      setMessage(`Screenshot saved to ${path}`);
    } catch (err) {
      setDetailsError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [device.serial]);

  const bugreport = useCallback(async () => {
    setBusy("bugreport");
    setDetailsError(null);
    setMessage(null);
    try {
      const path = await AdbBugreport(device.serial);
      setMessage(`Bugreport written to ${path}`);
    } catch (err) {
      setDetailsError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [device.serial]);

  const loadLogcat = useCallback(async () => {
    setBusy("logcat");
    setDetailsError(null);
    try {
      setLogcat(await AdbLogcat(device.serial, lines, filter));
    } catch (err) {
      setDetailsError(errorText(err));
    } finally {
      setBusy(null);
    }
  }, [device.serial, filter, lines]);

  return (
    <div className="space-y-2 pt-1">
      <div className="flex flex-wrap gap-1">
        <Button type="button" variant="default" size="xs" onClick={openShell}>
          ADB shell
        </Button>
        <Button
          type="button"
          variant="outline" size="xs"
          disabled={busy !== null}
          onClick={() => void loadDetails()}
        >
          Device info
        </Button>
        <Button
          type="button"
          variant="outline" size="xs"
          disabled={busy !== null}
          onClick={() => void capture()}
        >
          Screenshot
        </Button>
        <Button
          type="button"
          variant="outline" size="xs"
          disabled={busy !== null}
          onClick={() => void bugreport()}
        >
          Bugreport
        </Button>
        <Button
          type="button"
          variant="outline" size="xs"
          disabled={busy !== null}
          onClick={() => {
            void AdbReconnect(device.serial)
              .then(onRefresh)
              .catch(() => {});
          }}
        >
          Reconnect
        </Button>
      </div>

      {message && <p className="text-[11px] text-success break-words">{message}</p>}
      {detailsError && (
        <p className="text-[11px] text-danger whitespace-pre-wrap">{detailsError}</p>
      )}

      {busy === "details" && !details ? (
        <p className="text-[11px] text-tertiary">Reading device info…</p>
      ) : details ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
          <dt className="text-tertiary">Model</dt>
          <dd className="text-primary">
            {details.model}
            {details.manufacturer ? ` · ${details.manufacturer}` : ""}
          </dd>
          <dt className="text-tertiary">Android</dt>
          <dd className="text-primary">
            {details.android || "—"}
            {details.sdk ? ` (API ${details.sdk})` : ""}
          </dd>
          <dt className="text-tertiary">CPU</dt>
          <dd className="text-primary">
            {details.cpu || details.abi || "—"}
            {details.cpuCores ? ` · ${details.cpuCores} cores` : ""}
          </dd>
          <dt className="text-tertiary">Display</dt>
          <dd className="text-primary">
            {details.resolution || "—"}
            {details.density ? ` @ ${details.density}dpi` : ""}
          </dd>
          <dt className="text-tertiary">Battery</dt>
          <dd className="text-primary">
            {details.battery.level}% · {details.battery.status || "—"}
            {details.battery.temperature ? ` · ${details.battery.temperature.toFixed(1)}°C` : ""}
          </dd>
          <dt className="text-tertiary">Memory</dt>
          <dd className="text-primary">
            {formatKB(details.memoryAvailableKb)} free of {formatKB(details.memoryTotalKb)}
          </dd>
          {details.storage.map((entry) => (
            <span key={entry.mount} className="contents">
              <dt className="text-tertiary truncate">{entry.mount}</dt>
              <dd className="text-primary">
                {formatKB(entry.usedKb)} / {formatKB(entry.totalKb)} ({entry.usePercent}%)
              </dd>
            </span>
          ))}
        </dl>
      ) : null}

      <div className="space-y-1 pt-1">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider text-tertiary">Logcat</span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline" size="xs"
              disabled={busy !== null}
              onClick={() => void loadLogcat()}
            >
              Load
            </Button>
            <Button
              type="button"
              variant="outline" size="xs"
              disabled={busy !== null}
              onClick={() => {
                void AdbLogcatClear(device.serial)
                  .then(() => setLogcat(""))
                  .catch((err) => setDetailsError(errorText(err)));
              }}
            >
              Clear
            </Button>
          </div>
        </div>
        <div className="flex gap-1">
          <Input
            className="w-20"
            type="number"
            min={1}
            max={5000}
            value={lines}
            onChange={(e) => setLines(Number(e.target.value) || 300)}
            title="Line count"
          />
          <Input

            value={filter}
            placeholder="filter tag (optional)"
            onChange={(e) => setFilter(e.target.value)}
            spellCheck={false}
          />
        </div>
        {logcat ? (
          <pre className={monoClass}>{logcat}</pre>
        ) : (
          <p className="text-[11px] text-tertiary">
            Load recent logcat output from {device.serial}.
          </p>
        )}
      </div>
    </div>
  );
}
