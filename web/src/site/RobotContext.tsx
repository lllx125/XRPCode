import { createContext, useContext } from "react";
import type { ConnectionState, RobotSession, RobotSummary } from "@xrpcode/core";

/** The robot a robot page is about; also the `robot` prop of every module's page component. */
export interface CurrentRobot {
  slug: string;
  summary: RobotSummary | null;
  session: RobotSession | null;
  state: ConnectionState;
  robotId: string | null;
}

export const RobotContext = createContext<CurrentRobot | null>(null);

/** Current robot; throws outside the robot shell. */
export function useCurrentRobot(): CurrentRobot {
  const robot = useContext(RobotContext);
  if (!robot) throw new Error("useCurrentRobot() must be used inside the robot shell");
  return robot;
}
