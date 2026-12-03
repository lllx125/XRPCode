// Prompts the user to update the local xrpVibe app (specs/connection.md -> AppUpdateBanner, issue #49).
import { useState } from "react";
import { X } from "lucide-react";
import { MIN_APP_VERSION, isOlderVersion } from "@/connection/app-client";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";

/** localStorage key holding the update version the user closed the banner for. */
export const DISMISS_KEY = "xrpcode.appUpdateDismissed";
const RELEASES_URL = "https://github.com/lllx125/XRPCode/releases";

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null; // storage blocked: the banner just shows again
  }
}

/**
 * App mode only:
 * - the app is older than the website supports (`MIN_APP_VERSION`): a warning that stays;
 * - a newer release exists (the app's own GitHub check): an info banner the user can close,
 *   which comes back only for a newer release.
 */
export function AppUpdateBanner() {
  const { t } = useTranslation();
  const { mode, app } = useConnection();
  const [dismissed, setDismissed] = useState(readDismissed);
  if (mode !== "app" || !app) return null;

  const download = (url: string) => (
    <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-brand underline-offset-4 hover:underline">
      {t("xrpcode.appUpdate.download", "Download")}
    </a>
  );

  if (isOlderVersion(app.version, MIN_APP_VERSION)) {
    return (
      <div className="banner banner-warning" role="alert">
        {t(
          "xrpcode.appUpdate.required",
          "This website needs xrpVibe app v{{min}} or newer (you have v{{version}}). Update the app to keep using it.",
          { min: MIN_APP_VERSION, version: app.version },
        )}{" "}
        {download(app.update?.url ?? RELEASES_URL)}
      </div>
    );
  }

  const update = app.update;
  if (!update || dismissed === update.version) return null;
  const close = () => {
    try {
      localStorage.setItem(DISMISS_KEY, update.version);
    } catch {
      /* storage blocked: hide for this page view only */
    }
    setDismissed(update.version);
  };
  return (
    <div className="banner banner-brand flex items-center gap-2" role="status">
      <span className="flex-1">
        {t("xrpcode.appUpdate.available", "xrpVibe app v{{update}} is available (you have v{{version}}).", {
          update: update.version,
          version: app.version,
        })}{" "}
        {download(update.url)}
      </span>
      <button type="button" className="icon-btn h-7 w-7" aria-label={t("xrpcode.appUpdate.close", "Dismiss")} onClick={close}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
