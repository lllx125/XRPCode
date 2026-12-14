/**
 * Content of Site's Connection subpage: current transport, switching, rename,
 * Wi-Fi setup and the Robot setup card (see `specs/connection.md` -> "ConnectionTab.tsx").
 */
import { isValidName, type TransportKind } from "@xrpcode/core";
import { Bluetooth, Pencil, Usb, Wifi, type LucideIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router";
import { useConnection } from "@/connection/react";
import { RobotSetupCard } from "@/robot-setup/RobotSetupCard";
import { useTranslation } from "@/site/i18n";
import { setName } from "@/xrp-local/robot-config";
import { WifiSetupDialog } from "./WifiSetupDialog";
import { WirelessModeCard } from "./WirelessModeCard";

const KINDS: TransportKind[] = ["usb", "wifi", "bluetooth"];

/** Icon of each transport button. */
const KIND_ICONS: Record<TransportKind, LucideIcon> = {
  usb: Usb,
  wifi: Wifi,
  bluetooth: Bluetooth,
};

export function ConnectionTab({ robotId }: { robotId: string }) {
  const { t } = useTranslation();
  const {
    mode,
    env,
    robots,
    sessionFor,
    connect,
    disconnect,
    switchTransport,
    refresh,
    browser,
  } = useConnection();
  const robot = robots.find((r) => r.id === robotId) ?? null;
  const session = sessionFor(robotId);
  const [newName, setNewName] = useState(() => robot?.name ?? "");
  const nameHintId = useId();
  const [wifiOpen, setWifiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [ip, setIp] = useState<string | null>(null);

  useEffect(() => {
    setNewName(robot?.name ?? "");
  }, [robot?.name]);
  // `?setup=wifi` (from the first-connection prompt) opens the Wi-Fi setup once, then is removed.
  const wantsWifiSetup = params.get("setup") === "wifi";
  useEffect(() => {
    if (!wantsWifiSetup || !session) return;
    setWifiOpen(true);
    setParams(
      (p) => {
        p.delete("setup");
        return p;
      },
      { replace: true },
    );
  }, [wantsWifiSetup, session, setParams]);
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
      if ((e as { code?: string }).code !== "cancelled")
        setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** A Wi-Fi address is known from the robot's info or from its summary (app discovery). */
  const wifiKnown = !!ip || !!robot?.transports.wifi?.detail;

  /** Why a method cannot be used right now (the hover tooltip of a greyed-out button). */
  const unavailableReason = (kind: TransportKind): string => {
    if (kind === "wifi" && !wifiKnown)
      return t("xrpcode.connection.wifiNotSetUp", "Wi-Fi is not set up");
    if (mode === "browser" && kind !== "wifi") {
      return t(
        "xrpcode.connection.notSupported",
        "{{kind}} isn't supported in this browser",
        { kind: kind === "usb" ? "USB" : "Bluetooth" },
      );
    }
    if (kind === "usb")
      return t("xrpcode.connection.notWired", "Not connected by wire");
    if (kind === "bluetooth")
      return t("xrpcode.connection.notInRange", "Not in Bluetooth range");
    return t(
      "xrpcode.connection.wifiUnreachable",
      "Not reachable over Wi-Fi right now",
    );
  };

  /**
   * Label, enabled flag, reason (tooltip) and click action of one transport button.
   * Clicking a method connects or reconnects over it right away (bug #59).
   */
  const button = (
    kind: TransportKind,
  ): {
    label: string;
    enabled: boolean;
    reason: string;
    action: () => void;
  } => {
    const names = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };
    if (mode === "app") {
      const available = robot?.transports[kind]?.available === true;
      return {
        label: names[kind],
        enabled: available,
        reason: available ? "" : unavailableReason(kind),
        action: () => void run(() => switchTransport(robotId, kind)),
      };
    }
    if (kind === "wifi") {
      return {
        label: t("xrpcode.connection.openRobotPage", "Open robot page"),
        enabled: !!ip,
        reason: ip ? "" : unavailableReason(kind),
        action: () => ip && browser?.openRobotPage(ip),
      };
    }
    const supported = kind === "usb" ? env.webSerial : env.webBluetooth;
    // A granted port / device of this robot connects directly; otherwise the chooser opens.
    const granted = robot?.transports[kind]?.available === true;
    return {
      label: names[kind],
      enabled: supported,
      reason: supported ? "" : unavailableReason(kind),
      action: () =>
        void run(() =>
          robot && granted
            ? connect(robot, { transport: kind })
            : kind === "usb"
              ? browser!.searchUsb()
              : browser!.searchBluetooth(),
        ),
    };
  };

  const nameOk = isValidName(newName);
  const canRename = nameOk && newName !== robot?.name;
  const rename = () =>
    run(async () => {
      if (!session) return;
      await setName(session, newName);
      await session.refreshInfo();
    });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      {/* Robot name first (issue #89), then Connection and Wireless mode side by side. */}
      {session && (
        <section className="card flex flex-col gap-2 p-5">
          <div className="flex flex-wrap items-end gap-3">
            {/* A form so pressing Enter in the name field renames (same as the button). */}
            <form
              className="flex min-w-48 flex-1 flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (canRename) void rename();
              }}
            >
              <label className="label flex min-w-48 flex-1 flex-col gap-1.5">
                {t("xrpcode.connection.robotName", "Robot name")}
                <input
                  className="input"
                  value={newName}
                  aria-invalid={!nameOk}
                  aria-describedby={!nameOk ? nameHintId : undefined}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={!canRename}
              >
                <Pencil aria-hidden className="size-4" />
                {t("xrpcode.connection.rename", "Rename")}
              </button>
            </form>
          </div>
          {!nameOk && (
            <p id={nameHintId} className="text-xs text-danger">
              {t(
                "xrpcode.connection.nameRules",
                "1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit.",
              )}
            </p>
          )}
        </section>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        <section className="card flex flex-col gap-4 p-5">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {t("xrpcode.connection.currentTransport", "Connected over")}:{" "}
            {current ?? t("xrpcode.connection.none", "not connected")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {KINDS.map((kind) => {
              const b = button(kind);
              const Icon = KIND_ICONS[kind];
              return (
                // The tooltip sits on a wrapper: browsers show no tooltip for a disabled button,
                // so the button ignores the pointer and the hover lands on the span.
                <span
                  key={kind}
                  title={b.reason || undefined}
                  className="inline-flex"
                >
                  <button
                    className={
                      "btn " +
                      (current === kind ? "btn-primary" : "btn-secondary") +
                      (b.enabled ? "" : " pointer-events-none")
                    }
                    disabled={!b.enabled}
                    aria-description={b.reason || undefined}
                    onClick={b.action}
                  >
                    <Icon aria-hidden className="size-4" />
                    {b.label}
                  </button>
                </span>
              );
            })}
            {mode === "app" && (
              <button
                className="btn btn-ghost"
                onClick={() => void run(() => switchTransport(robotId, null))}
              >
                {t("xrpcode.connection.automatic", "Automatic")}
              </button>
            )}
            {(session || current !== null) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void run(() => disconnect(robotId))}
              >
                {t("xrpcode.connection.disconnect", "Disconnect")}
              </button>
            )}
          </div>
        </section>
        {session && (
          <WirelessModeCard
            robotId={robotId}
            session={session}
            transportKind={current}
            running={robot?.running === true}
            onSetupWifi={() => setWifiOpen(true)}
          />
        )}
      </div>
      {session && <RobotSetupCard session={session} robotId={robotId} />}
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
      {wifiOpen && session && (
        <WifiSetupDialog session={session} onClose={() => setWifiOpen(false)} />
      )}
    </div>
  );
}
