// The robot page's connection modal (specs/site.md -> robot-page `main.tsx`, #140, #143):
// "Connecting to <name>…" while an attempt runs, or the reason it stopped with the actions
// that make sense for it (Try again / Take over / Close).
import { CircleAlert, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/site/Modal";

/** Why the page is not auto-connecting (`null` = still trying). */
export type ConnectProblem =
  | { kind: "error"; message: string }
  /** Another device holds the Wi-Fi lease (`RobotBusyError`, close code 4001). */
  | { kind: "busy" }
  /** Another device took control while we were connected (close reason `taken_over`, 4002). */
  | { kind: "takenOver" };

interface Props {
  /** Robot name for the messages (`null` before the robot is listed). */
  name: string | null;
  problem: ConnectProblem | null;
  onTryAgain: () => void;
  onTakeOver: () => void;
  onClose: () => void;
}

export function ConnectingModal({ name, problem, onTryAgain, onTakeOver, onClose }: Props) {
  const { t } = useTranslation();
  const robotName = name ?? "XRP";

  // Text of the alert shown instead of the spinner.
  let alertText: string | null = null;
  if (problem?.kind === "error") alertText = problem.message;
  else if (problem?.kind === "busy")
    alertText = t("xrpcode.robot.busyMessage", "{{name}} is being controlled by another device.", { name: robotName });
  else if (problem?.kind === "takenOver")
    alertText = t("xrpcode.robot.takenOverMessage", "{{name}} was taken over by another device.", { name: robotName });

  return (
    <Modal
      title={
        problem
          ? t("xrpcode.robot.connectingFailedTitle", "Couldn't connect")
          : t("xrpcode.robot.connectingTitle", "Connecting to robot")
      }
      onClose={onClose}
    >
      {alertText ? (
        <div role="alert" className="flex items-start gap-3 text-sm">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
          <p className="min-w-0 flex-1">{alertText}</p>
        </div>
      ) : (
        <div role="status" className="flex items-center gap-3 text-sm">
          <Loader2 aria-hidden className="size-5 shrink-0 animate-spin text-brand" />
          <p className="font-medium">{t("xrpcode.connection.wifiOpening", "Connecting to {{name}}…", { name: robotName })}</p>
        </div>
      )}
      <div className="mt-6 flex justify-end gap-2">
        {problem?.kind === "error" && (
          <button type="button" className="btn btn-primary" onClick={onTryAgain}>
            {t("xrpcode.connection.tryAgain", "Try again")}
          </button>
        )}
        {(problem?.kind === "busy" || problem?.kind === "takenOver") && (
          <button type="button" className="btn btn-primary" onClick={onTakeOver}>
            {t("xrpcode.robot.takeOver", "Take over")}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {t("xrpcode.connection.close", "Close")}
        </button>
      </div>
    </Modal>
  );
}
