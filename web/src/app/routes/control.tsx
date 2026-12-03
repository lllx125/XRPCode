import { ControlPanel } from "@/control/ControlPanel";
import { useCurrentRobot } from "@/site/RobotContext";

export default function Control() {
  return <ControlPanel robot={useCurrentRobot()} />;
}
