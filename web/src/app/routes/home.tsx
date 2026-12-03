import { AppGate } from "@/components/connection/AppGate";
import { AppUpdateBanner } from "@/components/connection/AppUpdateBanner";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { SiteHeader } from "@/site/SiteHeader";

/** Home page `/`: site header (`SiteHeader`) and the connection panel (behind the app gate). */
export default function Home() {
  return (
    <div className="hero-glow min-h-full">
      <SiteHeader />
      <AppUpdateBanner />
      <main className="mx-auto max-w-5xl px-4 pt-10 pb-16 sm:pt-14">
        <AppGate>
          <ConnectionPanel />
        </AppGate>
      </main>
    </div>
  );
}
