// Firmware install wizard (port of XRPWeb `firmware-install-wizard.tsx`; specs/robot-setup.md
// -> "FirmwareWizard").
//
// Steps: (0) optional backup when connected, (1) power off, (2) enter BOOTSEL (done for the
// user with `enterBootsel` when connected), (3) copy `firmware.uf2` to the BOOTSEL drive
// (website: `showDirectoryPicker`; app: `POST /api/setup/firmware`), then reconnect and
// (5) install the library files. Browsers without `showDirectoryPicker` get a download link.
import { CheckCircle2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatSlug, type RobotSession } from "@xrpcode/core";
import { backupToZip } from "@/coding/backup";
import { RobotFileSource } from "@/coding/file-source";
import { appRequest } from "@/connection/app-client";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { enterBootsel, installEntries } from "./updates";
import { resolveFirmwareLoaderPublicPath, firmwareLoaderUrl } from "./firmware-loader";
import { Btn, ErrorBanner, Progress } from "./ui";

export type WizardAssets = {
  powerOff: Record<string, string>;
  bootSel: Record<string, string>;
  selectDir: Record<string, string>;
};

export interface FirmwareWizardProps {
  boardId: string;
  /** Site-relative URL of the UF2 to flash. */
  uf2Url: string;
  /** `[deviceDestination, sourceUrl]` entries to copy after flashing. */
  libraryEntries: [string, string][];
  /** Written to `/lib/XRPLib/version.py` (undefined when no library copy). */
  xrplibVersion?: string;
  /** The connected robot (absent when the user has not connected one). */
  session?: RobotSession | null;
  robotId?: string | null;
  /** Copy only the library files (MicroPython already current). */
  skipUf2?: boolean;
  onCancel: () => void;
  onComplete: () => void;
}

type Phase =
  | { kind: "backup" }
  | { kind: "step"; step: 1 | 2 | 3 }
  | { kind: "uf2" }
  | { kind: "libs" }
  | { kind: "success"; copiedLibs: boolean };

/** Volume name of the BOOTSEL drive (XRPWeb `getXRPDrive`). */
const driveName = (boardId: string) => (boardId === "xrp-2350" ? "RP2350" : "RPI-RP2");

function osFamily(): "win" | "mac" | "linux" {
  const ua = navigator.userAgent.toLowerCase();
  return ua.includes("win") ? "win" : ua.includes("mac") ? "mac" : "linux";
}

