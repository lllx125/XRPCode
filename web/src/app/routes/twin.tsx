import { DigitalTwin } from "@/twin/DigitalTwin";
import { useCurrentRobot } from "@/site/RobotContext";

export default function Twin() {
  return <DigitalTwin robot={useCurrentRobot()} />;
}
