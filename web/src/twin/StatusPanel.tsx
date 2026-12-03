// Robot status overlay. Uses only data Connection already holds (summary + cached info());
// the one extra request is a single /xrp/status call for the Wi-Fi signal strength.
import { useCallback, useEffect, useState } from "react";
import { fetchRobotStatus, type RobotInfo, type RobotStatus } from "@xrpcode/core";
import type { CurrentRobot } from "@/site/RobotContext";
import { SERVICE_VERSION } from "@/xrp-local/install";

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-neutral-500">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}

export function StatusPanel({ robot }: { robot: CurrentRobot }) {
  const { summary, session } = robot;
  const [info, setInfo] = useState<RobotInfo | null>(null);
  const [status, setStatus] = useState<RobotStatus | null>(null);
  // Phones start collapsed (the canvas needs the room).
  const [open, setOpen] = useState(() => !(typeof window.matchMedia === "function" && window.matchMedia("(max-width: 640px)").matches));

  useEffect(() => {
    let live = true;
    // `info()` is cached by the session after its first call: no robot traffic here.
    session?.info().then((i) => live && setInfo(i), () => {});
    return () => {
      live = false;
    };
  }, [session]);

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
    <section aria-label="Robot status" className="w-64 rounded-lg border bg-white/90 p-3 text-xs shadow dark:border-neutral-700 dark:bg-neutral-900/90">
      <button type="button" className="flex w-full items-center justify-between font-semibold" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Status <span>{open ? "-" : "+"}</span>
      </button>
      {open && (
        <dl className="mt-2 space-y-1">
          <Row k="Connection" v={connection ? `${connection.state} via ${connection.transport}` : "not connected"} />
          {connection && summary?.transports[connection.transport]?.detail && (
            <Row k="Port" v={summary.transports[connection.transport]!.detail} />
          )}
          {others.length > 0 && <Row k="Also available" v={others.join(", ")} />}
          <Row k="Wi-Fi" v={info ? (info.wifi.configured ? "configured" : "not configured") : "unknown"} />
          {info?.wifi.ssid && <Row k="SSID" v={info.wifi.ssid} />}
          {info && <Row k="Wi-Fi connected" v={info.wifi.connected ? "yes" : "no"} />}
          {info?.wifi.ip && <Row k="IP" v={info.wifi.ip} />}
          {status?.wifi.rssi != null && <Row k="Signal" v={`${status.wifi.rssi} dBm`} />}
          {overWifi && (
            <button type="button" className="underline" onClick={refresh}>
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
