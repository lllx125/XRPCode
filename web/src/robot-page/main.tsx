// Entry of the robot-page bundle: the reduced shell phones load from the robot over
// Wi-Fi (specs/site.md -> "Robot-page bundle"). Control and Connection are always included;
// laptops and tablets also get the Code tab (issue #87), loaded lazily.
import { formatSlug, type RobotSummary } from "@xrpcode/core";
import { CircleAlert, Loader2 } from "lucide-react";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider, useTranslation } from "react-i18next";
import { createHashRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { AgentView } from "@/app/routes/agent";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { detectEnvironment } from "@/connection/environment";
import { ROBOT_PAGE_LOADED } from "@/connection/open-wifi";
import { useConnection, useRobot, ConnectionProvider } from "@/connection/react";
import { ControlBridge } from "@/control/ControlBridge";
import { ControlPanel } from "@/control/ControlPanel";
import { UpdatePrompt } from "@/robot-setup/UpdatePrompt";
import { setAssetOrigin } from "@/site/asset-url";
import i18n from "@/site/i18n";
import { Modal } from "@/site/Modal";
import { RobotContext, useCurrentRobot } from "@/site/RobotContext";
import { isPhone, SUBPAGES } from "@/site/routes";
import type { CurrentRobot } from "@/site/RobotContext";
import { ThemeProvider } from "@/site/theme";
import { TopBar } from "@/site/TopBar";
import { TwinThumbnailProvider } from "@/twin/ThumbnailProvider";
import "../app.css";

const MAIN_SITE_HOME = "https://xrpcode.cornellcuprobotics.com/";

/**
 * Laptops and tablets share all 5 subpages (`SUBPAGES`); phones keep Control + Connection
 * (phones only drive, decision 2026-11-20, issue #23; shared tabs #87).
 */
const HasFullTabsContext = createContext(false);

/** Heavy editors/3D views load lazily so phones and Control never download them. */
const CodingPanel = lazy(() => import("@/coding/CodingPanel"));
const DigitalTwin = lazy(() => import("@/twin/DigitalTwin").then((m) => ({ default: m.DigitalTwin })));

/** Layout: connects to the (single) robot automatically, then top bar + subpage. */
function RobotPageLayout() {
  const { t } = useTranslation();
  const hasFullTabs = useContext(HasFullTabsContext);
  const { robots, connect } = useConnection();
  const first = robots[0] ?? null;
  const slug = first?.name && first.shortId ? formatSlug(first.name, first.shortId) : "";
  const { robot, session, state } = useRobot(slug);
  const [connectPending, setConnectPending] = useState(true);
  const [connectError, setConnectError] = useState<string | null>(null);
  const autoTried = useRef<string | null>(null);

  const attemptConnect = useCallback(
    (target: RobotSummary) => {
      setConnectError(null);
      setConnectPending(true);
      void connect(target).catch((e) => {
        setConnectError(e instanceof Error ? e.message : String(e));
      });
    },
    [connect],
  );

  // The robot serves this page, so there is exactly one robot: connect once it is listed (#140).
  useEffect(() => {
    if (state === "connected" || session) {
      setConnectPending(false);
      setConnectError(null);
      return;
    }
    if (!first || first.connection !== null || autoTried.current === first.id) return;
    autoTried.current = first.id;
    attemptConnect(first);
  }, [first, session, state, attemptConnect]);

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
  const subpageIds = useMemo(
    () => SUBPAGES.filter((s) => hasFullTabs || s.id === "control").map((s) => s.id),
    [hasFullTabs],
  );

  return (
    <RobotContext.Provider value={current}>
      <ControlBridge robot={current}>
        {/* Same full-height column as the site's robot shell (specs/site.md). */}
        <div className="flex h-dvh flex-col">
          <TopBar robot={current} subpageIds={subpageIds} basePath="" homeHref={MAIN_SITE_HOME} />
          <UpdatePrompt />
          <div className="min-h-0 flex-1 overflow-auto">
            <Outlet />
          </div>
          {connectPending && state !== "connected" && (
            <Modal
              title={
                connectError
                  ? t("xrpcode.robot.connectingFailedTitle", "Couldn't connect")
                  : t("xrpcode.robot.connectingTitle", "Connecting to robot")
              }
              onClose={() => setConnectPending(false)}
            >
              {connectError ? (
                <div role="alert" className="flex items-start gap-3 text-sm">
                  <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
                  <p className="min-w-0 flex-1">{connectError}</p>
                </div>
              ) : (
                <div role="status" className="flex items-center gap-3 text-sm">
                  <Loader2 aria-hidden className="size-5 shrink-0 animate-spin text-brand" />
                  <p className="font-medium">
                    {t("xrpcode.connection.wifiOpening", "Connecting to {{name}}…", {
                      name: first?.name ?? "XRP",
                    })}
                  </p>
                </div>
              )}
              <div className="mt-6 flex justify-end gap-2">
                {connectError && first && (
                  <button type="button" className="btn btn-primary" onClick={() => attemptConnect(first)}>
                    {t("xrpcode.connection.tryAgain", "Try again")}
                  </button>
                )}
                <button type="button" className="btn btn-secondary" onClick={() => setConnectPending(false)}>
                  {t("xrpcode.connection.close", "Close")}
                </button>
              </div>
            </Modal>
          )}
        </div>
      </ControlBridge>
    </RobotContext.Provider>
  );
}

function ControlRoute() {
  const hasFullTabs = useContext(HasFullTabsContext);
  return <RobotPageRobot render={(robot) => <ControlPanel robot={robot} canEditFiles={hasFullTabs} />} />;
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

function TwinRoute() {
  const fallback = (
    <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted" role="status">
      <Loader2 aria-hidden className="animate-spin" size={20} />
    </div>
  );
  return (
    <Suspense fallback={fallback}>
      <RobotPageRobot render={(robot) => <DigitalTwin robot={robot} />} />
    </Suspense>
  );
}

function AgentRoute() {
  return <RobotPageRobot render={(robot) => <AgentView robot={robot} downloadHref={`${MAIN_SITE_HOME}download`} />} />;
}

function ConnectionRoute() {
  return <RobotPageRobot render={(robot) => (robot.robotId ? <ConnectionTab robotId={robot.robotId} /> : null)} />;
}

function RobotPageRobot({ render }: { render: (robot: CurrentRobot) => ReactNode }) {
  return <>{render(useCurrentRobot())}</>;
}

/** Hash routes matching `SUBPAGES` (`#/code`, `#/control`, `#/twin`, `#/agent`, `#/connection`). */
export function createRobotPageRouter(hasFullTabs: boolean) {
  const defaultRoute = hasFullTabs ? "/code" : "/control";
  return createHashRouter([
    {
      path: "/",
      element: <RobotPageLayout />,
      children: [
        { index: true, element: <Navigate to={defaultRoute} replace /> },
        ...(hasFullTabs ? [{ path: "code", element: <CodeRoute /> }] : []),
        { path: "control", element: <ControlRoute /> },
        ...(hasFullTabs
          ? [
              { path: "twin", element: <TwinRoute /> },
              { path: "agent", element: <AgentRoute /> },
              { path: "connection", element: <ConnectionRoute /> },
            ]
          : []),
        { path: "*", element: <Navigate to={defaultRoute} replace /> },
      ],
    },
  ]);
}

export function RobotPageApp() {
  // Site assets (/xrpweb/*, /firmware-loader/*, /models/*) and workers come from the origin
  // this bundle was loaded from (the site), not from the robot that serves the page.
  useMemo(() => setAssetOrigin(new URL(import.meta.url).origin), []);
  const hasFullTabs = useMemo(() => !detectEnvironment().mobile && !isPhone(), []);
  const router = useMemo(() => createRobotPageRouter(hasFullTabs), [hasFullTabs]);
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <TwinThumbnailProvider>
          <ConnectionProvider>
            <HasFullTabsContext.Provider value={hasFullTabs}>
              <RouterProvider router={router} />
            </HasFullTabsContext.Provider>
          </ConnectionProvider>
        </TwinThumbnailProvider>
      </ThemeProvider>
    </I18nextProvider>
  );
}

// Mount only in the real bootstrap page (tests import RobotPageApp without a #root).
const rootEl = typeof document !== "undefined" ? document.getElementById("root") : null;
if (rootEl) createRoot(rootEl).render(<RobotPageApp />);
