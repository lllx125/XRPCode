// Version check, library install, restart and BOOTSEL entry (specs/robot-setup.md ->
// "updates.ts"). Library install is a port of XRPWeb `updateLibraryFromFirmwareManifest`.
import { RobotError, type RobotSession } from "@xrpcode/core";
import { boardIdFor, type BoardId } from "./board";
import {
  firmwareLoaderUrl,
  parseProjectDoc,
  resolveInstall,
  type ResolvedInstall,
} from "./firmware-loader";

/** A board's canonical MicroPython project, relative to the firmware-loader root. */
export const projectDirFor = (boardId: string) => `boards/${boardId}/micropython/`;

async function fetchJson(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status} ${r.statusText}`);
  return r.json();
}

/** Resolves the board's canonical MicroPython project (UF2, library files, versions). */
export async function resolveBoardProject(
  boardId: BoardId,
): Promise<ResolvedInstall & { micropythonVersion: string | undefined; projectDir: string }> {
  const projectDir = projectDirFor(boardId);
  const doc = parseProjectDoc(await fetchJson(firmwareLoaderUrl(`${projectDir}project.json`)));
  const resolved = await resolveInstall(boardId, projectDir, doc);
  // MicroPython's version is only in the board's firmware registry (resolveInstall needs just the UF2 URL).
  let micropythonVersion: string | undefined;
  if (doc.micropython) {
    const reg = (await fetchJson(firmwareLoaderUrl(`boards/${boardId}/micropython-firmware/index.json`))) as {
      versions?: { id?: string; version?: string }[];
    };
    micropythonVersion = reg.versions?.find((v) => v.id === doc.micropython)?.version;
  }
  return { ...resolved, micropythonVersion, projectDir };
}

/** Latest official versions for a board (what `checkUpdates` compares against). */
export async function latestVersions(
  boardId: BoardId,
): Promise<{ micropython: string; xrplib: string; projectDir: string }> {
  const r = await resolveBoardProject(boardId);
  return { micropython: r.micropythonVersion ?? "", xrplib: r.xrplibVersion ?? "", projectDir: r.projectDir };
}

/** Numeric parts of a dotted version; "1.25.0-preview" -> [1, 25, 0]; junk -> 0. */
function parts(v: string): number[] {
  return v.split(".").map((p) => parseInt(p, 10) || 0);
}

/** XRPWeb's comparison: is version `a` strictly newer than `b`? (`2026.10.1` > `2.2.3`). */
export function isVersionNewer(a: string, b: string): boolean {
  const x = parts(a);
  const y = parts(b);
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

export interface UpdateCheck {
  boardId: BoardId | null;
  xrplib: { installed: string | null; latest: string; needed: boolean };
  micropython: { installed: string; latest: string; needed: boolean };
}

/** Compares the robot's installed versions with the newest official ones. */
export async function checkUpdates(session: RobotSession): Promise<UpdateCheck> {
  const info = await session.info();
  const boardId = boardIdFor(info);
  if (!boardId) {
    return {
      boardId,
      xrplib: { installed: info.xrplib, latest: "", needed: false },
      micropython: { installed: info.firmware, latest: "", needed: false },
    };
  }
  const latest = await latestVersions(boardId);
  // No library at all, or an older one, needs the update; unknown latest never does.
  const xrplibNeeded =
    latest.xrplib !== "" && (info.xrplib === null || isVersionNewer(latest.xrplib, info.xrplib));
  const mpNeeded =
    latest.micropython !== "" && info.firmware !== "" && isVersionNewer(latest.micropython, info.firmware);
  return {
    boardId,
    xrplib: { installed: info.xrplib, latest: latest.xrplib, needed: xrplibNeeded },
    micropython: { installed: info.firmware, latest: latest.micropython, needed: mpNeeded },
  };
}

/** Folders wiped before a library copy (only when the manifest writes into them). */
const WIPE_DIRS = ["/lib/XRPLib", "/lib/AgXRPLib", "/lib/ble", "/lib/phew"];

const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";

/** Removes a file or folder tree; a missing path is fine. */
async function removeTree(session: RobotSession, path: string): Promise<void> {
  let entries;
  try {
    entries = await session.listDir(path);
  } catch (e) {
    if (e instanceof RobotError && e.code === "not_found") return;
    throw e;
  }
  for (const e of entries) {
    const child = `${path}/${e.name}`;
    // Files are removed directly (listing a file is an error); folders recurse.
    if (e.type === "dir") await removeTree(session, child);
    else await session.remove(child);
  }
  await session.remove(path);
}

/** Creates `dir` and every missing ancestor (`mkdir` ignores existing folders). */
async function mkdirs(session: RobotSession, dir: string): Promise<void> {
  let acc = "";
  for (const seg of dir.split("/").filter(Boolean)) {
    acc += "/" + seg;
    await session.mkdir(acc);
  }
}

/**
 * Writes resolved `[destination, url]` entries to the robot like XRPWeb's
 * `updateLibraryFromFirmwareManifest`, then stamps `/lib/XRPLib/version.py`.
 * Only the well-known library folders the manifest writes into are deleted; user files,
 * `/lib/xrpcode` and `/boot.py` are never touched. Does not restart.
 * `onProgress` receives 0..100.
 */
export async function installEntries(
  session: RobotSession,
  entries: [string, string][],
  version: string | undefined,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const label = version && version.toUpperCase() !== "TBD" ? version : undefined;
  // XRP local owns /main.py (the start-file launcher, #156): a manifest entry for it is skipped.
  entries = entries.filter(([dest]) => dest !== "/main.py");
  const total = entries.length + (label ? 1 : 0);
  onProgress?.(0);

  for (const dir of WIPE_DIRS) {
    if (entries.some(([dest]) => dest === dir || dest.startsWith(dir + "/"))) await removeTree(session, dir);
  }
  for (const dir of new Set(entries.map(([dest]) => parentOf(dest)))) await mkdirs(session, dir);

  let done = 0;
  for (const [dest, url] of entries) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
    await session.writeFile(dest, new Uint8Array(await res.arrayBuffer()));
    onProgress?.(Math.round((++done / total) * 99));
  }
  if (label) {
    const text = `__version__ = '${label.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'\n`;
    await mkdirs(session, "/lib/XRPLib");
    await session.writeFile("/lib/XRPLib/version.py", new TextEncoder().encode(text));
  }
  onProgress?.(100);
}

/**
 * Updates the robot's library to the newest official one, then restarts it.
 * `reconnect` is Connection's `useConnection().reconnect(robotId)`; without it the robot is
 * reset but not reconnected. Works over Bluetooth too (slow; the UI warns).
 */
export async function installLibrary(
  session: RobotSession,
  onProgress?: (percent: number) => void,
  reconnect?: () => Promise<void>,
): Promise<void> {
  const boardId = boardIdFor(await session.info());
  if (!boardId) throw new RobotError("unknown_board", "Unknown robot board; cannot update the library");
  const project = await resolveBoardProject(boardId);
  await installEntries(session, project.libraryEntries, project.xrplibVersion, onProgress);
  await restart(session, reconnect ?? (async () => {}));
}

/** Soft resets the robot (the transport closes), then reconnects. */
export async function restart(session: RobotSession, reconnect: () => Promise<void>): Promise<void> {
  // The reset closes the link before any output comes back: a failure here is expected.
  await session.exec("import machine; machine.reset()", 2000).catch(() => {});
  await reconnect();
}

/** Reboots into the BOOTSEL drive (the transport closes with `reset`). */
export async function enterBootsel(session: RobotSession): Promise<void> {
  await session.exec("import machine; machine.bootloader()", 2000).catch(() => {});
}
