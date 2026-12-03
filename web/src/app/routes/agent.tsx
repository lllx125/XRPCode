import { Navigate } from "react-router";
import { AgentChat } from "@/agent/AgentChat";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { isPhone } from "@/site/routes";
import { useCurrentRobot } from "@/site/RobotContext";

/**
 * The agent runs only in the xrpVibe app. In the browser, phones get a "use a laptop"
 * message (phones only drive and run programs); laptops go to the Download page.
 */
export default function Agent() {
  const robot = useCurrentRobot();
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
              "The agent works on a laptop. Open XRPCode on a laptop with the xrpVibe app to chat with your coding agent.",
            )}
          </p>
        </div>
      </div>
    );
  }
  return <Navigate to="/download" replace />;
}
