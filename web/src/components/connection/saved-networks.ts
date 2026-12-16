/**
 * Wi-Fi networks remembered in this browser (issue #158), so many robots can be
 * set up quickly (see `specs/connection.md` -> "saved-networks.ts").
 *
 * Stored only in `localStorage`; passwords are plain text, like on the robot.
 * Every function swallows storage errors and behaves as if nothing is saved.
 */

export interface SavedNetwork {
  ssid: string;
  password: string;
  /** `Date.now()` in ms when the network was last remembered. */
  lastUsed: number;
}

const NETWORKS_KEY = "xrpcode.wifi.networks";
const REMEMBER_KEY = "xrpcode.wifi.remember";
const MAX_NETWORKS = 20;

/** Reads the raw list: invalid JSON, a non-array or malformed entries give fewer (or no) items. */
function readAll(): SavedNetwork[] {
  try {
    const raw = JSON.parse(localStorage.getItem(NETWORKS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((n): n is SavedNetwork => !!n && typeof n.ssid === "string" && typeof n.password === "string")
      .map((n) => ({ ssid: n.ssid, password: n.password, lastUsed: typeof n.lastUsed === "number" ? n.lastUsed : 0 }));
  } catch {
    return [];
  }
}

function writeAll(list: SavedNetwork[]): void {
  try {
    localStorage.setItem(NETWORKS_KEY, JSON.stringify(list));
  } catch {
    /* storage blocked or full: nothing is saved */
  }
}

/** Remembered networks, most recently used first. */
export function loadSavedNetworks(): SavedNetwork[] {
  return readAll().sort((a, b) => b.lastUsed - a.lastUsed);
}

/** Saves (or replaces, by case-sensitive SSID) a network; keeps the newest 20. */
export function rememberNetwork(ssid: string, password: string): void {
  const others = readAll().filter((n) => n.ssid !== ssid);
  const next = [{ ssid, password, lastUsed: Date.now() }, ...others]
    .sort((a, b) => b.lastUsed - a.lastUsed)
    .slice(0, MAX_NETWORKS);
  writeAll(next);
}

export function forgetNetwork(ssid: string): void {
  writeAll(readAll().filter((n) => n.ssid !== ssid));
}

export function forgetAllNetworks(): void {
  try {
    localStorage.removeItem(NETWORKS_KEY);
  } catch {
    /* nothing to do */
  }
}

/** Whether the "Remember this network" checkbox starts ticked (default true). */
export function rememberChoice(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setRememberChoice(on: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}
