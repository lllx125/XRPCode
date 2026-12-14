// Download page `/download` for the xrpVibe desktop app (specs/site.md ->
// "web/src/app/routes/download.tsx - Download page").
import { Download } from "lucide-react";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { isPhone } from "@/site/routes";
import { SiteHeader } from "@/site/SiteHeader";

const RELEASES_PAGE = "https://github.com/lllx125/XRPCode/releases";

export default function DownloadPage() {
  const { t } = useTranslation();
  const { mode, env, app } = useConnection();
  // The visitor's own platform gets the primary button (Windows when neither).
  const mac = env?.os === "macos";
  const phone = !!env?.mobile || isPhone();

  const platforms = [
    { href: "/download/windows", name: "Windows", primary: !mac },
    { href: "/download/macos", name: "macOS", primary: mac },
  ];

  return (
    <div className="hero-glow min-h-full">
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 pt-10 pb-16 sm:pt-14">
        <div className="card flex flex-col gap-4 p-6 sm:p-8">
          <img src="/icon.svg" alt="" aria-hidden className="h-16 w-16" />
          <h1 className="text-3xl font-semibold tracking-tight">XRPVibe</h1>
          <p className="text-sm text-muted">
            {t(
              "xrpcode.download.text",
              "The XRPVibe desktop app connects XRPCode to your robots over USB, Bluetooth and Wi-Fi, runs your coding agent and keeps your project folder in sync.",
            )}
          </p>
          {mode === "app" && app?.version && (
            <p className="text-sm font-medium text-fg" data-testid="app-running">
              {t("xrpcode.download.running", "XRPVibe v{{version}} is running.", { version: app.version })}
            </p>
          )}
          {phone && (
            <p className="banner banner-brand text-sm" data-testid="phone-note">
              {t(
                "xrpcode.download.phone",
                "XRPVibe runs on Windows and macOS laptops. On this phone you can still drive and run programs on your robot from the website.",
              )}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            {platforms.map((p) => (
              <a key={p.href} className={"btn flex-1 " + (p.primary ? "btn-primary" : "btn-secondary")} href={p.href}>
                <Download aria-hidden className="size-4" />
                {t("xrpcode.connection.download", "Download for {{platform}}", { platform: p.name })}
              </a>
            ))}
          </div>
          <a className="text-center text-sm text-muted underline hover:text-fg" href={RELEASES_PAGE}>
            {t("xrpcode.connection.allReleases", "All releases")}
          </a>
        </div>
      </main>
    </div>
  );
}
