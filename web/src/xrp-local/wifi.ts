/** Wi-Fi scan and setup over a RobotSession (specs/xrp-local.md -> "wifi.ts"). */
import { RobotError, isValidName, type RobotSession } from "@xrpcode/core";
import { SERVICE_VERSION, installServiceFiles } from "./install";
import { readConfig, writeConfig } from "./robot-config";

export interface WifiNetwork {
  ssid: string;
  rssi: number;
  open: boolean;
}

/** `wifi_failed` error; `status` is MicroPython's `wlan.status()` (e.g. -3 wrong password, -2 no AP). */
export class WifiFailedError extends RobotError {
  readonly status: number;
  constructor(status: number) {
    super("wifi_failed", `The robot could not join the network (status ${status})`);
    this.status = status;
    this.name = "WifiFailedError";
  }
}

/**
 * Scans and prints a JSON list of `[ssid, rssi, open]`: strongest entry per
 * SSID, at most 12, sorted by RSSI, one entry per line (short lines for Bluetooth).
 */
export const SNIPPET_SCAN_WIFI = String.raw`import network,json
w=network.WLAN(network.STA_IF);w.active(True)
b={}
for s in w.scan():
 n=s[0].decode('utf-8','ignore')
 if n and (n not in b or s[3]>b[n][1]):b[n]=[n,s[3],s[4]==0]
r=sorted(b.values(),key=lambda e:-e[1])[:12]
print('['+',\n'.join(json.dumps(e) for e in r)+']')`;

/** Milliseconds during which a negative `wlan.status()` is not trusted after `connect()`. */
const STATUS_GRACE_MS = 3000;

/**
 * Joins the network and prints `{"ok":true,"ip":..}` or `{"ok":false,"status":..}`.
 *
 * `connect()` is asynchronous on the CYW43: right after the call, `status()`
 * can still report the failure of the previous attempt (or the state the scan
 * left). So we disconnect first to clear it, and only treat a negative status
 * as a failure after a short grace period (issue #50: every retry failed at once).
 */
export function snippetTestWifi(ssid: string, password: string, timeoutS = 20): string {
  return `import network,time,json
w=network.WLAN(network.STA_IF);w.active(True)
w.disconnect();time.sleep_ms(200)
w.connect(${JSON.stringify(ssid)},${JSON.stringify(password)})
t=time.ticks_ms()
while not w.isconnected():
 e=time.ticks_diff(time.ticks_ms(),t)
 if e>=${Math.round(timeoutS * 1000)} or (e>=${STATUS_GRACE_MS} and w.status()<0):break
 time.sleep_ms(200)
if w.isconnected():print(json.dumps({"ok":True,"ip":w.ifconfig()[0]}))
else:
 print(json.dumps({"ok":False,"status":w.status()}))
 w.disconnect()`;
}

export type WifiFailureReason = "wrong_password" | "not_found" | "no_ip" | "failed";

/**
 * Maps a CYW43 link status from a failed join to a reason the UI can explain:
 * -3 bad auth, -2 no network, 1/2 still joining or no DHCP address at the timeout.
 */
export function wifiFailureReason(status: number): WifiFailureReason {
  if (status === -3) return "wrong_password";
  if (status === -2) return "not_found";
  if (status === 1 || status === 2) return "no_ip";
  return "failed";
}

export async function scanWifi(session: RobotSession): Promise<WifiNetwork[]> {
  const res = await session.exec(SNIPPET_SCAN_WIFI, 15000);
  const list = JSON.parse(res.stdout.trim()) as [string, number, boolean][];
  return list.map(([ssid, rssi, open]) => ({ ssid, rssi, open }));
}

/** Steps of `setupWifi`, reported through `onStep` so the UI can show progress. */
export type WifiSetupStep = "installing" | "joining" | "saving";

/**
 * Installs the service if needed, tests the credentials on the robot and,
 * only if they work, writes the config. The caller restarts the robot.
 * `onStep` is called right before each step starts.
 */
export async function setupWifi(
  session: RobotSession,
  opts: { ssid: string; password: string; name?: string; onStep?: (step: WifiSetupStep) => void },
): Promise<{ ip: string }> {
  const { ssid, password, name } = opts;
  const onStep = opts.onStep ?? (() => undefined);
  if (name !== undefined && !isValidName(name)) throw new RobotError("invalid_name", `Invalid robot name: ${name}`);

  const info = await session.info();
  if (!info.service || info.service !== SERVICE_VERSION) {
    onStep("installing");
    await installServiceFiles(session);
  }

  onStep("joining");
  const res = await session.exec(snippetTestWifi(ssid, password), 30000);
  const out = JSON.parse(res.stdout.trim()) as { ok: boolean; ip?: string; status?: number };
  if (!out.ok) throw new WifiFailedError(out.status ?? -1);

  onStep("saving");
  const cfg = await readConfig(session);
  await writeConfig(session, { ...cfg, ...(name !== undefined ? { name } : {}), wifi: { ssid, password }, bluetooth_when_wifi: false });
  return { ip: out.ip ?? "" };
}
