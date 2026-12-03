import { AppGate } from "@/components/connection/AppGate";
import { AgentChat } from "@/agent/AgentChat";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { useCurrentRobot } from "@/site/RobotContext";

/** The agent runs only in the local app; in the browser show the download/launch actions. */
export default function Agent() {
  const robot = useCurrentRobot();
  const { mode } = useConnection();
  const { t } = useTranslation();
  if (mode !== "app") {
    return (
      <div className="mx-auto max-w-xl p-6">
        <div className="card p-6">
        <p className="mb-4 text-lg text-fg">{t("xrpcode.robot.agentNeedsApp")}</p>
        {/* AppGate shows download / launch / skip; its child is what "skip" reveals. */}
        <AppGate>{null}</AppGate>
        </div>
      </div>
    );
  }
  return <AgentChat robot={robot} />;
}
