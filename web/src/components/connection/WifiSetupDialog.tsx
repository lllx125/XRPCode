/**
 * Wi-Fi setup popup: scan, pick a network, save, restart
 * (see `specs/connection.md` -> "WifiSetupDialog.tsx").
 */
import type { RobotSession } from "@xrpcode/core";
import { Check, Loader2, Lock, Wifi, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import {
  forgetAllNetworks,
  forgetNetwork,
  loadSavedNetworks,
  rememberChoice,
  rememberNetwork,
  setRememberChoice,
  type SavedNetwork,
} from "@/components/connection/saved-networks";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { scanWifi, setupWifi, wifiFailureReason, type WifiNetwork, type WifiSetupStep } from "@/xrp-local/wifi";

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

/** Animated Wi-Fi mark: a dot and three arcs lighting up in turn over a pulsing glow. */
function WifiAnimation() {
  return (
    <div className="relative grid size-24 place-items-center" aria-hidden>
      <div className="xc-glow absolute inset-0 rounded-full bg-brand-soft" />
      <svg viewBox="0 0 48 48" className="relative size-14 text-brand" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={4}>
        {/* Arcs light up from the dot outwards; the delays make the wave. */}
        <path className="xc-wifi-arc" style={{ animationDelay: "0s" }} d="M17 30.5a10 10 0 0 1 14 0" />
        <path className="xc-wifi-arc" style={{ animationDelay: "0.2s" }} d="M11 24.5a18 18 0 0 1 26 0" />
        <path className="xc-wifi-arc" style={{ animationDelay: "0.4s" }} d="M5 18.5a26 26 0 0 1 38 0" />
        <circle cx="24" cy="37" r="2.5" fill="currentColor" stroke="none" />
      </svg>
    </div>
  );
}

/** One row of the step list: done (check), current (spinner) or later (dimmed). */
function StepRow({ state, children }: { state: "done" | "current" | "later"; children: ReactNode }) {
  return (
    <li className={`flex items-center gap-2 text-sm ${state === "later" ? "text-muted opacity-60" : "text-fg"}`}>
      <span className="grid size-5 shrink-0 place-items-center">
        {state === "done" ? (
          <Check className="size-4 text-success" />
        ) : state === "current" ? (
          <Loader2 className="size-4 animate-spin text-brand" />
        ) : (
          <span className="size-1.5 rounded-full bg-current" />
        )}
      </span>
      {children}
    </li>
  );
}

/**
 * Shown instead of the form while Save or Restart runs, so the dialog never
 * looks stuck (specs/connection.md -> WifiSetupDialog "Progress view").
 */
function WifiProgress({
  mode,
  ssid,
  step,
  sawInstall,
}: {
  mode: "save" | "restart";
  ssid: string;
  step: WifiSetupStep | null;
  sawInstall: boolean;
}) {
  const { t } = useTranslation();
  // Elapsed seconds since the view appeared, so the user sees time passing.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [mode]);

  const order: WifiSetupStep[] = ["installing", "joining", "saving"];
  const current = step ? order.indexOf(step) : -1;
  const stateOf = (s: WifiSetupStep) => {
    const i = order.indexOf(s);
    return i < current ? "done" : i === current ? "current" : "later";
  };

  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-4 py-2 text-center">
      <WifiAnimation />
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold text-fg">
          {mode === "save"
            ? t("xrpcode.connection.wifiSettingUp", "Setting up Wi-Fi on the robot...")
            : t("xrpcode.connection.wifiRestarting", "Restarting the robot...")}
        </p>
        {ssid && <p className="text-sm text-muted">{ssid}</p>}
      </div>
      {mode === "save" && (
        <ul className="flex w-full max-w-xs flex-col gap-1.5 text-left">
          {sawInstall && (
            <StepRow state={stateOf("installing")}>{t("xrpcode.connection.stepInstalling", "Installing the XRPCode service")}</StepRow>
          )}
          <StepRow state={stateOf("joining")}>{t("xrpcode.connection.stepJoining", "Joining {{ssid}}", { ssid })}</StepRow>
          <StepRow state={stateOf("saving")}>{t("xrpcode.connection.stepSaving", "Saving settings")}</StepRow>
        </ul>
      )}
      <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface-2">
        <div className="xc-indeterminate h-full w-2/5 rounded-full bg-gradient-to-r from-brand to-brand-2" />
      </div>
      <p className="text-xs text-muted">
        {elapsed} s
        {mode === "save" && step === "joining" && (
          <> · {t("xrpcode.connection.joinHint", "This can take up to 20 seconds.")}</>
        )}
      </p>
    </div>
  );
}

