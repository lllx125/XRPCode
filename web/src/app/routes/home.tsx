import { Moon, Settings, Sun } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { AppGate } from "@/components/connection/AppGate";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { HelpMenu } from "@/site/HelpMenu";
import { useTranslation } from "@/site/i18n";
import { SettingsDialog } from "@/site/SettingsDialog";
import { useTheme } from "@/site/theme";

/** Home page `/`: site header and the connection panel (behind the app gate). */
export default function Home() {
  const { t } = useTranslation();
  const { resolved, setTheme } = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div>
      <header className="flex items-center justify-between border-b px-4 py-2">
        <span className="text-lg font-bold">XRPCode</span>
        <div className="flex items-center gap-4">
          <Link to="/docs">{t("xrpcode.home.docs")}</Link>
          <HelpMenu />
          <button aria-label={t("xrpcode.topbar.settings")} onClick={() => setSettingsOpen(true)}>
            <Settings size={20} />
          </button>
          <button aria-label={t("xrpcode.topbar.theme")} onClick={() => setTheme(resolved === "dark" ? "light" : "dark")}>
            {resolved === "dark" ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </header>
      <main className="p-4">
        <AppGate>
          <ConnectionPanel />
        </AppGate>
      </main>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
