// Board id of a robot: the one rule every module uses to pick firmware / models
// (specs/robot-setup.md -> "board.ts"). Same rules as XRPWeb `getBoardId`.
import type { RobotInfo } from "@xrpcode/core";

/** The ids used by the official firmware loader (`boards/<id>/...`). */
export type BoardId = "xrp-2350" | "xrp-beta" | "xrp-nano";

/**
 * Maps `info.model` (MicroPython's `sys.implementation._machine`) to a board:
 *  - "... with RP2350"            -> xrp-2350 (SparkFun XRP Controller)
 *  - "NanoXRP ... with RP2040"    -> xrp-nano (the NanoXRP is an RP2040 with its own firmware)
 *  - any other RP2040 / "Pico W"  -> xrp-beta (the beta XRP with a Pico W)
 * Returns `null` when the model is empty or unknown (e.g. the robot is not running MicroPython).
 */
export function boardIdFor(info: Pick<RobotInfo, "model">): BoardId | null {
  const model = info.model ?? "";
  if (model.includes("RP2350")) return "xrp-2350";
  if (model.includes("NanoXRP")) return "xrp-nano";
  if (model.includes("RP2040") || model.includes("Pico W")) return "xrp-beta";
  return null;
}