export function WifiSetupDialog({ session, onClose }: { session: RobotSession; onClose: () => void }) {
  const { t } = useTranslation();
  const { reconnect } = useConnection();
  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [robotId, setRobotId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ip, setIp] = useState<string | null>(null);
  // Which long robot call is running (drives the progress view), and its current step.
  const [progress, setProgress] = useState<"save" | "restart" | null>(null);
  const [step, setStep] = useState<WifiSetupStep | null>(null);
  const [sawInstall, setSawInstall] = useState(false);
  // Networks remembered in this browser (#158) and the "Remember" checkbox.
  const [saved, setSaved] = useState<SavedNetwork[]>(() => loadSavedNetworks());
  const [remember, setRemember] = useState(() => rememberChoice());

  // Remember the robot id (for "Not now") and scan once.
  useEffect(() => {
    let cancelled = false;
    session.info().then(
      (info) => {
        if (cancelled) return;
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

  const save = async () => {
    setBusy(true);
    setError(null);
    setStep(null);
    setSawInstall(false);
    setProgress("save");
    try {
      const res = await setupWifi(session, {
        ssid,
        password,
        onStep: (st) => {
          setStep(st);
          if (st === "installing") setSawInstall(true);
        },
      });
      setIp(res.ip);
      // Only a successful setup is remembered (a failed one throws above).
      if (remember) rememberNetwork(ssid, password);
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
      setProgress(null);
    }
  };

  const restartRobot = async () => {
    setBusy(true);
    setError(null);
    setProgress("restart");
    try {
      await restart(session, async () => {
        if (robotId) await reconnect(robotId);
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Modal title={t("xrpcode.connection.wifiTitle", "Set up Wi-Fi")} onClose={onClose}>
      {progress !== null ? (
        <WifiProgress mode={progress} ssid={ssid} step={step} sawInstall={sawInstall} />
      ) : ip !== null ? (
        <div className="flex flex-col gap-3">
          <p className="banner banner-brand">
            {t("xrpcode.connection.wifiSaved", "Saved. The robot's address is {{ip}}. Restart the robot to use Wi-Fi.", { ip })}
          </p>
          {error && (
            <p role="alert" className="banner banner-danger">
              {error}
            </p>
          )}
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
          {saved.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="label">{t("xrpcode.connection.savedNetworks", "Saved on this browser")}</p>
              <ul className="flex max-h-32 flex-col gap-1 overflow-auto rounded-lg border border-line bg-surface-2 p-1 text-sm">
                {saved.map((n) => (
                  <li key={n.ssid} className="flex items-center gap-1">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface"
                      onClick={() => {
                        setSsid(n.ssid);
                        setPassword(n.password);
                      }}
                    >
                      <span className="truncate">{n.ssid}</span>
                      {networks?.some((x) => x.ssid === n.ssid) && (
                        <span className="text-xs text-muted">{t("xrpcode.connection.inRange", "in range")}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Forget ${n.ssid}`}
                      onClick={() => {
                        forgetNetwork(n.ssid);
                        setSaved(loadSavedNetworks());
                      }}
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="self-start text-xs text-muted underline"
                onClick={() => {
                  forgetAllNetworks();
                  setSaved([]);
                }}
              >
                {t("xrpcode.connection.forgetAll", "Forget all")}
              </button>
            </div>
          )}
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
          {/* Wi-Fi turns Bluetooth off (the radio cannot do both well, B3). */}
          <p role="note" className="banner banner-warning">
            {t(
              "xrpcode.connection.wifiBtWarning",
              "While the robot is on Wi-Fi, its Bluetooth is turned off. You can turn Wi-Fi off again from the Connection tab.",
            )}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={remember}
              onChange={(e) => {
                setRemember(e.target.checked);
                setRememberChoice(e.target.checked);
              }}
            />
            <span>
              {t("xrpcode.connection.rememberNetwork", "Remember this network on this browser")}
              <span className="block text-xs text-muted">
                {t(
                  "xrpcode.connection.rememberHint",
                  "Saved only in this browser, so setting up the next robot takes one click. Untick on shared computers.",
                )}
              </span>
            </span>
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
            <button type="submit" className="btn btn-primary" disabled={busy || !ssid}>
              {t("xrpcode.connection.save", "Save")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
