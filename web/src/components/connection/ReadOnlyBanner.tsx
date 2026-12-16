// Shown under the top bar while another device holds the robot's controller lease (specs/connection.md -> ReadOnlyBanner, #131).
import { type TransportKind } from "@xrpcode/core";
import { Lock, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useLease } from "@/connection/react";
import { useTranslation } from "@/site/i18n";

/** Display name of each transport. */
const KIND_NAMES: Record<TransportKind, string> = { usb: "USB", wifi: "Wi-Fi", bluetooth: "Bluetooth" };

/** Renders nothing unless the robot is read-only here; otherwise explains why and offers **Take over**. */
export function ReadOnlyBanner({ robotId }: { robotId: string | null }) {
  const { t } = useTranslation();
  const { control, readOnly, takeOver } = useLease(robotId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!readOnly || !control) return null;

  const via = control.holder ? KIND_NAMES[control.holder] : null;
  let text: string;
  if (control.reason === "running") {
    text = t(
      "xrpcode.lease.running",
      "Read only: a program is running on the robot and this device cannot tell who started it.",
    );
  } else if (control.reason === "taken_over") {
    text = via
      ? t("xrpcode.lease.takenOverVia", "Read only: another device took over this robot over {{transport}}.", { transport: via })
      : t("xrpcode.lease.takenOver", "Read only: another device took over this robot.");
  } else {
    text = via
      ? t("xrpcode.lease.busyVia", "Read only: this robot is controlled by another device over {{transport}}.", { transport: via })
      : t("xrpcode.lease.busy", "Read only: this robot is controlled by another device.");
  }

  const click = async () => {
    setPending(true);
    setError(null);
    try {
      await takeOver();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="banner banner-warning flex flex-wrap items-center gap-2" role="status">
      <Lock aria-hidden className="size-4 shrink-0" />
      <span>{text}</span>
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
      <button type="button" className="btn btn-primary btn-sm ml-auto" disabled={pending} onClick={() => void click()}>
        {pending && <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
        {t("xrpcode.connection.takeOver", "Take over")}
      </button>
    </div>
  );
}
