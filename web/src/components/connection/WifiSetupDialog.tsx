/**
 * Wi-Fi setup popup: scan, pick a network, name the robot, save, restart
 * (see `specs/connection.md` -> "WifiSetupDialog.tsx").
 */
import { isValidName, type RobotSession } from "@xrpcode/core";
import { useEffect, useState } from "react";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { scanWifi, setupWifi, type WifiNetwork } from "@/xrp-local/wifi";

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
      const code = (e as { code?: string }).code;
      setError(
        code === "wifi_failed"
          ? t(
              "xrpcode.connection.wifiFailed",
              "The robot could not join the network: wrong password, network not found or 5 GHz only, or an enterprise network such as eduroam.",
            )
          : e instanceof Error
            ? e.message
            : String(e),
      );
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
          <p>
            {t("xrpcode.connection.wifiSaved", "Saved. The robot's address is {{ip}}. Restart the robot to use Wi-Fi.", { ip })}
          </p>
          <button className="rounded bg-blue-600 px-3 py-2 text-white" disabled={busy} onClick={() => void restartRobot()}>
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
          <p className="text-sm opacity-80">
            {t(
              "xrpcode.connection.wifiNote",
              "2.4 GHz networks with a password or open networks only. eduroam and networks with a login page are not supported.",
            )}
          </p>
          <ul className="max-h-32 overflow-auto text-sm">
            {networks === null && <li>{t("xrpcode.connection.scanning", "Scanning...")}</li>}
            {networks?.map((n) => (
              <li key={n.ssid}>
                <button type="button" className="w-full text-left underline" onClick={() => setSsid(n.ssid)}>
                  {n.ssid} ({n.rssi} dBm{n.open ? ", open" : ""})
                </button>
              </li>
            ))}
          </ul>
          <label className="flex flex-col text-sm">
            {t("xrpcode.connection.ssid", "Network name (SSID)")}
            <input className="rounded border px-2 py-1" value={ssid} onChange={(e) => setSsid(e.target.value)} />
          </label>
          <label className="flex flex-col text-sm">
            {t("xrpcode.connection.password", "Password (empty for open networks)")}
            <input
              className="rounded border px-2 py-1"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="flex flex-col text-sm">
            {t("xrpcode.connection.robotName", "Robot name")}
            <input className="rounded border px-2 py-1" value={name} onChange={(e) => setName(e.target.value)} />
            {!nameOk && (
              <span className="text-xs text-red-600">
                {t("xrpcode.connection.nameRules", "1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit.")}
              </span>
            )}
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="rounded border px-3 py-1"
              onClick={() => {
                if (robotId) dismissWifiSetup(robotId);
                onClose();
              }}
            >
              {t("xrpcode.connection.notNow", "Not now")}
            </button>
            <button type="submit" className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50" disabled={busy || !nameOk || !ssid}>
              {t("xrpcode.connection.save", "Save")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
