// Drivers catalog and installer (specs/coding-panel.md -> "drivers.ts"); port of
// XRPWeb `driver-installs.tsx`.
import type { RobotSession } from "@xrpcode/core";
import { xrpwebAssetUrl } from "./xrpweb-url";
import { ancestorsOf } from "./file-source";
import { pluginManagerFor, type PluginEntry } from "./blockly/plugins";

export interface Driver {
  friendlyName: string;
  /** File (`qwiic_bme280.py`) or folder (`qwiic_i2c`) name inside `/lib`. */
  name: string;
  manufacturer: string;
  version: string;
  docUrl: string;
  /** Package JSON, relative to `/xrpweb/`. */
  url: string;
}

/** Shape of a driver's `package.json`. */
interface DriverPackage {
  urls?: [string, string][];
  deps?: [string, string][];
  blocks?: PluginEntry[];
  version?: string;
}

const PLUGINS_JSON = "/lib/plugins/plugins.json";
const enc = new TextEncoder();

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(xrpwebAssetUrl(url));
  if (!res.ok) throw new Error(`Could not download ${url} (${res.status})`);
  return res;
}

export async function loadCatalog(): Promise<Driver[]> {
  const json = (await (await fetchOk("drivers/drivers.json")).json()) as { drivers: Driver[] };
  return json.drivers;
}

/** Names present in `/lib` (one `listDir`); a driver is installed when its `name` is there. */
export async function installedDrivers(session: RobotSession): Promise<Set<string>> {
  try {
    return new Set((await session.listDir("/lib")).map((e) => e.name));
  } catch {
    return new Set(); // no /lib yet
  }
}

/** Creates every missing ancestor folder of `path`. */
async function ensureParents(session: RobotSession, path: string, made: Set<string>): Promise<void> {
  for (const dir of ancestorsOf(path)) {
    if (made.has(dir)) continue;
    await session.mkdir(dir).catch(() => undefined);
    made.add(dir);
  }
}

/** Appends `blocks` entries to `/lib/plugins/plugins.json`, skipping known `blocks_url`s. */
async function registerPlugins(session: RobotSession, blocks: PluginEntry[], made: Set<string>): Promise<void> {
  let current: { plugins: PluginEntry[] } = { plugins: [] };
  try {
    current = JSON.parse(new TextDecoder().decode(await session.readFile(PLUGINS_JSON)));
    current.plugins ??= [];
  } catch {
    /* missing or unreadable: start a new file */
  }
  let changed = false;
  for (const b of blocks) {
    if (!current.plugins.some((p) => p.blocks_url === b.blocks_url)) {
      current.plugins.push(b);
      changed = true;
    }
  }
  if (!changed) return;
  await ensureParents(session, PLUGINS_JSON, made);
  await session.writeFile(PLUGINS_JSON, enc.encode(JSON.stringify(current, null, 2)));
}

/**
 * Installs the package at `packageUrl`: its files, then missing dependencies
 * (recursively), then its block plugins. `installed` is updated as names get installed.
 */
export async function installDriver(
  session: RobotSession,
  packageUrl: string,
  installed: Set<string>,
  onProgress: (message: string) => void = () => undefined,
  made: Set<string> = new Set(),
): Promise<void> {
  const pkg = (await (await fetchOk(packageUrl)).json()) as DriverPackage;
  for (const [dest, src] of pkg.urls ?? []) {
    onProgress(`Installing ${dest}`);
    const data = new Uint8Array(await (await fetchOk(src)).arrayBuffer());
    const path = "/lib/" + dest;
    await ensureParents(session, path, made);
    await session.writeFile(path, data);
  }
  for (const [name, depUrl] of pkg.deps ?? []) {
    if (installed.has(name)) continue;
    // A name without ".py" is a package folder: create it before its files.
    if (!name.endsWith(".py")) await session.mkdir("/lib/" + name).catch(() => undefined);
    await installDriver(session, depUrl, installed, onProgress, made);
    installed.add(name);
  }
  if (pkg.blocks?.length) {
    onProgress("Registering blocks");
    await registerPlugins(session, pkg.blocks, made);
    await pluginManagerFor(session).check(session, await session.info());
  }
}
