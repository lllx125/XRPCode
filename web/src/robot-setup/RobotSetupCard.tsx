// Versions and setup actions of one robot, shown in Connection's `ConnectionTab`
// (specs/robot-setup.md -> "RobotSetupCard").
import { useEffect, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import { Cpu } from "lucide-react";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { FirmwareLoaderDialog } from "./FirmwareLoaderDialog";
import { checkUpdates, installLibrary, restart, type UpdateCheck } from "./updates";
import { Btn, ErrorBanner, Progress } from "./ui";

export function RobotSetupCard({ session, robotId }: { session: RobotSession; robotId: string }) {
  const { t } = useTranslation();
  const { reconnect } = useConnection();
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [busy, setBusy] = useState<"library" | "restart" | null>(null);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // "robot": the robot's own board (Update firmware); "any": the full board picker.
  const [loader, setLoader] = useState<"robot" | "any" | null>(null);

  const refresh = () => checkUpdates(session).then(setCheck, () => setCheck(null));
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const reconnectRobot = async () => void (await reconnect(robotId));
  const run = async (kind: "library" | "restart") => {
    setBusy(kind);
    setError(null);
    setPercent(0);
    try {
      if (kind === "library") await installLibrary(session, setPercent, reconnectRobot);
      else await restart(session, reconnectRobot);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const bluetooth = session.transportKind === "bluetooth";
  return (
    <section className="card flex flex-col gap-4 p-5">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
          <Cpu className="size-4" />
        </span>
        {t("xrpcode.robotSetup.title", { defaultValue: "Robot software" })}
      </h3>
      {check && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-surface-2 p-3 text-sm [&>dt]:font-medium [&>dd]:text-muted">
          <dt>XRPLib</dt>
          <dd>
            {check.xrplib.installed ?? "None"} ({t("xrpcode.robotSetup.latest", { defaultValue: "latest" })} {check.xrplib.latest || "?"})
          </dd>
          <dt>MicroPython</dt>
          <dd>
            {check.micropython.installed || "?"} ({t("xrpcode.robotSetup.latest", { defaultValue: "latest" })} {check.micropython.latest || "?"})
          </dd>
        </dl>
      )}
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {busy === "library" && <Progress percent={percent} />}
      {bluetooth && (
        <p className="text-xs text-muted">
          {t("xrpcode.robotSetup.slowBluetooth", { defaultValue: "Updating over Bluetooth is slow; USB is faster." })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Btn disabled={busy !== null || !check?.xrplib.needed} onClick={() => void run("library")}>
          {t("xrpcode.robotSetup.updateLibrary", { defaultValue: "Update library" })}
        </Btn>
        <Btn disabled={busy !== null || !check?.micropython.needed || bluetooth} onClick={() => setLoader("robot")}>
          {t("xrpcode.robotSetup.updateFirmware", { defaultValue: "Update firmware" })}
        </Btn>
        <Btn disabled={busy !== null} onClick={() => void run("restart")}>
          {t("xrpcode.robotSetup.restart", { defaultValue: "Restart robot" })}
        </Btn>
        <Btn disabled={busy !== null} onClick={() => setLoader("any")}>
          {t("firmwareLoader")}
        </Btn>
      </div>
      {loader && (
        <FirmwareLoaderDialog
          autoInstallBoardId={loader === "robot" ? (check?.boardId ?? undefined) : undefined}
          session={session}
          robotId={robotId}
          onClose={() => {
            setLoader(null);
            void refresh();
          }}
        />
      )}
    </section>
  );
}