export function FirmwareWizard(props: FirmwareWizardProps) {
  const { boardId, uf2Url, libraryEntries, xrplibVersion, session, robotId, skipUf2 = false, onCancel, onComplete } = props;
  const { t } = useTranslation();
  const { mode, reconnect } = useConnection();
  const appMode = mode === "app";
  const nano = boardId === "xrp-nano";
  const ctx = nano ? { context: "nano" } : undefined;

  const [phase, setPhase] = useState<Phase>(() =>
    skipUf2 ? { kind: "libs" } : session ? { kind: "backup" } : { kind: "step", step: 1 },
  );
  const [assets, setAssets] = useState<WizardAssets | null>(null);
  const [dir, setDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);
  const [backupBusy, setBackupBusy] = useState(false);
  const started = useRef(false);

  const hasPicker = typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
  const absoluteUf2 = useMemo(() => new URL(uf2Url, window.location.origin).href, [uf2Url]);

  // Instruction images; missing assets only mean no pictures.
  useEffect(() => {
    let cancelled = false;
    fetch(firmwareLoaderUrl("wizard-assets.json"))
      .then((r) => (r.ok ? (r.json() as Promise<WizardAssets>) : null))
      .then((a) => !cancelled && setAssets(a))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const img = (map: Record<string, string> | undefined, key: string) =>
    map?.[key] ? resolveFirmwareLoaderPublicPath(map[key]) : undefined;

  // Library-only runs start copying at once.
  useEffect(() => {
    if (skipUf2 && !started.current) {
      started.current = true;
      void copyLibraries();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skipUf2]);

  // When connected, the wizard puts the robot into BOOTSEL itself on step 3.
  const bootselSent = useRef(false);
  useEffect(() => {
    if (phase.kind === "step" && phase.step === 3 && session && !bootselSent.current) {
      bootselSent.current = true;
      void enterBootsel(session);
    }
  }, [phase, session]);

  /** Phase 5: wait for the robot to come back, then write the library files. */
  async function copyLibraries(): Promise<void> {
    setError(null);
    setPercent(0);
    setPhase({ kind: "libs" });
    try {
      if (libraryEntries.length === 0) {
        setPhase({ kind: "success", copiedLibs: false });
        return;
      }
      if (!robotId) {
        // Nothing to reconnect to: the user connects later and uses "Update library".
        setPhase({ kind: "success", copiedLibs: false });
        return;
      }
      const fresh = skipUf2 ? session! : await reconnect(robotId);
      await installEntries(fresh, libraryEntries, xrplibVersion, setPercent);
      // The new library only runs after a reset.
      await fresh.exec("import machine; machine.reset()", 2000).catch(() => {});
      await reconnect(robotId).catch(() => {});
      setPhase({ kind: "success", copiedLibs: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Phase 3 -> 4: put `firmware.uf2` on the BOOTSEL drive. */
  async function flash(): Promise<void> {
    setError(null);
    setPercent(8);
    setPhase({ kind: "uf2" });
    try {
      if (appMode) {
        // The app finds the drive and downloads the UF2 itself (only from our website).
        await appRequest("/api/setup/firmware", { method: "POST", json: { uf2Url: absoluteUf2 }, timeoutMs: 120000 });
      } else {
        if (!dir) throw new Error(t("firmwareWizardNoFolder"));
        // Fetch before writing so the drive is never left with a half-written file.
        const res = await fetch(uf2Url);
        if (!res.ok) throw new Error(`${uf2Url}: ${res.status}`);
        const data = await res.arrayBuffer();
        setPercent(55);
        const handle = await dir.getFileHandle("firmware.uf2", { create: true });
        const writable = await handle.createWritable();
        await writable.write(data);
        try {
          await writable.close();
        } catch {
          // The bootloader drops the drive as soon as the file is complete, so close() may fail.
        }
      }
      setPercent(100);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase({ kind: "step", step: 3 });
      return;
    }
    await copyLibraries();
  }

  async function pickFolder(): Promise<void> {
    setError(null);
    setDir(null);
    try {
      const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
      if (!picker) throw new Error(t("firmwareWizardNoFolderPicker"));
      // readwrite up front, while the click gesture is fresh (a later prompt would be refused).
      setDir(await picker({ mode: "readwrite" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function backup(): Promise<void> {
    if (!session) return;
    setBackupBusy(true);
    setError(null);
    try {
      const info = await session.info();
      const blob = await backupToZip(new RobotFileSource(session), formatSlug(info.name, info.shortId), {}, (done, total) =>
        setPercent(Math.round((done / total) * 100)),
      );
      // Hand the ZIP to the browser's download.
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${formatSlug(info.name, info.shortId)}-backup.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      setPhase({ kind: "step", step: 3 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  const os = osFamily();
  const nextStep = () => phase.kind === "step" && setPhase({ kind: "step", step: (phase.step + 1) as 2 | 3 });
  const busy = phase.kind === "uf2" || (phase.kind === "libs" && !error);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">{t("firmwareWizardTitle")}</h2>
        <Btn onClick={onCancel} disabled={busy}>
          {t("firmwareWizardExitWizard")}
        </Btn>
      </div>
      {error && <ErrorBanner>{error}</ErrorBanner>}

      {phase.kind === "backup" && (
        <>
          <h3 className="text-base font-semibold">{t("firmwareBackupPromptTitle")}</h3>
          <p className="text-sm text-muted">{t("firmwareBackupPromptBody1")}</p>
          <p className="text-sm text-muted">{t("firmwareBackupPromptBody2")}</p>
          {backupBusy && <Progress percent={percent} />}
          <div className="flex flex-wrap gap-2">
            <Btn primary disabled={backupBusy} onClick={() => void backup()}>
              {t("firmwareBackupPromptBackupNow")}
            </Btn>
            <Btn disabled={backupBusy} onClick={() => setPhase({ kind: "step", step: 3 })}>
              {t("firmwareBackupPromptContinue")}
            </Btn>
          </div>
        </>
      )}

      {phase.kind === "step" && (
        <>
          <p className="chip chip-brand self-start">{t("firmwareWizardStepCounter", { step: phase.step })}</p>
          {phase.step === 1 && <StepView title={t("firmwareWizardStep1Title", ctx)} body={t("firmwareWizardStep1Body", ctx)} src={img(assets?.powerOff, boardId)} />}
          {phase.step === 2 && <StepView title={t("firmwareWizardStep2Title", ctx)} body={t("firmwareWizardStep2Body", ctx)} src={img(assets?.bootSel, boardId)} />}
          {phase.step === 3 && (
            <>
              <StepView
                title={t("firmwareWizardStep3Title", ctx)}
                body={t("firmwareWizardStep3Body", { drive: driveName(boardId), ...ctx })}
                src={img(assets?.selectDir, `${boardId}-${os}`)}
              />
              {appMode || hasPicker ? (
                <div className="flex flex-wrap items-center gap-3">
                  {!appMode && <Btn onClick={() => void pickFolder()}>{t("firmwareWizardChooseFolder")}</Btn>}
                  <Btn primary disabled={!appMode && !dir} onClick={() => void flash()}>
                    {t("firmwareWizardStartFlash")}
                  </Btn>
                  {dir && <span className="chip chip-success"><span className="dot dot-success" aria-hidden />{t("firmwareWizardFolderReady")}</span>}
                </div>
              ) : (
                // Firefox, Safari, phones: no folder picker; the user copies the file by hand.
                <div className="card flex flex-col gap-3 p-4 text-sm">
                  <p>
                    {t("xrpcode.robotSetup.copyByHand", {
                      defaultValue: "Your browser cannot write to the drive. Download the file and copy it onto the {{drive}} drive yourself.",
                      drive: driveName(boardId),
                    })}
                  </p>
                  <a className="btn btn-secondary self-start" href={uf2Url} download="firmware.uf2">
                    {t("xrpcode.robotSetup.downloadUf2", { defaultValue: "Download firmware.uf2" })}
                  </a>
                  <Btn onClick={() => void copyLibraries()}>{t("firmwareWizardNext")}</Btn>
                </div>
              )}
            </>
          )}
          {phase.step !== 3 && (
            <div className="flex justify-end">
              <Btn primary onClick={nextStep}>
                {t("firmwareWizardNext")}
              </Btn>
            </div>
          )}
        </>
      )}

      {phase.kind === "uf2" && (
        <>
          <h3 className="text-base font-semibold">{t("firmwareWizardUf2Title")}</h3>
          <Progress percent={percent} />
          <p className="text-sm text-muted">{t("firmwareWizardUf2Wait")}</p>
        </>
      )}

      {phase.kind === "libs" && (
        <>
          <h3 className="text-base font-semibold">{t("firmwareWizardLibsTitle")}</h3>
          <p className="text-sm text-muted">{t("firmwareWizardConnectBody")}</p>
          <Progress percent={percent} />
          {error && <Btn onClick={() => void copyLibraries()}>{t("firmwareWizardRetryLibrary")}</Btn>}
        </>
      )}

      {phase.kind === "success" && (
        <>
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <CheckCircle2 aria-hidden className="size-5 text-success" />
            {t("firmwareWizardSuccessTitle")}
          </h3>
          <p className="text-sm">
            {phase.copiedLibs || libraryEntries.length === 0
              ? t("firmwareWizardSuccessBody")
              : t("xrpcode.robotSetup.connectThenUpdate", {
                  defaultValue: "Firmware installed. Connect the robot, then use Update library on the Connection page.",
                })}
          </p>
          {!skipUf2 && <p className="text-sm">{t("firmwareWizardSuccessBluetoothReset")}</p>}
          <div className="flex justify-end">
            <Btn primary onClick={onComplete}>
              {t("okButton")}
            </Btn>
          </div>
        </>
      )}
    </div>
  );
}

function StepView({ title, body, src }: { title: string; body: string; src?: string }) {
  return (
    <div className="card flex flex-col items-center gap-4 p-5">
      <h3 className="text-center text-base font-semibold">{title}</h3>
      {src && <img src={src} alt="" className="max-h-72 w-full rounded-lg bg-surface-2 object-contain p-2" />}
      <p className="text-center text-sm text-muted">{body}</p>
    </div>
  );
}
