// BOOTSEL drive discovery and UF2 copy for the desktop app (specs/robot-setup.md ->
// "app/src/robot-setup/bootsel.ts and api.ts"). A Pico/XRP held in BOOTSEL mode shows up as a
// USB mass-storage volume holding `INFO_UF2.TXT`; copying a `.uf2` onto it flashes the board.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEV_ORIGINS } from "../constants.js";

/** Only firmware published by the website may be flashed. */
export const FIRMWARE_URL_PREFIX = "https://xrpcode.cornellcuprobotics.com/firmware-loader/";

/**
 * True when `url` may be downloaded onto the robot: under the website's firmware-loader path,
 * or (dev mode only) under the same path of a local dev / preview server (issue #44).
 */
export function firmwareUrlAllowed(url: string, devMode: boolean): boolean {
  if (url.startsWith(FIRMWARE_URL_PREFIX)) return true;
  return devMode && DEV_ORIGINS.some((origin) => url.startsWith(origin + "/firmware-loader/"));
}
/** Volume labels of the RP2350 and RP2040 bootloaders (found in `INFO_UF2.TXT`). */
const BOOTSEL_LABELS = ["RP2350", "RPI-RP2"];

/** Test seams: where to look for volumes and how to fetch. */
export interface BootselOptions {
  /** Returns the directories that may be mounted volumes. Default: per-OS locations. */
  listVolumes?: () => Promise<string[]>;
  pollMs?: number;
}

/** Lists the directories that could be mounted removable volumes on this OS. */
async function defaultListVolumes(): Promise<string[]> {
  const subdirs = async (dir: string) => {
    try {
      return (await fs.readdir(dir)).map((n) => path.join(dir, n));
    } catch {
      return [];
    }
  };
  if (process.platform === "win32") {
    // Drive letters D: to Z: (C: is the system drive).
    return "DEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => `${l}:\\`);
  }
  if (process.platform === "darwin") return subdirs("/Volumes");
  const user = os.userInfo().username;
  return [
    ...(await subdirs(path.join("/media", user))),
    ...(await subdirs(path.join("/run/media", user))),
    ...(await subdirs("/media")),
    ...(await subdirs("/mnt")),
  ];
}

/** True when `dir` is a bootloader volume: has INFO_UF2.TXT naming an RP2350 / RPI-RP2 board. */
async function isBootselVolume(dir: string): Promise<boolean> {
  try {
    const info = await fs.readFile(path.join(dir, "INFO_UF2.TXT"), "utf8");
    // The file is informational ("Model: Raspberry Pi RP2"); the label is the folder name on
    // Linux/macOS, so accept either the folder name or the file's text mentioning the chip.
    const label = path.basename(dir.replace(/[\\/]+$/, ""));
    return BOOTSEL_LABELS.some((l) => label === l || info.includes(l)) || /RP2/.test(info);
  } catch {
    return false;
  }
}

/** Polls every second until a BOOTSEL drive appears; returns its path or null on timeout. */
export async function findBootselDrive(timeoutMs = 30000, opts: BootselOptions = {}): Promise<string | null> {
  const list = opts.listVolumes ?? defaultListVolumes;
  const pollMs = opts.pollMs ?? 1000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    for (const dir of await list()) if (await isBootselVolume(dir)) return dir;
    if (Date.now() + pollMs > deadline) return null;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** Downloads the UF2 (website URLs only) and writes it as `firmware.uf2` on the BOOTSEL drive. */
export async function copyUf2(
  url: string,
  opts: BootselOptions & { fetchFn?: typeof fetch; timeoutMs?: number; devMode?: boolean } = {},
): Promise<void> {
  if (!firmwareUrlAllowed(url, opts.devMode ?? false)) throw new Error("uf2 url is not under the firmware-loader path");
  const drive = await findBootselDrive(opts.timeoutMs, opts);
  if (!drive) {
    const err = new Error("no BOOTSEL drive found") as Error & { code: string };
    err.code = "no_bootsel_drive";
    throw err;
  }
  const res = await (opts.fetchFn ?? fetch)(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  await fs.writeFile(path.join(drive, "firmware.uf2"), Buffer.from(await res.arrayBuffer()));
}
