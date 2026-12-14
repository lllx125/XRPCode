// Robot status overlay. Uses only data Connection already holds (summary + cached info());
// the one extra request is a single /xrp/status call for the Wi-Fi signal strength.
import { useCallback, useEffect, useState } from "react";
import { fetchRobotStatus, type RobotInfo, type RobotStatus } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { SERVICE_VERSION } from "@/xrp-local/install";
import { readConfig, wirelessMode } from "@/xrp-local/robot-config";

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}

export function StatusPanel({ robot }: { robot: CurrentRobot }) {
  const { summary, session } = robot;
  const [info, setInfo] = useState<RobotInfo | null>(null);
  const [status, setStatus] = useState<RobotStatus | null>(null);
  const [mode, setMode] = useState<"wifi" | "bluetooth" | null>(null);
  // Phones start collapsed (the canvas needs the room).
  const [open, setOpen] = useState(() => !(typeof window.matchMedia === "function" && window.matchMedia("(max-width: 640px)").matches));
  const running = summary?.running ?? session?.running ?? false;

  useEffect(() => {
    let live = true;
    setInfo(null);
    setMode(null);
    // `info()` is cached by the session after its first call: no robot traffic here.
    session?.info().then((i) => live && setInfo(i), () => {});
    return () => {
      live = false;
    };
  }, [session]);

  useEffect(() => {
    let live = true;
    if (!open || !session || running) return;
    readConfig(session).then(
      (cfg) => live && setMode(wirelessMode(cfg)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open, session, running]);

  const connection = summary?.connection ?? null;
  const wifiIp = summary?.transports.wifi?.detail ?? null;
  const overWifi = connection?.transport === "wifi" && wifiIp;

  const refresh = useCallback(() => {
    if (wifiIp) void fetchRobotStatus(wifiIp).then(setStatus);
  }, [wifiIp]);

  // Once when the panel opens (when connected over Wi-Fi), then only on Refresh.
  useEffect(() => {
    if (open && overWifi) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, !!overWifi]);

  const others = summary
    ? Object.entries(summary.transports).filter(([k, v]) => v?.available && k !== connection?.transport).map(([k]) => k)
    : [];
  const updateAvailable = info?.service != null && info.service !== SERVICE_VERSION;

  return (
    <section aria-label="Robot status" className={"card bg-surface/80 backdrop-blur-md max-w-[calc(100vw-1.5rem)] text-xs " + (open ? "w-64 p-3" : "w-64 p-3 max-sm:w-auto max-sm:p-2")}>
      <button type="button" className="flex w-full items-center justify-between gap-2 text-sm font-semibold" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="flex items-center gap-2"><span aria-hidden className={"dot " + (connection ? "dot-success" : "")} />Status</span> <span>{open ? "-" : "+"}</span>
      </button>
      {open && (
        <dl className="mt-2 space-y-1.5 border-t border-line pt-2">
          <Row k="Connection" v={connection ? `${connection.state} via ${connection.transport}` : "not connected"} />
          {connection && summary?.transports[connection.transport]?.detail && (
            <Row k="Port" v={summary.transports[connection.transport]!.detail} />
          )}
          {others.length > 0 && <Row k="Also available" v={others.join(", ")} />}
          <Row k="Wireless mode" v={mode === "wifi" ? "Wi-Fi" : mode === "bluetooth" ? "Bluetooth" : "-"} />
          <Row k="Wi-Fi" v={info ? (info.wifi.configured ? "configured" : "not configured") : "unknown"} />
          {info?.wifi.ssid && <Row k="SSID" v={info.wifi.ssid} />}
          {info && <Row k="Wi-Fi connected" v={info.wifi.connected ? "yes" : "no"} />}
          {info?.wifi.ip && <Row k="IP" v={info.wifi.ip} />}
          {status?.wifi.rssi != null && <Row k="Signal" v={`${status.wifi.rssi} dBm`} />}
          {overWifi && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={refresh}>
              Refresh
            </button>
          )}
          <Row k="Name" v={info?.name ?? summary?.name ?? "XRP"} />
          <Row k="Id" v={info?.shortId ?? summary?.shortId ?? "-"} />
          <Row k="Model" v={info?.model ?? summary?.model ?? "-"} />
          {info && <Row k="Firmware" v={info.firmware} />}
          {info && <Row k="XRPLib" v={info.xrplib ?? "-"} />}
          {info && (
            <Row k="XRP local" v={<>{info.service ?? "not installed"}{updateAvailable && " (update available)"}</>} />
          )}
          <Row k="Running" v={summary?.running == null ? "-" : summary.running ? "yes" : "no"} />
        </dl>
      )}
    </section>
  );
}
