/**
 * Wi-Fi setup popup: scan, pick a network, name the robot, save, restart
 * (see `specs/connection.md` -> "WifiSetupDialog.tsx").
 */
import { isValidName, type RobotSession } from "@xrpcode/core";
import { Lock, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { scanWifi, setupWifi, wifiFailureReason, type WifiNetwork } from "@/xrp-local/wifi";

const DISMISS_KEY = "xrpcode.wifiSetupDismissed";

/** Robot ids for which the visitor chose "Not now" (stored as a JSON list). */
function readDismissed(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function isWifiSetupDismissed(robotId: string): boolean {
  return readDismissed().includes(robotId);
}
export function dismissWifiSetup(robotId: string): void {
  try {
    localStorage.setItem(DISMISS_KEY, JSON.stringify([...new Set([...readDismissed(), robotId])]));
  } catch {
    /* storage blocked: the dialog may show again */
  }
}

export function WifiSetupDialog({ session, onClose }: { session: RobotSession; onClose: () => void }) {
  const { t } = useTranslation();
  const { reconnect } = useConnection();
  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [robotId, setRobotId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ip, setIp] = useState<string | null>(null);

  // Prefill the name and scan once.
  useEffect(() => {
    let cancelled = false;
    session.info().then(
      (info) => {
        if (cancelled) return;
        setName(info.name);
        setRobotId(info.id);
      },
      () => undefined,
    );
    scanWifi(session).then(
      (list) => !cancelled && setNetworks(list),
      () => !cancelled && setNetworks([]),
    );
    return () => {
      cancelled = true;
    };
  }, [session]);

  const nameOk = isValidName(name);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await setupWifi(session, { ssid, password, name });
      setIp(res.ip);
    } catch (e) {
      const err = e as { code?: string; status?: number };
      if (err.code === "wifi_failed") {
        // Explain the robot's link status (specs/connection.md -> WifiSetupDialog).
        const status = typeof err.status === "number" ? err.status : -1;
        const reason = wifiFailureReason(status);
        const text =
          reason === "wrong_password"
            ? t("xrpcode.connection.wifiWrongPassword", "Wrong password.")
            : reason === "not_found"
              ? t(
                  "xrpcode.connection.wifiNotFound",
                  "Network not found. The robot only sees 2.4 GHz networks; check the name and move closer.",
                )
              : reason === "no_ip"
                ? t(
                    "xrpcode.connection.wifiNoIp",
                    "The robot reached the network but got no address. Networks with a login page or device registration (such as RedRover for unregistered devices) may block it; try again.",
                  )
                : t(
                    "xrpcode.connection.wifiFailed",
                    "The robot could not join the network. Enterprise networks such as eduroam are not supported.",
                  );
        setError(`${text} (status ${status})`);
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const restartRobot = async () => {
    setBusy(true);
    try {
      await restart(session, async () => {
        if (robotId) await reconnect(robotId);
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.connection.wifiTitle", "Set up Wi-Fi")} onClose={onClose}>
      {ip !== null ? (
        <div className="flex flex-col gap-3">
          <p className="banner banner-brand">
            {t("xrpcode.connection.wifiSaved", "Saved. The robot's address is {{ip}}. Restart the robot to use Wi-Fi.", { ip })}
          </p>
          <button className="btn btn-primary" disabled={busy} onClick={() => void restartRobot()}>
            {t("xrpcode.connection.restart", "Restart robot")}
          </button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="text-sm text-muted">
            {t(
              "xrpcode.connection.wifiNote",
              "2.4 GHz networks with a password or open networks only. eduroam and networks with a login page are not supported.",
            )}
          </p>
          <ul className="flex max-h-40 flex-col gap-1 overflow-auto rounded-lg border border-line bg-surface-2 p-1 text-sm">
            {networks === null && <li className="px-2 py-1.5 text-muted">{t("xrpcode.connection.scanning", "Scanning...")}</li>}
            {networks?.map((n) => (
              <li key={n.ssid}>
                <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface" onClick={() => {
                    setSsid(n.ssid);
                    // An open network takes no password; drop anything typed or autofilled.
                    if (n.open) setPassword("");
                  }}
                >
                  {n.open ? <Wifi aria-hidden className="size-4 shrink-0 text-muted" /> : <Lock aria-hidden className="size-4 shrink-0 text-muted" />}
                  {n.ssid} ({n.rssi} dBm{n.open ? ", open" : ""})
                </button>
              </li>
            ))}
          </ul>
          <label className="label flex flex-col gap-1.5">
            {t("xrpcode.connection.ssid", "Network name (SSID)")}
            <input className="input" value={ssid} onChange={(e) => setSsid(e.target.value)} />
          </label>
          <label className="label flex flex-col gap-1.5">
            {t("xrpcode.connection.password", "Password (empty for open networks)")}
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="label flex flex-col gap-1.5">
            {t("xrpcode.connection.robotName", "Robot name")}
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            {!nameOk && (
              <span className="text-xs text-danger">
                {t("xrpcode.connection.nameRules", "1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit.")}
              </span>
            )}
          </label>
          {error && (
            <p role="alert" className="banner banner-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                if (robotId) dismissWifiSetup(robotId);
                onClose();
              }}
            >
              {t("xrpcode.connection.notNow", "Not now")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !nameOk || !ssid}>
              {t("xrpcode.connection.save", "Save")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
