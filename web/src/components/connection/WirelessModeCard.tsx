/**
 * Wireless mode card of the Connection subpage (issue #89,
 * `specs/connection.md` -> "WirelessModeCard.tsx"): the robot uses either Wi-Fi or
 * Bluetooth, because the radio cannot do both well. Switching changes the saved
 * config and restarts the robot.
 */
import type { RobotSession, TransportKind } from "@xrpcode/core";
import { useCallback, useEffect, useState } from "react";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { readConfig, setWifiEnabled, wirelessMode, type RobotConfig } from "@/xrp-local/robot-config";

type Mode = "wifi" | "bluetooth";

const LINK_NAMES: Record<TransportKind, string> = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };

export function WirelessModeCard({
  robotId,
  session,
  transportKind,
  running,
  onSetupWifi,
}: {
  robotId: string;
  session: RobotSession | null;
  /** The current link, or null when not connected. */
  transportKind: TransportKind | null;
  /** A program is running: robot commands are refused, so the card is read-only. */
  running: boolean;
  /** Opens the Wi-Fi setup dialog (owned by the tab). */
  onSetupWifi: () => void;
}) {
  const { t } = useTranslation();
  const { reconnect } = useConnection();
  /** The config last read from the robot (kept while a program runs). */
  const [cfg, setCfg] = useState<RobotConfig | null>(null);
  /** The mode the user asked for and has to confirm; null when no dialog is open. */
  const [confirming, setConfirming] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setCfg(await readConfig(session));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [session]);

  // Read on mount, and again when a program stops (reads are skipped while one runs).
  useEffect(() => {
    if (!running) void load();
  }, [running, load]);

  const mode: Mode | null = cfg ? wirelessMode(cfg) : null;
  const ssid = cfg?.wifi?.ssid ?? "";
  const disabled = running || !session;
  const disabledReason = disabled ? t("xrpcode.connection.stopFirst", "Stop the program first") : undefined;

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
      // Over a Wi-Fi link the robot will not come back on this link, so do not try to reconnect
      // or readConfig() on the dropped session (#118).
      const dropsLink = target === "bluetooth" && transportKind === "wifi";
      await restart(session, async () => {
        if (!dropsLink) await reconnect(robotId);
      });
      if (!dropsLink) await load();
    } catch (e) {
      // The selection stays on the real mode (it comes from the config, not from the click).
      setConfirming(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const options: { value: Mode; label: string }[] = [
    { value: "bluetooth", label: "Bluetooth" },
    { value: "wifi", label: "Wi-Fi" },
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
              className={"btn btn-sm " + (mode === o.value ? "btn-primary" : "btn-ghost") + (disabled ? " pointer-events-none" : "")}
              onClick={() => choose(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </span>
      <p className="text-sm text-muted">{stateLine()}</p>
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
