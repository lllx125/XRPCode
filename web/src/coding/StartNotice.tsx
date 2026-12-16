// One-time notice after XRP local's `ensureStartLauncher` converted the robot (issue #156).
import { useTranslation } from "@/site/i18n";

export interface StartNoticeProps {
  message: string;
  onDismiss: () => void;
}

/** Info bar above the editor: the message and a "Got it" button that hides it. */
export function StartNotice({ message, onDismiss }: StartNoticeProps) {
  const { t } = useTranslation();
  return (
    <div role="status" className="banner banner-brand flex items-start gap-2">
      <p className="flex-1">{message}</p>
      <button type="button" className="font-medium underline" onClick={onDismiss}>
        {t("xrpcode.coding.startNoticeDismiss", "Got it")}
      </button>
    </div>
  );
}
