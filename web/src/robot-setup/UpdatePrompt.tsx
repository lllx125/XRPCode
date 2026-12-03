// Update prompt (port of XRPWeb `updatedlg.tsx`; specs/robot-setup.md -> "UpdatePrompt").
// Mounted once by Site's robot shell. After a robot connects it checks the XRPLib and
// MicroPython versions (once per robot per browser session) and offers "Update now" / "Later".
// `openUpdatePrompt()` opens it on demand (the Control Panel uses it when XRPLib has no XPP).
import { useContext, useEffect, useRef, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { RobotContext } from "@/site/RobotContext";
import { Modal } from "@/site/Modal";
import { FirmwareLoaderDialog } from "./FirmwareLoaderDialog";
import { checkUpdates, installLibrary, type UpdateCheck } from "./updates";
import { Btn, ErrorBanner, Progress } from "./ui";

// --- on-demand opening -------------------------------------------------------
type OpenRequest = { robotId: string; reason?: "xpp" };
const opener = new EventTarget();

/** Opens the update prompt for `robotId` now (even when it was already shown this session). */
export function openUpdatePrompt(robotId: string, reason?: "xpp"): void {
  opener.dispatchEvent(new CustomEvent<OpenRequest>("open", { detail: { robotId, reason } }));
}

// --- "once per robot per browser session" ------------------------------------
const checked = new Set<string>();
const STORAGE_PREFIX = "xrpcode.updatePrompt.";

function alreadyChecked(robotId: string): boolean {
  if (checked.has(robotId)) return true;
  try {
    return sessionStorage.getItem(STORAGE_PREFIX + robotId) !== null;
  } catch {
    return false; // storage blocked: the module-level set still covers this page load
  }
}
function markChecked(robotId: string): void {
  checked.add(robotId);
  try {
    sessionStorage.setItem(STORAGE_PREFIX + robotId, "1");
  } catch {
    /* ignore */
  }
}
/** Test helper: forget which robots were checked. */
export function resetUpdatePrompt(): void {
  checked.clear();
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

export interface UpdatePromptProps {
  /** Defaults to the robot of Site's `RobotContext`. */
  session?: RobotSession | null;
  robotId?: string | null;
}

type View = "closed" | "prompt" | "updating" | "firmware" | "done";

export function UpdatePrompt(props: UpdatePromptProps = {}) {
  const { t } = useTranslation();
  const ctx = useContext(RobotContext);
  const { reconnect } = useConnection();
  const session = props.session ?? ctx?.session ?? null;
  const robotId = props.robotId ?? ctx?.robotId ?? null;
  const connected = session !== null && (ctx ? ctx.state === "connected" : true);

  const [view, setView] = useState<View>("closed");
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [reason, setReason] = useState<"xpp" | undefined>();
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Always read the newest session/robot inside the event listener.
  const live = useRef({ session, robotId });
  live.current = { session, robotId };

  /** Runs the check; opens the prompt when anything is needed (or `force`d). */
  async function run(s: RobotSession, force: boolean, why?: "xpp") {
    try {
      const result = await checkUpdates(s);
      if (result.xrplib.needed || result.micropython.needed || force) {
        setCheck(result);
        setReason(why);
        setError(null);
        setView("prompt");
      }
    } catch {
      /* a failed check just means no prompt */
    }
  }

  // After every successful connect: once per robot per browser session.
  useEffect(() => {
    if (!connected || !session || !robotId || alreadyChecked(robotId)) return;
    markChecked(robotId);
    void run(session, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, session, robotId]);

  // `openUpdatePrompt(robotId, reason)`.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { robotId: id, reason: why } = (e as CustomEvent<OpenRequest>).detail;
      const { session: s, robotId: current } = live.current;
      if (s && id === current) void run(s, true, why);
    };
    opener.addEventListener("open", onOpen);
    return () => opener.removeEventListener("open", onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (view === "closed" || !check || !session) return null;
  const close = () => setView("closed");
  const bluetooth = session.transportKind === "bluetooth";
  const mpNeeded = check.micropython.needed;
  const libNeeded = check.xrplib.needed;
  // MicroPython updates write a UF2 over USB; they cannot run over Bluetooth.
  const needUsb = mpNeeded && bluetooth;

  if (view === "firmware" && check.boardId) {
    return (
      <FirmwareLoaderDialog
        autoInstallBoardId={check.boardId}
        session={session}
        robotId={robotId}
        onClose={close}
      />
    );
  }

  async function updateNow() {
    if (mpNeeded) {
      setView("firmware");
      return;
    }
    setView("updating");
    setPercent(0);
    try {
      await installLibrary(session!, setPercent, robotId ? async () => void (await reconnect(robotId)) : undefined);
      setView("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setView("prompt");
    }
  }

  return (
    <Modal title={t("update")} onClose={close}>
      {view === "prompt" && (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted">{t("update-desc")}</p>
          {reason === "xpp" && (
            <p className="banner banner-warning font-medium">
              {t("xrpcode.robotSetup.xppTooOld", { defaultValue: "This robot's XRPLib is too old for the Control Panel." })}
            </p>
          )}
          {mpNeeded && <p>{t("update-MP")}</p>}
          {libNeeded && <p>{t("update-lib")}</p>}
          {mpNeeded && (
            <p className="rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs">
              {t("current-mp-version")} {check.micropython.installed} / {t("available-mp-version")} {check.micropython.latest}
            </p>
          )}
          {libNeeded && (
            <p className="rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs">
              {t("current-lib-version")} {check.xrplib.installed ?? "None"} / {t("available-lib-version")} {check.xrplib.latest}
            </p>
          )}
          {needUsb && <p className="banner banner-warning">{t("updateAvailableNeedUsb")}</p>}
          {!mpNeeded && libNeeded && bluetooth && (
            <p className="text-xs text-muted">{t("xrpcode.robotSetup.slowBluetooth", { defaultValue: "Updating over Bluetooth is slow; USB is faster." })}</p>
          )}
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            <Btn onClick={close}>{t("xrpcode.robotSetup.later", { defaultValue: "Later" })}</Btn>
            <Btn primary disabled={needUsb || (!mpNeeded && !libNeeded)} onClick={() => void updateNow()}>
              {t("xrpcode.robotSetup.updateNow", { defaultValue: "Update now" })}
            </Btn>
          </div>
        </div>
      )}
      {view === "updating" && (
        <div className="flex flex-col gap-3 text-sm">
          <p>{t("update-lib-instructions", { defaultValue: "Updating the library..." })}</p>
          <Progress percent={percent} />
        </div>
      )}
      {view === "done" && (
        <div className="flex flex-col gap-3 text-sm">
          <p>{t("update-lib-complete")}</p>
          <div className="flex justify-end">
            <Btn primary onClick={close}>
              {t("okButton")}
            </Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}
