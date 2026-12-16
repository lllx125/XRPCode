// Entry of the robot-page bundle: the reduced shell phones load from the robot over
// Wi-Fi (specs/site.md -> "Robot-page bundle"). Control and Connection are always included;
// laptops and tablets also get the Code tab (issue #87), loaded lazily.
import { formatSlug, type RobotSession, type RobotSummary } from "@xrpcode/core";
import { Loader2 } from "lucide-react";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider, useTranslation } from "react-i18next";
import { createHashRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { AgentView } from "@/app/routes/agent";
import { ConnectingModal, type ConnectProblem } from "./ConnectingModal";
import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { detectEnvironment } from "@/connection/environment";
import { ROBOT_PAGE_LOADED } from "@/connection/open-wifi";
import { useConnection, useRobot, ConnectionProvider } from "@/connection/react";
import { ControlBridge } from "@/control/ControlBridge";
import { ControlPanel } from "@/control/ControlPanel";
import { UpdatePrompt } from "@/robot-setup/UpdatePrompt";
import { setAssetOrigin } from "@/site/asset-url";
import i18n from "@/site/i18n";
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

/**
 * Connects the page to its single robot and keeps retrying (#140, #143, specs/site.md).
 *
 * - Connects on first open, and again each time the connection falls from "connected" (unintended drop).
 * - Never retries after: a user disconnect (`close` reason `user`), `RobotBusyError`, a `taken_over`
 *   close, a connect error, or while the modal is dismissed. Those wait for the user (Try again / Take over).
 * - Everything resets on the next successful connect.
 *
 * The user disconnects through the Connection tab, which lives in another module, so the page learns
 * about it from the session's close reason (`{code: "user"}`) instead of wrapping `disconnect`.
 */
function useAutoConnect(
  first: RobotSummary | null,
  session: RobotSession | null,
  state: string,
  connect: (summary: RobotSummary, opts?: { takeover?: boolean }) => Promise<unknown>,
) {
  const [problem, setProblem] = useState<ConnectProblem | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [userDisconnected, setUserDisconnected] = useState(false);
  // Refs mirror the state the connect effect reads, so a close that fires in the same tick as the
  // state change is seen before the retry decision.
  const blocked = useRef(false); // userDisconnected, busy, taken over or errored: do not auto-retry
  const wantConnect = useRef(true); // an attempt is due (first open or after a drop)
  const inFlight = useRef(false); // at most one attempt at a time
  const prevState = useRef(state);

  const attempt = useCallback(
    (target: RobotSummary, takeover = false) => {
      inFlight.current = true;
      blocked.current = false;
      wantConnect.current = false;
      setProblem(null);
      setUserDisconnected(false);
      const done = takeover ? connect(target, { takeover: true }) : connect(target);
      done
        .catch((e) => {
          blocked.current = true;
          const busy = (e as { code?: string } | null)?.code === "busy";
          setProblem(busy ? { kind: "busy" } : { kind: "error", message: e instanceof Error ? e.message : String(e) });
        })
        .finally(() => {
          inFlight.current = false;
        });
    },
    [connect],
  );

  // Learn why the session ended: the user's Disconnect or another device taking over.
  useEffect(() => {
    if (!session) return;
    return session.onClose((reason) => {
      if (reason.code === "user") {
        blocked.current = true;
        setUserDisconnected(true);
      } else if (reason.code === "taken_over") {
        blocked.current = true;
        setProblem({ kind: "takenOver" });
      }
    });
  }, [session]);

  // Track connected <-> dropped transitions (must run before the connect effect below).
  useEffect(() => {
    if (state === "connected" || session) {
      // Success: forget every earlier problem, dismissal and user disconnect.
      blocked.current = false;
      wantConnect.current = false;
      setProblem(null);
      setDismissed(false);
      setUserDisconnected(false);
    } else if (prevState.current === "connected") {
      // Unintended drop (or a user disconnect, which `blocked` already covers): re-open the modal and retry.
      wantConnect.current = true;
      setDismissed(false);
    }
    prevState.current = state;
  }, [state, session]);

  // The robot serves this page, so there is exactly one robot: connect once it is listed.
  useEffect(() => {
    if (!wantConnect.current || blocked.current || inFlight.current || dismissed || !first) return;
    if (state === "connected" || session) return;
    if (first.connection !== null && state !== "disconnected") return;
    attempt(first);
  }, [first, session, state, dismissed, attempt, problem, userDisconnected]);

  return {
    problem,
    dismissed,
    userDisconnected,
    tryAgain: () => first && attempt(first),
    takeOver: () => first && attempt(first, true),
    dismiss: () => setDismissed(true),
  };
}

/** Layout: connects to the (single) robot automatically, then top bar + subpage. */
function RobotPageLayout() {
  const hasFullTabs = useContext(HasFullTabsContext);
  const { robots, connect } = useConnection();
  const first = robots[0] ?? null;
  const slug = first?.name && first.shortId ? formatSlug(first.name, first.shortId) : "";
  const { robot, session, state } = useRobot(slug);
  const { problem, dismissed, userDisconnected, tryAgain, takeOver, dismiss } = useAutoConnect(
    first,
    session,
    state,
    connect,
  );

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
          {state !== "connected" && !userDisconnected && !dismissed && (
            <ConnectingModal
              name={first?.name ?? null}
              problem={problem}
              onTryAgain={tryAgain}
              onTakeOver={takeOver}
              onClose={dismiss}
            />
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
