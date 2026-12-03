import { BookOpen } from "lucide-react";
import { Link } from "react-router";
import { AppGate } from "@/components/connection/AppGate";
import { AppUpdateBanner } from "@/components/connection/AppUpdateBanner";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { useTranslation } from "@/site/i18n";
import { ThemeToggle } from "@/site/theme";

/** Home page `/`: site header and the connection panel (behind the app gate). */
export default function Home() {
  const { t } = useTranslation();

  return (
    <div className="hero-glow min-h-full">
      <header className="app-header">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <span className="flex items-center gap-2.5 text-lg">
            {/* Brand mark: a small gradient tile next to the wordmark. */}
            <span
              aria-hidden
              className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-brand to-brand-2 text-[11px] font-black text-brand-fg shadow-soft"
            >
              X
            </span>
            <span className="logo">XRPCode</span>
          </span>
          <div className="flex items-center gap-1">
            <Link to="/docs" className="nav-link">
              <BookOpen size={16} aria-hidden />
              {t("xrpcode.home.docs")}
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <AppUpdateBanner />
      <main className="mx-auto max-w-5xl px-4 pt-10 pb-16 sm:pt-14">
        <AppGate>
          <ConnectionPanel />
        </AppGate>
      </main>
    </div>
  );
}
