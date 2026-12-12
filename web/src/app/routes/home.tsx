import { AppUpdateBanner } from "@/components/connection/AppUpdateBanner";
import { ConnectionPanel } from "@/components/connection/ConnectionPanel";
import { SiteHeader } from "@/site/SiteHeader";

/** Home page `/`: site header (`SiteHeader`) and the connection panel. The header's XRPVibe link is the only way to the Download page (issue #81). */
export default function Home() {
  return (
    <div className="hero-glow min-h-full">
      <SiteHeader />
      <AppUpdateBanner />
      <main className="mx-auto max-w-5xl px-4 pt-10 pb-16 sm:pt-14">
        <ConnectionPanel />
      </main>
    </div>
  );
}
