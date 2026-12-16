// Header of the site pages outside a robot: home `/` and Download `/download`
// (specs/site.md -> "web/src/app/routes/home.tsx").
import { BookOpen, Download } from "lucide-react";
import { Link } from "react-router";
import { useConnection } from "@/connection/react";
import { CupLogoLink } from "@/site/CupLogo";
import { useTranslation } from "@/site/i18n";
import { isPhone } from "@/site/routes";
import { ThemeToggle } from "@/site/theme";

export function SiteHeader() {
  const { t } = useTranslation();
  const { mode, env } = useConnection();

  return (
    <header className="app-header">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <Link to="/" className="flex items-center gap-2.5 text-lg">
          {/* Brand mark: the XRPCode icon next to the wordmark. */}
          <img src="/icon.svg" alt="" aria-hidden className="h-7 w-7" />
          <span className="flex items-baseline gap-1.5">
            <span className="logo">XRPCode</span>
            {/* Byline (issue #79): smaller and muted next to the wordmark. */}
            <span className="hidden text-xs font-medium text-muted sm:inline">{t("xrpcode.byline", "by Cornell Cup Robotics")}</span>
          </span>
        </Link>
        <div className="flex items-center gap-1">
          {/* Only show the XRPVibe download link on supported desktops outside app mode (#123). */}
          {mode !== "app" && env?.appSupported !== false && !isPhone() && (
            <Link to="/download" className="nav-link" title={t("xrpcode.download.title", "Download the XRPVibe app")}>
              <Download size={16} aria-hidden />
              <span className="hidden sm:inline">{t("xrpcode.download.link", "XRPVibe")}</span>
            </Link>
          )}
          <Link to="/docs" className="icon-btn" aria-label={t("xrpcode.home.docs", "Docs")} title={t("xrpcode.home.docs", "Docs")}>
            <BookOpen size={18} aria-hidden />
          </Link>
          <ThemeToggle />
          {/* Cornell Cup Robotics logo: hidden on phones (#128, #144). */}
          {!isPhone() && <CupLogoLink />}
        </div>
      </div>
    </header>
  );
}
