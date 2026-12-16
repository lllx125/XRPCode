/**
 * Content of Site's Connection subpage: current transport, switching, rename,
 * Wi-Fi setup and the Robot setup card (see `specs/connection.md` -> "ConnectionTab.tsx").
 */
import { isValidName, type TransportKind } from "@xrpcode/core";
import { Bluetooth, Pencil, Unplug, Usb, Wifi, type LucideIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router";
import { useConnection, useLease } from "@/connection/react";
import { RobotSetupCard } from "@/robot-setup/RobotSetupCard";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { setName } from "@/xrp-local/robot-config";
import { WifiSetupDialog } from "./WifiSetupDialog";
import { WirelessModeCard, type WirelessState } from "./WirelessModeCard";

/** Display name of each transport. */
const KIND_NAMES: Record<TransportKind, string> = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };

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
  const { readOnly } = useLease(robotId);
  /** Read only (#131): everything but Disconnect is greyed out and disabled. */
  const lockProps = readOnly
    ? {
        "aria-disabled": true as const,
        title: t("xrpcode.lease.readOnlyTitle", "Read only: take over to change settings"),
      }
    : {};
  const lockClass = readOnly ? " opacity-50 pointer-events-none select-none" : "";
  const session = sessionFor(robotId);
  const [newName, setNewName] = useState(() => robot?.name ?? "");
  const nameHintId = useId();
  const [wifiOpen, setWifiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [ip, setIp] = useState<string | null>(null);
  /** The robot's wireless mode as reported by `<WirelessModeCard>`; null while unknown (#120). */
  const [wireless, setWireless] = useState<WirelessState | null>(null);
  /** A failed transport switch, shown in a modal with Try again / Close (#120). */
  const [switchError, setSwitchError] = useState<{ kind: TransportKind; message: string; retry: () => void } | null>(null);

  // The wireless card only exists with a session; without one the wireless state is unknown.
  useEffect(() => {
    if (!session) setWireless(null);
  }, [session]);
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

  /**
   * Runs a transport switch. A failure opens the error modal (Try again repeats `fn`);
   * the user cancelling a chooser does nothing (#120).
   */
  const switchTo = async (kind: TransportKind, fn: () => Promise<unknown>) => {
    setSwitchError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      const cancelled = (e as { code?: string }).code === "cancelled" || (e as { name?: string }).name === "NotFoundError";
      if (cancelled) return;
      setSwitchError({ kind, message: e instanceof Error ? e.message : String(e), retry: () => void switchTo(kind, fn) });
    }
  };

  /** A Wi-Fi address is known from the robot's info or from its summary (app discovery). */
  const wifiKnown = !!ip || !!robot?.transports.wifi?.detail;

  /** Why a method cannot be used right now (the hover tooltip of a greyed-out button). */
  const unavailableReason = (kind: TransportKind): string => {
    // The robot's wireless mode rules come first (#120).
    const wirelessReason = wirelessBlock(kind);
    if (wirelessReason) return wirelessReason;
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
   * Why the robot's wireless mode rules out `kind` right now, or "" (#120). The current link is
   * never blocked: it is plainly working.
   */
  const wirelessBlock = (kind: TransportKind): string => {
    if (!wireless || kind === "usb" || kind === current) return "";
    if (kind === "bluetooth" && wireless.mode === "wifi" && !wireless.bluetoothWhenWifi)
      return t("xrpcode.connection.btOffOnWifi", "Bluetooth is off while the robot is on Wi-Fi");
    if (kind === "wifi" && !wireless.wifiSaved) return t("xrpcode.connection.wifiNotSetUp", "Wi-Fi is not set up");
    if (kind === "wifi" && wireless.mode === "bluetooth")
      return t("xrpcode.connection.wifiOffBtMode", "Wi-Fi is off (wireless mode is Bluetooth)");
    return "";
  };

  /** Hover hint of an enabled transport button: the current one says so, the others offer a switch (#152). */
  const switchHint = (kind: TransportKind): string =>
    current === kind
      ? t("xrpcode.connection.connectedOverKind", "Connected over {{kind}}", { kind: KIND_NAMES[kind] })
      : t("xrpcode.connection.switchTo", "Switch the connection to {{kind}}", { kind: KIND_NAMES[kind] });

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
    /** Hover hint of an enabled button (#152); a disabled button shows `reason` instead. */
    hint: string;
    action: () => void;
  } => {
    const names = KIND_NAMES;
    const blocked = wirelessBlock(kind) !== "";
    if (mode === "app") {
      // USB is always enabled: clicking it tries the cable and reports a failure in a modal (#120).
      const available = kind === "usb" || robot?.transports[kind]?.available === true;
      const enabled = available && !blocked;
      return {
        label: names[kind],
        enabled,
        reason: enabled ? "" : unavailableReason(kind),
        hint: switchHint(kind),
        action: () => void switchTo(kind, () => switchTransport(robotId, kind)),
      };
    }
    if (kind === "wifi") {
      const enabled = !!ip && !blocked;
      return {
        label: names[kind],
        enabled,
        reason: enabled ? "" : unavailableReason(kind),
        hint: t("xrpcode.connection.openRobotPageHint", "Open the robot's page (connects over Wi-Fi in a new tab)"),
        action: () => ip && browser?.openRobotPage(ip),
      };
    }
    const supported = kind === "usb" ? env.webSerial : env.webBluetooth;
    // A granted port / device of this robot connects directly; otherwise the chooser opens.
    const granted = robot?.transports[kind]?.available === true;
    return {
      label: names[kind],
      enabled: supported && !blocked,
      reason: supported && !blocked ? "" : unavailableReason(kind),
      hint: switchHint(kind),
      action: () =>
        void switchTo(kind, () =>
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
        <section className={"card flex flex-col gap-2 p-5" + lockClass} {...lockProps}>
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
                  disabled={readOnly}
                  aria-invalid={!nameOk}
                  aria-describedby={!nameOk ? nameHintId : undefined}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={!canRename || readOnly}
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
      {/* Connected over, with Wireless mode stacked below it (one column at every width, #120). */}
      <section className="card flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-muted">{t("xrpcode.connection.currentTransport", "Connected over")}</h2>
          {(session || current !== null) && (
            <button type="button" className="btn btn-ghost btn-sm text-danger" onClick={() => void run(() => disconnect(robotId))}>
              <Unplug aria-hidden className="size-4" />
              {t("xrpcode.connection.disconnect", "Disconnect")}
            </button>
          )}
        </div>
        <div className={"grid grid-cols-3 gap-2" + lockClass} {...lockProps}>
          {KINDS.map((kind) => {
            const b = button(kind);
            const Icon = KIND_ICONS[kind];
            const isCurrent = current === kind;
            return (
              // The tooltip sits on a wrapper: browsers show no tooltip for a disabled button,
              // so the button ignores the pointer and the hover lands on the span.
              <span key={kind} title={b.reason || b.hint || undefined} className="flex">
                <button
                  className={
                    "btn w-full justify-center " +
                    (isCurrent ? "btn-primary" : "btn-secondary") +
                    (b.enabled ? "" : " pointer-events-none")
                  }
                  disabled={!b.enabled || readOnly}
                  aria-pressed={isCurrent}
                  aria-description={b.reason || undefined}
                  onClick={b.action}
                >
                  <Icon aria-hidden className="size-4" />
                  {b.label}
                </button>
              </span>
            );
          })}
        </div>
        {current === null && !session && (
          <p className="text-sm text-muted">{t("xrpcode.connection.notConnected", "Not connected")}</p>
        )}
        {mode === "app" && (
          <button
            type="button"
            disabled={readOnly}
            className={"self-start text-xs text-brand underline" + lockClass}
            onClick={() => void run(() => switchTransport(robotId, null))}
          >
            {t("xrpcode.connection.automaticBest", "Automatic (best available)")}
          </button>
        )}
      </section>
      {session && (
        <div className={lockClass.trim()} {...lockProps}>
          <WirelessModeCard
            robotId={robotId}
            session={session}
            transportKind={current}
            running={robot?.running === true}
            onSetupWifi={() => setWifiOpen(true)}
            onConfig={setWireless}
          />
        </div>
      )}
      {session && (
        <div className={lockClass.trim()} {...lockProps}>
          <RobotSetupCard session={session} robotId={robotId} />
        </div>
      )}
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
      {switchError && (
        <Modal
          title={t("xrpcode.connection.switchFailedTitle", "Couldn't connect over {{kind}}", { kind: KIND_NAMES[switchError.kind] })}
          onClose={() => setSwitchError(null)}
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm">{switchError.message}</p>
            {switchError.kind === "usb" && (
              <p className="text-sm text-muted">
                {t(
                  "xrpcode.connection.switchFailedUsb",
                  "Plug the robot in with a USB cable and make sure no other program is using it, then try again.",
                )}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-secondary" onClick={() => setSwitchError(null)}>
                {t("xrpcode.connection.close", "Close")}
              </button>
              <button type="button" className="btn btn-primary" onClick={switchError.retry}>
                {t("xrpcode.connection.tryAgain", "Try again")}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {wifiOpen && session && (
        <WifiSetupDialog session={session} onClose={() => setWifiOpen(false)} />
      )}
    </div>
  );
}
