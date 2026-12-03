/**
 * Installs and removes the robot Wi-Fi service (specs/xrp-local.md ->
 * "web/src/xrp-local/install.ts"). Works over any `RobotSession`.
 */
import { RobotError, utf8Encode, type RobotSession } from "@xrpcode/core";
import { SERVICE_FILES, SERVICE_VERSION } from "./service-files";

// Digital Twin and Robot setup import the version from here.
export { SERVICE_FILES, SERVICE_VERSION };

const BOOT = "/boot.py";
const VERSION_PATH = "/lib/xrpcode/VERSION";
const SERVICE_DIR = "/lib/xrpcode";
const USER_BOOT = "/lib/xrpcode/user_boot.py";
/** Marker comment inside our `/boot.py`; tells it apart from the user's own. */
const BOOT_MARKER = "xrpcode-boot";

const decoder = new TextDecoder();

/** Reads a text file; `null` when it does not exist. */
async function readTextOrNull(session: RobotSession, path: string): Promise<string | null> {
  try {
    return decoder.decode(await session.readFile(path));
  } catch (e) {
    if (e instanceof RobotError && e.code === "not_found") return null;
    throw e;
  }
}

/**
 * Uploads the service files. `/boot.py` and `VERSION` go last (in that
 * order) so an interrupted install still reads as outdated and is redone.
 * `onProgress` counts bytes over all files.
 */
export async function installServiceFiles(
  session: RobotSession,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  await session.mkdir("/lib");
  await session.mkdir(SERVICE_DIR);

  // Keep the user's own boot.py: the service's boot.py chains to user_boot.py.
  const boot = await readTextOrNull(session, BOOT);
  if (boot !== null && !boot.includes(BOOT_MARKER)) {
    const existing = await session.listDir(SERVICE_DIR);
    if (!existing.some((e) => e.name === "user_boot.py")) await session.rename(BOOT, USER_BOOT);
  }

  const last = new Set([BOOT, VERSION_PATH]);
  const ordered = [
    ...SERVICE_FILES.filter((f) => !last.has(f.path)),
    ...[BOOT, VERSION_PATH].map((p) => SERVICE_FILES.find((f) => f.path === p)).filter((f) => f !== undefined),
  ];
  const encoded = ordered.map((f) => ({ path: f.path, data: utf8Encode(f.content) }));
  const total = encoded.reduce((n, f) => n + f.data.length, 0);

  let done = 0;
  onProgress?.(0, total);
  for (const f of encoded) {
    // Subdirectories (e.g. /lib/xrpcode/...) only exist at depth one today,
    // but create any parent so new robot/ layouts keep working.
    const parent = f.path.slice(0, f.path.lastIndexOf("/"));
    if (parent && parent !== "/lib" && parent !== SERVICE_DIR) await session.mkdir(parent);
    const base = done;
    await session.writeFile(f.path, f.data, (d) => onProgress?.(base + d, total));
    done += f.data.length;
    onProgress?.(done, total);
  }
}

/** Removes the service; restores the user's boot.py. Keeps config.json and twin.json. */
export async function uninstallServiceFiles(session: RobotSession): Promise<void> {
  // VERSION first: a half-done uninstall then reads as "not installed".
  const entries = await session.listDir(SERVICE_DIR).catch((e: unknown) => {
    if (e instanceof RobotError && e.code === "not_found") return [];
    throw e;
  });
  if (entries.some((e) => e.name === "VERSION")) await session.remove(VERSION_PATH);

  const boot = await readTextOrNull(session, BOOT);
  if (boot !== null && boot.includes(BOOT_MARKER)) await session.remove(BOOT);
  if (entries.some((e) => e.name === "user_boot.py") && (await readTextOrNull(session, BOOT)) === null) {
    await session.rename(USER_BOOT, BOOT);
  }

  for (const e of entries) {
    if (e.name.endsWith(".py") && e.name !== "user_boot.py") await session.remove(`${SERVICE_DIR}/${e.name}`);
  }
}
