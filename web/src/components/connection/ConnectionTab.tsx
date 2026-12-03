/**
 * Content of Site's Connection subpage: current transport, switching, rename,
 * Wi-Fi setup and the Robot setup card (see `specs/connection.md` -> "ConnectionTab.tsx").
 */
import { isValidName, type TransportKind } from "@xrpcode/core";
import { useEffect, useState } from "react";
import { useConnection } from "@/connection/react";
import { RobotSetupCard } from "@/robot-setup/RobotSetupCard";
import { useTranslation } from "@/site/i18n";
import { setName } from "@/xrp-local/robot-config";
import { WifiSetupDialog } from "./WifiSetupDialog";

const KINDS: TransportKind[] = ["usb", "wifi", "bluetooth"];

export function ConnectionTab({ robotId }: { robotId: string }) {
  const { t } = useTranslation();
  const { mode, env, robots, sessionFor, switchTransport, refresh, browser } = useConnection();
  const robot = robots.find((r) => r.id === robotId) ?? null;
  const session = sessionFor(robotId);
  const [newName, setNewName] = useState("");
  const [wifiOpen, setWifiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ip, setIp] = useState<string | null>(null);

  useEffect(() => {
    setNewName(robot?.name ?? "");
  }, [robot?.name]);
  useEffect(() => {
    // Browser mode: the Wi-Fi button needs the robot's IP from its info.
    let cancelled = false;
    session?.info().then(
      (i) => !cancelled && setIp(i.wifi.ip),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [session]);

  const current = robot?.connection?.transport ?? null;
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      if ((e as { code?: string }).code !== "cancelled") setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Label, enabled flag and reason (tooltip) of one transport button. */
  const button = (kind: TransportKind): { label: string; enabled: boolean; reason: string; action: () => void } => {
    const names = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };
    if (mode === "app") {
      const available = robot?.transports[kind]?.available === true;
      return {
        label: names[kind],
        enabled: available,
        reason: available ? "" : t("xrpcode.connection.notAvailable", "{{kind}} is not available for this robot right now", { kind: names[kind] }),
        action: () => void run(() => switchTransport(robotId, kind)),
      };
    }
    if (kind === "wifi") {
      return {
        label: t("xrpcode.connection.openRobotPage", "Open robot page"),
        enabled: !!ip,
        reason: ip ? "" : t("xrpcode.connection.noIp", "The robot has no Wi-Fi address yet. Set up Wi-Fi first."),
        action: () => ip && browser?.openRobotPage(ip),
      };
    }
    const supported = kind === "usb" ? env.webSerial : env.webBluetooth;
    return {
      label: names[kind],
      enabled: supported,
      reason: supported ? "" : t("xrpcode.connection.notSupported", "{{kind}} isn't supported in this browser", { kind: names[kind] }),
      action: () => void run(() => (kind === "usb" ? browser!.searchUsb() : browser!.searchBluetooth())),
    };
  };

  const rename = () =>
    run(async () => {
      if (!session) return;
      await setName(session, newName);
      await session.refreshInfo();
    });

  return (
    <div className="flex flex-col gap-5 p-4">
      <section>
        <h2 className="mb-2 font-semibold">
          {t("xrpcode.connection.currentTransport", "Connected over")}: {current ?? t("xrpcode.connection.none", "not connected")}
        </h2>
        <div className="flex flex-wrap gap-2">
          {KINDS.map((kind) => {
            const b = button(kind);
            return (
              <button
                key={kind}
                className={"rounded border px-3 py-1 disabled:opacity-40 " + (current === kind ? "bg-blue-100 dark:bg-blue-900" : "")}
                disabled={!b.enabled}
                title={b.reason}
                onClick={b.action}
              >
                {b.label}
              </button>
            );
          })}
          {mode === "app" && (
            <button className="rounded border px-3 py-1" onClick={() => void run(() => switchTransport(robotId, null))}>
              {t("xrpcode.connection.automatic", "Automatic")}
            </button>
          )}
        </div>
      </section>

      {session && (
        <>
          <section className="flex items-end gap-2">
            <label className="flex flex-col text-sm">
              {t("xrpcode.connection.robotName", "Robot name")}
              <input className="rounded border px-2 py-1" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </label>
            <button className="rounded border px-3 py-1 disabled:opacity-40" disabled={!isValidName(newName) || newName === robot?.name} onClick={() => void rename()}>
              {t("xrpcode.connection.rename", "Rename")}
            </button>
            <button className="rounded border px-3 py-1" onClick={() => setWifiOpen(true)}>
              {t("xrpcode.connection.setupWifi", "Set up Wi-Fi")}
            </button>
          </section>
          <RobotSetupCard session={session} robotId={robotId} />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {wifiOpen && session && <WifiSetupDialog session={session} onClose={() => setWifiOpen(false)} />}
    </div>
  );
}
