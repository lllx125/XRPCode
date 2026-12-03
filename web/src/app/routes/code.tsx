import { CodingPanel } from "@/coding/CodingPanel";
import { useCurrentRobot } from "@/site/RobotContext";

export default function Code() {
  return <CodingPanel robot={useCurrentRobot()} />;
}
