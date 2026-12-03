import { ConnectionTab } from "@/components/connection/ConnectionTab";
import { ConnectPrompt } from "@/components/connection/ConnectPrompt";
import { useCurrentRobot } from "@/site/RobotContext";

/** Connection subpage: the tab when the robot is known, else the connect prompt. */
export default function Connection() {
  const { robotId, slug } = useCurrentRobot();
  return robotId ? <ConnectionTab robotId={robotId} /> : <ConnectPrompt slug={slug} />;
}
