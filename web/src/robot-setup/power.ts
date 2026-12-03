// Power-switch / low-battery check run before every Run (specs/robot-setup.md -> "power.ts").
import type { RobotSession } from "@xrpcode/core";
import { boardIdFor } from "./board";

export type PowerState = "ok" | "switch_off" | "battery_low";

/**
 * Reads the battery voltage divider. The named pin exists on the RP2350 firmware; boards
 * without the name fall back to GPIO 28 (as XRPWeb does).
 */
export const POWER_SNIPPET = `from machine import ADC, Pin
try:p=Pin("BOARD_VIN_MEASURE")
except Exception:p=Pin(28)
print(ADC(p).read_u16())`;

/** The divider maps 0..14 V onto the 16-bit ADC range (XRPWeb: raw / (1024 * 64 / 14)). */
const VOLTS_PER_COUNT = 14 / 65536;

/**
 * Checks the power switch and, over Bluetooth, the battery.
 * - below 0.45 V (not NanoXRP): the switch is off and only USB power reaches the board;
 * - over Bluetooth, below 5.0 V (NanoXRP 3.6 V): the batteries are low.
 * Any read failure counts as "ok": the check must never block a Run by itself.
 */
export async function checkPower(session: RobotSession): Promise<PowerState> {
  let raw: number;
  try {
    const r = await session.exec(POWER_SNIPPET);
    raw = parseInt(r.stdout.trim(), 10);
  } catch {
    return "ok";
  }
  if (!Number.isFinite(raw)) return "ok";
  const volts = raw * VOLTS_PER_COUNT;

  const nano = boardIdFor(await session.info()) === "xrp-nano";
  if (!nano && volts < 0.45) return "switch_off";
  if (session.transportKind === "bluetooth" && volts < (nano ? 3.6 : 5.0)) return "battery_low";
  return "ok";
}
