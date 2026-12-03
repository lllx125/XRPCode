import { formatSlug } from "@xrpcode/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router";
import { AppUpdateBanner } from "@/components/connection/AppUpdateBanner";
import { ConnectPrompt } from "@/components/connection/ConnectPrompt";
import { useConnection, useRobot } from "@/connection/react";
import { ControlBridge } from "@/control/ControlBridge";
import { UpdatePrompt } from "@/robot-setup/UpdatePrompt";
import { useTranslation } from "@/site/i18n";
import { RobotContext } from "@/site/RobotContext";
import type { CurrentRobot } from "@/site/RobotContext";
import { RobotPicker } from "@/site/RobotPicker";
import { TopBar } from "@/site/TopBar";
import { ImmersiveContext } from "@/site/immersive";
import { useMediaQuery } from "@/site/media";
import { PHONE_LANDSCAPE_QUERY, PHONE_QUERY, robotHref } from "@/site/routes";

/** One-line "Not connected - Connect" banner that expands to the full connect prompt. */
function NotConnectedBanner({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="banner banner-warning">
      <div className="flex items-center gap-2">
        <span aria-hidden className="dot dot-warning" />
        <span>{t("xrpcode.robot.notConnected")} —</span>
        <button
          className="font-semibold text-brand underline-offset-4 hover:underline"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          {t("xrpcode.robot.connect")}
        </button>
      </div>
      {expanded && (
        <div className="mt-3 pb-1">
          <ConnectPrompt slug={slug} />
        </div>
      )}
    </div>
  );
}

/** Robot shell `/:slug`: resolves the robot, provides RobotContext, top bar and subpage. */
export default function RobotShell() {
  const { slug = "" } = useParams();
  const { robots, robot, session, state } = useRobot(slug);
  const { mode } = useConnection();
  const navigate = useNavigate();
  const location = useLocation();

  const current: CurrentRobot = useMemo(
    () => ({ slug, summary: robot, session, state, robotId: robot?.id ?? null }),
    [slug, robot, session, state],
  );

  // Rename (Connection tab): same robot id, new name -> move the URL to the new slug,
  // keeping the subpage. Skipped on the first render so name-only URLs stay as typed.
  const previous = useRef<{ id: string | null; name: string | null } | null>(null);
  useEffect(() => {
    const prev = previous.current;
    previous.current = robot ? { id: robot.id, name: robot.name } : null;
    if (prev && robot && prev.id && prev.id === robot.id && prev.name !== robot.name && robot.name && robot.shortId) {
      // Path segments: ["", "robot", slug, ...subpage].
      const subpage = location.pathname.split("/").slice(3).join("/");
      navigate(robotHref(formatSlug(robot.name, robot.shortId)) + (subpage ? "/" + subpage : ""), { replace: true });
    }
  }, [robot, location.pathname, navigate]);

  // Immersive Control (issue #68): a landscape phone on the Control tab shows only the
  // controller. "Show navigation" brings the bars back until the tab or orientation changes.
  const phone = useMediaQuery(PHONE_QUERY);
  const landscape = useMediaQuery(PHONE_LANDSCAPE_QUERY);
  const subpageId = location.pathname.split("/")[3] ?? "";
  const [navShown, setNavShown] = useState(false);
  useEffect(() => setNavShown(false), [subpageId, landscape]);
  const immersive = landscape && subpageId === "control" && !navShown;
  const immersiveValue = useMemo(() => ({ immersive, showNavigation: () => setNavShown(true) }), [immersive]);

  return (
    <RobotContext.Provider value={current}>
      {robots.length > 1 ? (
        <RobotPicker robots={robots} />
      ) : (
        <ControlBridge robot={current}>
          {/* Full-height column: the page never scrolls as a whole; the subpage gets the rest
              of the window (Code, Control and Twin size themselves to it with h-full). */}
          <ImmersiveContext.Provider value={immersiveValue}>
            <div className="flex h-dvh flex-col">
              {!immersive && (
                <>
                  <TopBar robot={current} appMode={mode === "app"} />
                  {!robot && !session && <NotConnectedBanner slug={slug} />}
                  <AppUpdateBanner />
                </>
              )}
              <UpdatePrompt />
              {/* pb-16 on phones keeps content clear of the fixed bottom tab bar. */}
              <div data-testid="subpage" className={"min-h-0 flex-1 overflow-auto " + (phone && !immersive ? "pb-16" : "")}>
                <Outlet />
              </div>
            </div>
          </ImmersiveContext.Provider>
        </ControlBridge>
      )}
    </RobotContext.Provider>
  );
}
