/**
 * Wireless mode card of the Connection subpage (issue #89,
 * `specs/connection.md` -> "WirelessModeCard.tsx"): the robot uses either Wi-Fi or
 * Bluetooth, because the radio cannot do both well. Switching changes the saved
 * config and restarts the robot.
 */
import type { RobotSession, TransportKind } from "@xrpcode/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { readConfig, setWifiEnabled, wirelessMode, type RobotConfig } from "@/xrp-local/robot-config";

type Mode = "wifi" | "bluetooth";

/** What the card knows about the robot's wireless setup; `ConnectionTab` greys out transports with it (#120). */
export type WirelessState = { mode: Mode; bluetoothWhenWifi: boolean; wifiSaved: boolean };

const LINK_NAMES: Record<TransportKind, string> = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };

export function WirelessModeCard({
  robotId,
  session,
  transportKind,
  running,
  onSetupWifi,
  onConfig,
}: {
  robotId: string;
  session: RobotSession | null;
  /** The current link, or null when not connected. */
  transportKind: TransportKind | null;
  /** A program is running: robot commands are refused, so the card is read-only. */
  running: boolean;
  /** Opens the Wi-Fi setup dialog (owned by the tab). */
  onSetupWifi: () => void;
  /** Called after every config read with the wireless state, or `null` when it is unknown (#120). */
  onConfig?: (state: WirelessState | null) => void;
}) {
  const { t } = useTranslation();
  const { reconnect } = useConnection();
  /** The config last read from the robot (kept while a program runs). */
  const [cfg, setCfg] = useState<RobotConfig | null>(null);
  /** The mode the user asked for and has to confirm; null when no dialog is open. */
  const [confirming, setConfirming] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The robot is restarting (the card is read-only meanwhile); `toWifi` picks the message. */
  const [restarting, setRestarting] = useState<{ toWifi: boolean } | null>(null);
  /** The link that did not come back after a restart (shows the Reconnect button); null when fine. */
  const [lostLink, setLostLink] = useState<{ kind: TransportKind; timeout: number } | null>(null);

  // `onConfig` is kept in a ref so an inline callback from the parent does not re-trigger the read.
  const onConfigRef = useRef(onConfig);
  onConfigRef.current = onConfig;

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const read = await readConfig(session);
      setCfg(read);
      onConfigRef.current?.({ mode: wirelessMode(read), bluetoothWhenWifi: !!read.bluetooth_when_wifi, wifiSaved: !!read.wifi });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      onConfigRef.current?.(null);
    }
  }, [session]);

  // Read on mount, and again when a program stops (reads are skipped while one runs).
  useEffect(() => {
    if (!running) void load();
    // Unknown while the read is skipped (a program runs) or there is no session.
    else onConfigRef.current?.(null);
  }, [running, load]);
  useEffect(() => {
    if (!session) onConfigRef.current?.(null);
  }, [session]);

  const mode: Mode | null = cfg ? wirelessMode(cfg) : null;
  const ssid = cfg?.wifi?.ssid ?? "";
  const disabled = running || !session || restarting !== null;
  const disabledReason = running || !session ? t("xrpcode.connection.stopFirst", "Stop the program first") : undefined;
  const wifiSaved = !!cfg?.wifi;

  /** One line describing the current state of both radios. */
  const stateLine = (): string => {
    if (!cfg || !mode) return running ? t("xrpcode.connection.modeUnknown", "Unknown while a program runs") : "";
    if (mode === "wifi") {
      return cfg.bluetooth_when_wifi
        ? t("xrpcode.connection.stateWifiBt", "Wi-Fi: {{ssid}}. Bluetooth: on", { ssid })
        : t("xrpcode.connection.stateWifi", "Wi-Fi: {{ssid}}. Bluetooth: off while on Wi-Fi", { ssid });
    }
    const bt = t("xrpcode.connection.stateBt", "Bluetooth: on");
    return ssid ? `${bt}. ${t("xrpcode.connection.stateWifiOff", "Wi-Fi off (saved network: {{ssid}})", { ssid })}` : bt;
  };

  /** Asks to switch to `target`; the actual change happens in `apply` after confirmation. */
  const choose = (target: Mode) => {
    if (disabled || target === mode) return;
    setError(null);
    // No saved network: nothing to confirm, the tab's Wi-Fi setup dialog collects one (#120).
    if (target === "wifi" && !wifiSaved) {
      onSetupWifi();
      return;
    }
    setConfirming(target);
  };

  const apply = async (target: Mode) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      if (target === "wifi" && !cfg?.wifi) {
        // No saved network: the tab's Wi-Fi setup dialog collects one.
        setConfirming(null);
        onSetupWifi();
        return;
      }
      await setWifiEnabled(session, target === "wifi");
      setConfirming(null);
      // The switch drops the current link when it turns that radio off: Wi-Fi link -> Bluetooth
      // mode, or Bluetooth link -> Wi-Fi mode. Then do not reconnect or readConfig() on the
      // dropped session (#118).
      const dropsLink = (target === "bluetooth" && transportKind === "wifi") || (target === "wifi" && transportKind === "bluetooth");
      // Booting into Wi-Fi joins the network for up to ~8 s before the REPL and USB are up (#108).
      const timeout = target === "wifi" ? 45_000 : 20_000;
      setRestarting({ toWifi: target === "wifi" });
      setLostLink(null);
      try {
        await restart(session, async () => {
          // Pin the link kind so a USB link stays on USB instead of coming back over Wi-Fi (#119).
          if (!dropsLink && transportKind) await reconnect(robotId, timeout, { transport: transportKind });
        });
      } catch (e) {
        // The restart or the reconnect failed: never end up silently disconnected (#119).
        if (!dropsLink && transportKind) setLostLink({ kind: transportKind, timeout });
        else setError(e instanceof Error ? e.message : String(e));
        return;
      } finally {
        setRestarting(null);
      }
      if (!dropsLink) await load();
    } catch (e) {
      // The selection stays on the real mode (it comes from the config, not from the click).
      setConfirming(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Retries the reconnect after "did not come back", over the same link kind and with the same timeout, then re-reads the config. */
  const retryReconnect = async () => {
    if (!lostLink) return;
    setBusy(true);
    setRestarting({ toWifi: false });
    try {
      await reconnect(robotId, lostLink.timeout, { transport: lostLink.kind });
      setLostLink(null);
      await load();
    } catch {
      /* the message and the Reconnect button stay */
    } finally {
      setRestarting(null);
      setBusy(false);
    }
  };

  const options: { value: Mode; label: string }[] = [
    { value: "bluetooth", label: "Bluetooth" },
    // Without a saved network the Wi-Fi option is greyed and says so (clicking it opens the setup).
    {
      value: "wifi",
      label: cfg && !wifiSaved ? t("xrpcode.connection.wifiNotSetUpOption", "Wi-Fi (not set up)") : "Wi-Fi",
    },
  ];

  return (
    <section className="card flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-semibold">{t("xrpcode.connection.wirelessMode", "Wireless mode")}</h2>
        {transportKind && (
          <p className="text-xs text-muted">
            {t("xrpcode.connection.connectedOver", "Connected over {{kind}}", { kind: LINK_NAMES[transportKind] })}
          </p>
        )}
      </div>
      <span title={disabledReason} className="inline-flex">
        <div role="radiogroup" aria-label={t("xrpcode.connection.wirelessModeLabel", "Wireless mode")} className="inline-flex gap-1 rounded-lg bg-surface-2 p-1">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={mode === o.value}
              disabled={disabled}
              className={
                "btn btn-sm " +
                // Selected: filled. Unselected: greyed (muted text, transparent) but still clickable (#120).
                (mode === o.value ? "bg-brand text-brand-fg" : "bg-transparent text-muted hover:text-fg") +
                (disabled ? " pointer-events-none" : "")
              }
              onClick={() => choose(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </span>
      <p className="text-sm text-muted">
        {restarting
          ? restarting.toWifi
            ? t("xrpcode.connection.restartingWifi", "Restarting the robot and joining Wi-Fi (up to 30 s)…")
            : t("xrpcode.connection.restartingRobot", "Restarting the robot…")
          : stateLine()}
      </p>
      {lostLink && !restarting && (
        <div role="alert" className="banner banner-danger flex flex-wrap items-center gap-3">
          <span>
            {t("xrpcode.connection.didNotComeBack", "The robot did not come back over {{kind}}. Check it is plugged in and on, then click Reconnect.", {
              kind: LINK_NAMES[lostLink.kind],
            })}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void retryReconnect()}>
            {t("xrpcode.connection.reconnect", "Reconnect")}
          </button>
        </div>
      )}
      {ssid && (
        <button type="button" className="self-start text-xs text-brand underline" disabled={disabled} onClick={onSetupWifi}>
          {t("xrpcode.connection.changeNetwork", "Change network")}
        </button>
      )}
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}

      {confirming === "bluetooth" && (
        <Modal title={t("xrpcode.connection.turnOffWifiTitle", "Turn off Wi-Fi?")} onClose={() => !busy && setConfirming(null)}>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              {t(
                "xrpcode.connection.turnOffWifiText",
                "The robot will turn Wi-Fi off and restart, so Bluetooth starts again. The saved network ({{ssid}}) is kept, so you can turn Wi-Fi back on without the password.",
                { ssid },
              )}
            </p>
            {transportKind === "wifi" && (
              <p role="note" className="banner banner-warning">
                {t(
                  "xrpcode.connection.turnOffWifiDrop",
                  "This connection will drop. Reconnect with Search Bluetooth on the home page.",
                )}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>
                {t("xrpcode.connection.cancel", "Cancel")}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void apply("bluetooth")}>
                {t("xrpcode.connection.turnOffWifi", "Turn off Wi-Fi")}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {confirming === "wifi" && (
        <Modal title={t("xrpcode.connection.turnOnWifiTitle", "Turn on Wi-Fi?")} onClose={() => !busy && setConfirming(null)}>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              {t("xrpcode.connection.turnOnWifiText", "While the robot is on Wi-Fi, its Bluetooth is turned off.")}
            </p>
            {transportKind === "bluetooth" && (
              <p role="note" className="banner banner-warning">
                {t("xrpcode.connection.turnOnWifiDrop", "This Bluetooth connection will drop when the robot restarts.")}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>
                {t("xrpcode.connection.cancel", "Cancel")}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void apply("wifi")}>
                {t("xrpcode.connection.continue", "Continue")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
