/**
 * Shown on `/` before the Connection Panel: offers the XRPCode app (download /
 * launch) or lets the visitor continue in the browser (see `specs/connection.md`
 * -> "AppGate.tsx").
 */
import { Download, Rocket } from "lucide-react";
import { useState, type ReactNode } from "react";
import { launchApp, waitForApp } from "@/connection/app-client";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";

const SKIP_KEY = "xrpcode.appGate";

function readSkip(): boolean {
  try {
    return localStorage.getItem(SKIP_KEY) === "skip";
  } catch {
    return false;
  }
}
function writeSkip(skip: boolean): void {
  try {
    if (skip) localStorage.setItem(SKIP_KEY, "skip");
    else localStorage.removeItem(SKIP_KEY);
  } catch {
    /* storage blocked: the choice lasts until reload */
  }
}

export function AppGate({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const { mode, env, ready, recheckApp } = useConnection();
  const [skipped, setSkipped] = useState(readSkip);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);

  // The gate only matters where the app can run and is not running yet.
  if (mode === "app" || mode === "robotPage" || !env.appSupported) return <>{children}</>;
  if (skipped) {
    return (
      <>
        <div className="mb-3 text-right text-sm">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              writeSkip(false);
              setSkipped(false);
            }}
          >
            {t("xrpcode.connection.useApp", "Use the XRPCode app")}
          </button>
        </div>
        {children}
      </>
    );
  }
  // Do not flash the gate before the first app probe has answered.
  if (!ready) return null;

  const platform = env.os === "macos" ? "macos" : "windows";
  const platformName = platform === "macos" ? "macOS" : "Windows";

  const launch = async () => {
    launchApp();
    setWaiting(true);
    setFailed(false);
    const info = await waitForApp();
    setWaiting(false);
    if (info) await recheckApp?.();
    else setFailed(true);
  };

  return (
    <div className="card mx-auto flex max-w-xl flex-col gap-4 p-6 sm:p-8">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand to-brand-2 text-brand-fg shadow-sm">
        <Rocket className="size-6" />
      </span>
      <h2 className="text-2xl font-semibold tracking-tight">{t("xrpcode.connection.gateTitle", "Get the most out of XRPCode")}</h2>
      <p className="text-sm text-muted">
        {t(
          "xrpcode.connection.gateText",
          "The XRPCode app connects to your robot over USB, Bluetooth and Wi-Fi and unlocks the agent.",
        )}
      </p>
      <a className="btn btn-primary" href={`/download/${platform}`}>
        <Download aria-hidden className="size-4" />
        {t("xrpcode.connection.download", "Download for {{platform}}", { platform: platformName })}
      </a>
      <a className="text-center text-sm text-muted underline hover:text-fg" href="https://github.com/lllx125/XRPCode/releases">
        {t("xrpcode.connection.allReleases", "All releases")}
      </a>
      <button className="btn btn-secondary" disabled={waiting} onClick={() => void launch()}>
        {waiting ? t("xrpcode.connection.launching", "Starting the app...") : t("xrpcode.connection.launch", "Launch XRPCode")}
      </button>
      {failed && (
        <p role="alert" className="banner banner-danger">
          {t("xrpcode.connection.launchFailed", "App didn't start.")}{" "}
          <a className="underline" href={`/download/${platform}`}>
            {t("xrpcode.connection.downloadShort", "Download it")}
          </a>
        </p>
      )}
      <p className="text-xs text-muted">
        {t(
          "xrpcode.connection.localNetworkNote",
          "Chrome asks once for permission to talk to apps on your computer (local network access). Allow it so the website can find the app.",
        )}
      </p>
      <button
        className="btn btn-ghost btn-sm self-center"
        onClick={() => {
          writeSkip(true);
          setSkipped(true);
        }}
      >
        {t("xrpcode.connection.continueWithout", "Continue without the app")}
      </button>
    </div>
  );
}
