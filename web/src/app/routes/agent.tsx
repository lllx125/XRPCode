import { Navigate } from "react-router";
import { AgentChat } from "@/agent/AgentChat";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { isPhone } from "@/site/routes";
import { useCurrentRobot, type CurrentRobot } from "@/site/RobotContext";

/**
 * Shared Agent route component (used by both the main site and the Wi-Fi robot page).
 * The agent runs only in the xrpVibe app: phones see a "use a laptop" message,
 * robot-page laptops see a link to download xrpVibe on the main site, and main-site
 * browser laptops redirect to `/download`.
 */
export function AgentView({ robot: propRobot, downloadHref }: { robot?: CurrentRobot; downloadHref?: string }) {
  const ctxRobot = useCurrentRobot();
  const robot = propRobot ?? ctxRobot;
  const { mode, env } = useConnection();
  const { t } = useTranslation();
  if (mode === "app") return <AgentChat robot={robot} />;
  if (env?.mobile || isPhone()) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <div className="card p-6">
          <p className="text-lg text-fg">
            {t(
              "xrpcode.robot.agentOnLaptop",
              "The agent works on a laptop. Open XRPCode on a laptop with the XRPVibe app to chat with your coding agent.",
            )}
          </p>
        </div>
      </div>
    );
  }
  if (mode === "robotPage" || downloadHref) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <div className="card flex flex-col items-start gap-4 p-6">
          <p className="text-lg text-fg">
            {t(
              "xrpcode.robot.agentNeedsApp",
              "The coding agent runs locally in the XRPVibe desktop app. Download XRPVibe and open this robot from XRPCode to use the agent.",
            )}
          </p>
          <a href={downloadHref ?? "https://xrpcode.cornellcuprobotics.com/download"} className="btn btn-primary">
            {t("xrpcode.download.title", "Download the XRPVibe app")}
          </a>
        </div>
      </div>
    );
  }
  return <Navigate to="/download" replace />;
}

export default function Agent() {
  return <AgentView />;
}
