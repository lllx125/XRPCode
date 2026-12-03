// Power-switch and low-battery dialogs shown before Run (ported from XRPWeb
// `power-switchdlg.tsx` / `battery-baddlg.tsx`; specs/robot-setup.md -> "PowerDialogs").
//
// Usage: render `<PowerDialogs state="switch_off" | "battery_low" onResult={(runAnyway) => ...} />`
// while a non-"ok" `checkPower` result awaits the user's choice. `onResult(true)` = "Run anyway",
// `onResult(false)` = "Cancel" (or closing the dialog).
import { useTranslation } from "@/site/i18n";
import { Modal } from "@/site/Modal";
import { Btn } from "./ui";
import type { PowerState } from "./power";

export interface PowerDialogsProps {
  state: Exclude<PowerState, "ok">;
  onResult: (runAnyway: boolean) => void;
}

export function PowerDialogs({ state, onResult }: PowerDialogsProps) {
  const { t } = useTranslation();
  const finish = onResult;
  const off = state === "switch_off";
  const title = off ? t("power-switch-title") : t("sad-battery-title");
  return (
    <Modal title={title} onClose={() => finish(false)}>
      <p className="mb-4 text-sm text-muted">{off ? t("power-switch-alerts") : t("sad-battery-desc")}</p>
      <img
        src={off ? "/robot-setup/power-standard.jpg" : "/robot-setup/sad-battery.png"}
        alt={title}
        className="mx-auto mb-5 max-h-64 rounded-xl"
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Btn onClick={() => finish(false)}>{t("cancelButton")}</Btn>
        <Btn primary onClick={() => finish(true)}>
          {t("xrpcode.robotSetup.runAnyway", { defaultValue: "Run anyway" })}
        </Btn>
      </div>
    </Modal>
  );
}
