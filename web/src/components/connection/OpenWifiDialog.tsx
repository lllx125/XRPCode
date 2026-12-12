/**
 * Progress and result of "Open over Wi-Fi": the robot's own page opened in a new
 * tab by `openRobotPageOverWifi` (see `specs/connection.md` -> "OpenWifiDialog.tsx").
 *
 * The panel remounts this dialog (React `key`) for every new attempt, so the
 * result state below always belongs to the current `handle`.
 */
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { WifiOpenResult } from "@/connection/open-wifi";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";

/** How long the success message stays before the dialog closes itself. */
const OK_CLOSE_MS = 1500;

export function OpenWifiDialog({
  name,
  handle,
  trying,
  onRetry,
  onClose,
}: {
  /** The robot's name, shown in every message. */
  name: string;
  /** The attempt returned by `openRobotPageOverWifi`. */
  handle: { result: Promise<WifiOpenResult>; cancel(): void };
  /** The URL being tried right now (reported by the attempt's `onTry`). */
  trying: string | null;
  /** Called from Try again's click handler, so the panel can open a new tab there. */
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [result, setResult] = useState<WifiOpenResult | null>(null);

  // Wait for the attempt to settle. `live` ignores a result that arrives after unmount.
  useEffect(() => {
    let live = true;
    void handle.result.then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, [handle]);

  // On success the message stays briefly, then the dialog closes itself.
  useEffect(() => {
    if (!result?.ok) return;
    const timer = setTimeout(onClose, OK_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [result, onClose]);

  /** Close (button, backdrop or X): stop the attempt first. */
  const close = () => {
    handle.cancel();
    onClose();
  };

  const failed = result !== null && !result.ok;
  const title = failed
    ? t("xrpcode.connection.wifiOpenFailedTitle", "Couldn't reach {{name}}", { name })
    : t("xrpcode.connection.openOverWifi", "Open over Wi-Fi");

  return (
    <Modal title={title} onClose={close}>
      {result === null ? (
        // Pending: spinner, robot name and the address being tried.
        <div role="status" className="flex items-start gap-3">
          <LoaderCircle aria-hidden className="mt-0.5 size-5 shrink-0 animate-spin text-brand" />
          <div className="min-w-0">
            <p className="font-medium">{t("xrpcode.connection.wifiOpening", "Connecting to {{name}}…", { name })}</p>
            {trying && <p className="mt-1 truncate font-mono text-xs text-muted">{trying}</p>}
          </div>
        </div>
      ) : result.ok ? (
        <div role="status" className="flex items-center gap-3">
          <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
          <p>{t("xrpcode.connection.wifiOpened", "Opened {{name}} in a new tab.", { name })}</p>
        </div>
      ) : (
        <div role="alert" className="flex items-start gap-3">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1 text-sm">
            <FailureBody name={name} result={result} />
          </div>
        </div>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={close}>
          {t("xrpcode.connection.close", "Close")}
        </button>
        {failed && (
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            {t("xrpcode.connection.tryAgain", "Try again")}
          </button>
        )}
      </div>
    </Modal>
  );
}

/** The explanation for each failure reason. */
function FailureBody({ name, result }: { name: string; result: Extract<WifiOpenResult, { ok: false }> }) {
  const { t } = useTranslation();
  switch (result.reason) {
    case "popup_blocked":
      return <p>{t("xrpcode.connection.wifiPopupBlocked", "Your browser blocked the new tab. Allow pop-ups for this site, then try again.")}</p>;
    case "closed":
      return <p>{t("xrpcode.connection.wifiTabClosed", "The robot's tab was closed before it loaded.")}</p>;
    case "other_robot":
      return (
        <p>
          {t(
            "xrpcode.connection.wifiOtherRobot",
            "That address now belongs to another robot ({{otherName}}). {{name}}'s address has changed: connect it once by USB or Bluetooth to update it.",
            { name, otherName: result.otherName ?? "?" },
          )}
        </p>
      );
    case "timeout":
      return (
        <>
          <p>
            {t("xrpcode.connection.wifiTried", "Tried: {{urls}}.", { urls: result.tried.join(", ") })}
          </p>
          <p className="mt-3 font-medium">{t("xrpcode.connection.wifiCausesTitle", "Likely causes:")}</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
            <li>{t("xrpcode.connection.wifiCauseOff", "The robot is off or not on Wi-Fi.")}</li>
            <li>{t("xrpcode.connection.wifiCauseNetwork", "This computer and the robot are on different networks.")}</li>
            <li>
              {t(
                "xrpcode.connection.wifiCauseAddress",
                "The robot's address changed: connect it once by USB or Bluetooth to update it.",
              )}
            </li>
            <li>
              {t("xrpcode.connection.wifiCauseLocal", "The network blocks local names (.local), common on campus Wi-Fi.")}
            </li>
            <li>{t("xrpcode.connection.wifiCauseSetup", "Wi-Fi setup was never done on this robot.")}</li>
          </ul>
        </>
      );
  }
}
