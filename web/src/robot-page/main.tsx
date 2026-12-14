// Entry of the robot-page bundle: the reduced shell phones load from the robot over
// Wi-Fi (specs/site.md -> "Robot-page bundle"). Control and Connection are always included;
// laptops and tablets also get the Code tab (issue #87), loaded lazily.
import { formatSlug } from "@xrpcode/core";
import { Loader2 } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider, useTranslation } from "react-i18next";
import { createHashRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { setAssetOrigin } from "@/coding/xrpweb-url";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { detectEnvironment } from "@/connection/environment";
import { ROBOT_PAGE_LOADED } from "@/connection/open-wifi";
import { useConnection, useRobot, ConnectionProvider } from "@/connection/react";
import { ControlBridge } from "@/control/ControlBridge";
import { ControlPanel } from "@/control/ControlPanel";
import { UpdatePrompt } from "@/robot-setup/UpdatePrompt";
import i18n from "@/site/i18n";
import { RobotContext, useCurrentRobot } from "@/site/RobotContext";
import { isPhone } from "@/site/routes";
import type { CurrentRobot } from "@/site/RobotContext";
import { ThemeProvider } from "@/site/theme";
import { TopBar } from "@/site/TopBar";
import "../app.css";

const MAIN_SITE_HOME = "https://xrpcode.cornellcuprobotics.com/";

/**
 * Laptops and tablets get the Code tab; phones only drive (decision 2026-11-20, issue #23).
 * Computed once at startup by `RobotPageApp` and shared through this context.
 */
const HasCodeTabContext = createContext(false);

/** The Coding Panel (Monaco, Pyright, Blockly) is a separate chunk: phones and Control never load it. */
const CodingPanel = lazy(() => import("@/coding/CodingPanel"));

/** Layout: connects to the (single) robot automatically, then top bar + subpage. */
function RobotPageLayout() {
  const hasCodeTab = useContext(HasCodeTabContext);
  const { robots, connect } = useConnection();
  const first = robots[0] ?? null;
  const slug = first?.name && first.shortId ? formatSlug(first.name, first.shortId) : "";
  const { robot, session, state } = useRobot(slug);

  // The robot serves this page, so there is exactly one robot: connect once it is listed.
  useEffect(() => {
    if (first && !session && first.connection === null) void connect(first).catch(() => {});
  }, [first, session, connect]);

  // Tell the site tab that opened this page ("Open over Wi-Fi", Connection's open-wifi.ts)
  // that the robot answered. Once only; "*" is fine since the message carries only the
  // robot's public id and name.
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current || !first?.id || !window.opener) return;
    reported.current = true;
    try {
      (window.opener as Window).postMessage({ type: ROBOT_PAGE_LOADED, id: first.id, name: first.name }, "*");
    } catch {
      /* the opener is gone */
    }
  }, [first]);

  const current: CurrentRobot = useMemo(
    () => ({ slug, summary: robot ?? first, session, state, robotId: (robot ?? first)?.id ?? null }),
    [slug, robot, first, session, state],
  );

  return (
    <RobotContext.Provider value={current}>
      <ControlBridge robot={current}>
        {/* Same full-height column as the site's robot shell (specs/site.md). */}
        <div className="flex h-dvh flex-col">
          <TopBar robot={current} subpageIds={hasCodeTab ? ["code", "control", "connection"] : ["control", "connection"]} basePath="" showDownload={false} homeHref={MAIN_SITE_HOME} />
          <UpdatePrompt />
          <div className="min-h-0 flex-1 overflow-auto pb-16 sm:pb-0">
            <Outlet />
          </div>
        </div>
      </ControlBridge>
    </RobotContext.Provider>
  );
}

function ControlRoute() {
  const hasCodeTab = useContext(HasCodeTabContext);
  return <RobotPageRobot render={(robot) => <ControlPanel robot={robot} canEditFiles={hasCodeTab} />} />;
}

function CodeRoute() {
  const { t } = useTranslation();
  const fallback = (
    <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted" role="status">
      <Loader2 aria-hidden className="animate-spin" size={20} />
      {t("xrpcode.coding.loadingEditor", "Loading the editor…")}
    </div>
  );
  return (
    <Suspense fallback={fallback}>
      <RobotPageRobot render={(robot) => <CodingPanel robot={robot} />} />
    </Suspense>
  );
}

function ConnectionRoute() {
  return <RobotPageRobot render={(robot) => (robot.robotId ? <ConnectionTab robotId={robot.robotId} /> : null)} />;
}

function RobotPageRobot({ render }: { render: (robot: CurrentRobot) => ReactNode }) {
  return <>{render(useCurrentRobot())}</>;
}

/** Hash routes: `#/control`, `#/connection` and (laptops/tablets) `#/code`, which is the default there. */
export function createRobotPageRouter(hasCodeTab: boolean) {
  const defaultRoute = hasCodeTab ? "/code" : "/control";
  return createHashRouter([
    {
      path: "/",
      element: <RobotPageLayout />,
      children: [
        { index: true, element: <Navigate to={defaultRoute} replace /> },
        ...(hasCodeTab ? [{ path: "code", element: <CodeRoute /> }] : []),
        { path: "control", element: <ControlRoute /> },
        { path: "connection", element: <ConnectionRoute /> },
        { path: "*", element: <Navigate to={defaultRoute} replace /> },
      ],
    },
  ]);
}

export function RobotPageApp() {
  // Site assets (/xrpweb/*) and workers come from the origin this bundle was loaded from
  // (the site), not from the robot that serves the page. Set before anything renders.
  useMemo(() => setAssetOrigin(new URL(import.meta.url).origin), []);
  const hasCodeTab = useMemo(() => !detectEnvironment().mobile && !isPhone(), []);
  const router = useMemo(() => createRobotPageRouter(hasCodeTab), [hasCodeTab]);
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <ConnectionProvider>
          <HasCodeTabContext.Provider value={hasCodeTab}>
            <RouterProvider router={router} />
          </HasCodeTabContext.Provider>
        </ConnectionProvider>
      </ThemeProvider>
    </I18nextProvider>
  );
}

// Mount only in the real bootstrap page (tests import RobotPageApp without a #root).
const rootEl = typeof document !== "undefined" ? document.getElementById("root") : null;
if (rootEl) createRoot(rootEl).render(<RobotPageApp />);
