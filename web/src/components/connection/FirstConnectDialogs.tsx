/**
 * First-connection prompts shown by `<ConnectionPanel>` right after a robot connects
 * (issue #89, `specs/connection.md` -> "FirstConnectDialogs.tsx"):
 * - `<RenameDialog>` asks for a name while the robot still has its default one.
 * - `<WifiRecommendDialog>` recommends Wi-Fi when the robot has none set up.
 */
import { isValidName, type RobotSession } from "@xrpcode/core";
import { useEffect, useId, useState } from "react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { setName } from "@/xrp-local/robot-config";

/**
 * Asks the visitor to name the robot. `onDone` is called when the dialog closes in any
 * way; `renamed` is true only after a successful Save.
 */
export function RenameDialog({ session, onDone }: { session: RobotSession; onDone: (renamed: boolean) => void }) {
  const { t } = useTranslation();
  const hintId = useId();
  const [name, setNameText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prefill with the robot's current (default) name.
  useEffect(() => {
    let cancelled = false;
    session.info().then(
      (info) => !cancelled && setNameText(info.name),
      () => undefined,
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
      await setName(session, name);
      await session.refreshInfo();
      onDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={t("xrpcode.connection.renameTitle", "Name your robot")} onClose={() => onDone(false)}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (nameOk && !busy) void save();
        }}
      >
        <p className="text-sm text-muted">
          {t(
            "xrpcode.connection.renameText",
            "Give this robot a name so you can find it later. You can change it on the Connection page.",
          )}
        </p>
        <label className="label flex flex-col gap-1.5">
          {t("xrpcode.connection.robotName", "Robot name")}
          <input
            className="input"
            value={name}
            autoFocus
            aria-invalid={!nameOk}
            aria-describedby={!nameOk ? hintId : undefined}
            onChange={(e) => setNameText(e.target.value)}
          />
        </label>
        {!nameOk && (
          <p id={hintId} className="text-xs text-danger">
            {t("xrpcode.connection.nameRules", "1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit.")}
          </p>
        )}
        {error && (
          <p role="alert" className="banner banner-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={() => onDone(false)}>
            {t("xrpcode.connection.skip", "Skip")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !nameOk}>
            {t("xrpcode.connection.save", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Recommends Wi-Fi: "Connect with Wi-Fi" opens the setup on the Connection page, "Not now" skips it. */
export function WifiRecommendDialog({
  name,
  onConnectWifi,
  onNotNow,
}: {
  name: string;
  onConnectWifi: () => void;
  onNotNow: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal title={t("xrpcode.connection.wifiRecommendTitle", "Connection with Wi-Fi is recommended")} onClose={onNotNow}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          {t(
            "xrpcode.connection.wifiRecommendText",
            "Over Wi-Fi, {{name}} can be reached without a cable, and from phones on the same network. While the robot is on Wi-Fi, its Bluetooth is turned off.",
            { name },
          )}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onNotNow}>
            {t("xrpcode.connection.notNow", "Not now")}
          </button>
          <button type="button" className="btn btn-primary" autoFocus onClick={onConnectWifi}>
            {t("xrpcode.connection.connectWifi", "Connect with Wi-Fi")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
