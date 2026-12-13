// Entry of the robot-page bundle: the reduced shell phones load from the robot over
// Wi-Fi (specs/site.md -> "Robot-page bundle"). Only Control and Connection are included.
import { formatSlug } from "@xrpcode/core";
import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { createHashRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { ROBOT_PAGE_LOADED } from "@/connection/open-wifi";
import { useConnection, useRobot, ConnectionProvider } from "@/connection/react";
import { ControlBridge } from "@/control/ControlBridge";
import { ControlPanel } from "@/control/ControlPanel";
import { UpdatePrompt } from "@/robot-setup/UpdatePrompt";
import i18n from "@/site/i18n";
import { RobotContext, useCurrentRobot } from "@/site/RobotContext";
import type { CurrentRobot } from "@/site/RobotContext";
import { ThemeProvider } from "@/site/theme";
import { TopBar } from "@/site/TopBar";
import "../app.css";

const MAIN_SITE_HOME = "https://xrpcode.cornellcuprobotics.com/";

/** Layout: connects to the (single) robot automatically, then top bar + subpage. */
function RobotPageLayout() {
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
          <TopBar robot={current} subpageIds={["control", "connection"]} basePath="" showDownload={false} homeHref={MAIN_SITE_HOME} />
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
  return <RobotPageRobot render={(robot) => <ControlPanel robot={robot} />} />;
}

function ConnectionRoute() {
  return <RobotPageRobot render={(robot) => (robot.robotId ? <ConnectionTab robotId={robot.robotId} /> : null)} />;
}

function RobotPageRobot({ render }: { render: (robot: CurrentRobot) => ReactNode }) {
  return <>{render(useCurrentRobot())}</>;
}

/** Hash routes: `#/control` (default) and `#/connection`. */
export function createRobotPageRouter() {
  return createHashRouter([
    {
      path: "/",
      element: <RobotPageLayout />,
      children: [
        { index: true, element: <Navigate to="/control" replace /> },
        { path: "control", element: <ControlRoute /> },
        { path: "connection", element: <ConnectionRoute /> },
        { path: "*", element: <Navigate to="/control" replace /> },
      ],
    },
  ]);
}

export function RobotPageApp() {
  const router = useMemo(createRobotPageRouter, []);
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <ConnectionProvider>
          <RouterProvider router={router} />
        </ConnectionProvider>
      </ThemeProvider>
    </I18nextProvider>
  );
}

// Mount only in the real bootstrap page (tests import RobotPageApp without a #root).
const rootEl = typeof document !== "undefined" ? document.getElementById("root") : null;
if (rootEl) createRoot(rootEl).render(<RobotPageApp />);
