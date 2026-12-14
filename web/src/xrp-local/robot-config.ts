/** Robot config file `/lib/xrpcode/config.json` (specs/xrp-local.md -> "robot-config.ts"). */
import { RobotError, isValidName, utf8Encode, type RobotSession } from "@xrpcode/core";
import { installServiceFiles, SERVICE_VERSION } from "./install";

const CONFIG_PATH = "/lib/xrpcode/config.json";

export interface RobotConfig {
  version: 1;
  name: string | null;
  /**
   * Saved network. `enabled` defaults to true; false keeps the network but the robot
   * does not join it at boot (issue #89: "Turn off Wi-Fi").
   */
  wifi: { ssid: string; password: string; enabled?: boolean } | null;
  bluetooth_when_wifi: boolean;
  /** Unknown keys written by other tools survive a read-modify-write. */
  [key: string]: unknown;
}

export const DEFAULT_CONFIG: RobotConfig = { version: 1, name: null, wifi: null, bluetooth_when_wifi: false };

/** Missing file or invalid JSON give the defaults. */
export async function readConfig(session: RobotSession): Promise<RobotConfig> {
  let text: string;
  try {
    text = new TextDecoder().decode(await session.readFile(CONFIG_PATH));
  } catch (e) {
    if (e instanceof RobotError && e.code === "not_found") return { ...DEFAULT_CONFIG };
    throw e;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...DEFAULT_CONFIG, ...(parsed as Record<string, unknown>) } as RobotConfig;
    }
  } catch {
    // fall through to the defaults
  }
  return { ...DEFAULT_CONFIG };
}

export async function writeConfig(session: RobotSession, cfg: RobotConfig): Promise<void> {
  await session.mkdir("/lib");
  await session.mkdir("/lib/xrpcode");
  await session.writeFile(CONFIG_PATH, utf8Encode(JSON.stringify(cfg)));
}

/** `"wifi"` when a network is saved and enabled, else `"bluetooth"` (issue #89). */
export function wirelessMode(cfg: RobotConfig): "wifi" | "bluetooth" {
  return cfg.wifi?.ssid && cfg.wifi.enabled !== false ? "wifi" : "bluetooth";
}

/**
 * Turns the saved network on or off without forgetting it. Takes effect after the next
 * restart (the caller restarts with Robot setup's `restart`).
 */
export async function setWifiEnabled(session: RobotSession, enabled: boolean): Promise<void> {
  const cfg = await readConfig(session);
  if (!cfg.wifi) throw new RobotError("wifi_not_configured", "No Wi-Fi network is saved on this robot");
  // A service older than this build ignores `enabled`, so update it first.
  const info = await session.info();
  if (!info.service || info.service !== SERVICE_VERSION) await installServiceFiles(session);
  await writeConfig(session, { ...cfg, wifi: { ...cfg.wifi, enabled } });
}

/** Sets the robot name (used for hostname and status after the next restart). */
export async function setName(session: RobotSession, name: string): Promise<void> {
  if (!isValidName(name)) throw new RobotError("invalid_name", `Invalid robot name: ${name}`);
  const cfg = await readConfig(session);
  cfg.name = name;
  await writeConfig(session, cfg);
  await session.refreshInfo();
}
