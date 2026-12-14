// The robot's control panels (issue #97): every `/panels/<name>.json` is a panel, plus the
// legacy `/control_panel.json`. There is no registry file: the folder is the registry.
// See specs/control-panel.md -> registry.ts.
import { RobotError, utf8Decode, utf8Encode, type RobotSession } from "@xrpcode/core";
import { parseLayout, type PanelLayout } from "./layout";

export const PANELS_DIR = "/panels";
export const LEGACY_PANEL = "/control_panel.json";

/** One panel file of the robot. */
export interface PanelEntry {
  path: string;
  /** The layout's `title`, else the file name without `.json`. */
  title: string;
  /** `null` when the file could not be parsed (then `error` is set). */
  layout: PanelLayout | null;
  error?: string;
  warnings: string[];
}

/** `"none"` (empty panel), `"default"` (built-in gamepad) or the path of a panel file. */
export type Selection = "none" | "default" | string;

/** Old preference "no panel file -> show nothing"; now only a migration hint. */
const OLD_DEFAULT_PREF_KEY = "xrpcode.control.default";
const panelsCacheKey = (robotId: string | null) => "xrpcode.control.panels." + (robotId ?? "");
/** Old single-layout cache (before issue #97). */
const oldLayoutCacheKey = (robotId: string | null) => "xrpcode.control.layout." + (robotId ?? "");
const selectedKey = (robotId: string | null) => "xrpcode.control.selected." + (robotId ?? "");

/** Parses one file's text into a list entry (an unparsable file is still listed, with its error). */
export function entryFromText(path: string, text: string): PanelEntry {
  const fileTitle = path.slice(path.lastIndexOf("/") + 1).replace(/\.json$/i, "");
  const parsed = parseLayout(text);
  if ("error" in parsed) return { path, title: fileTitle, layout: null, error: parsed.error, warnings: [] };
  return { path, title: parsed.layout.title || fileTitle, layout: parsed.layout, warnings: parsed.warnings };
}

/** Case-insensitive by title, then by path. */
function sortEntries(entries: PanelEntry[]): PanelEntry[] {
  return [...entries].sort(
    (a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || a.path.localeCompare(b.path),
  );
}

const isNotFound = (e: unknown) => e instanceof RobotError && e.code === "not_found";

/**
 * Lists and reads the robot's panels: one `listDir` plus one `readFile` per file (minimal robot
 * rule), and the legacy file. Never writes to the robot. Also refreshes the local cache.
 */
export async function loadPanels(session: RobotSession, robotId: string | null = null): Promise<PanelEntry[]> {
  const raw: Array<{ path: string; text: string }> = [];

  let listing: Awaited<ReturnType<RobotSession["listDir"]>> = [];
  try {
    listing = await session.listDir(PANELS_DIR);
  } catch (e) {
    if (!isNotFound(e)) throw e; // no /panels folder yet: no panels
  }
  for (const item of listing) {
    if (item.type !== "file" || !item.name.toLowerCase().endsWith(".json")) continue;
    const path = `${PANELS_DIR}/${item.name}`;
    raw.push({ path, text: utf8Decode(await session.readFile(path)) });
  }

  try {
    raw.push({ path: LEGACY_PANEL, text: utf8Decode(await session.readFile(LEGACY_PANEL)) });
  } catch (e) {
    if (!isNotFound(e)) throw e; // robots without the legacy file are the normal case
  }

  writeCache(robotId, raw);
  return sortEntries(raw.map((f) => entryFromText(f.path, f.text)));
}

function writeCache(robotId: string | null, files: Array<{ path: string; text: string }>): void {
  try {
    localStorage.setItem(panelsCacheKey(robotId), JSON.stringify(files));
  } catch {
    /* the cache is optional */
  }
}

/**
 * The panels of the last successful `loadPanels` (used while a program runs and commands are
 * refused), or `null` when never loaded. A pre-#97 single-layout cache is read once as a
 * one-entry cache for `/control_panel.json`, moved to the new key and removed.
 */
export function cachedPanels(robotId: string | null): PanelEntry[] | null {
  try {
    const text = localStorage.getItem(panelsCacheKey(robotId));
    if (text !== null) {
      const files = JSON.parse(text) as Array<{ path: string; text: string }>;
      return sortEntries(files.map((f) => entryFromText(f.path, f.text)));
    }
    const old = localStorage.getItem(oldLayoutCacheKey(robotId));
    if (old !== null) {
      const files = [{ path: LEGACY_PANEL, text: old }];
      writeCache(robotId, files);
      localStorage.removeItem(oldLayoutCacheKey(robotId));
      return sortEntries(files.map((f) => entryFromText(f.path, f.text)));
    }
  } catch {
    /* unreadable cache: treat as missing */
  }
  return null;
}

export function getSelection(robotId: string | null): Selection | null {
  try {
    return localStorage.getItem(selectedKey(robotId));
  } catch {
    return null;
  }
}

/** Remembers the choice for this robot (and drops the old "default panel" preference). */
export function setSelection(robotId: string | null, sel: Selection): void {
  try {
    localStorage.setItem(selectedKey(robotId), sel);
    localStorage.removeItem(OLD_DEFAULT_PREF_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * The selection to show. A stored panel that is no longer listed (or nothing stored) falls back
 * to the legacy file if listed (old robots keep their panel), else to "none" when the old
 * preference said so, else to "default". "none" and "default" are always valid.
 */
export function resolveSelection(stored: Selection | null, entries: PanelEntry[]): Selection {
  if (stored === "none" || stored === "default") return stored;
  if (stored !== null && entries.some((e) => e.path === stored)) return stored;
  if (entries.some((e) => e.path === LEGACY_PANEL)) return LEGACY_PANEL;
  try {
    if (localStorage.getItem(OLD_DEFAULT_PREF_KEY) === "none") return "none";
  } catch {
    /* ignore */
  }
  return "default";
}

/** `"My Arm Panel!"` -> `/panels/my-arm-panel.json` (lowercase, spaces to `-`, `[a-z0-9_-]` only, 40 chars). */
export function panelPathFor(name: string): string {
  const slug = name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return `${PANELS_DIR}/${slug || "panel"}.json`;
}

/** Thrown by `createPanel` when the file exists; the UI asks "Replace?" and retries with `overwrite`. */
export class PanelExistsError extends Error {
  constructor(public readonly path: string) {
    super(`${path} already exists`);
    this.name = "PanelExistsError";
  }
}

/**
 * Writes `layout` (with `title: name`) as a new panel file and returns its path. Creates the
 * `/panels` folder when needed.
 */
export async function createPanel(
  session: RobotSession,
  name: string,
  layout: PanelLayout,
  opts: { overwrite?: boolean } = {},
): Promise<string> {
  const path = panelPathFor(name);
  await session.mkdir(PANELS_DIR); // no error when it exists
  if (!opts.overwrite) {
    const existing = await session.listDir(PANELS_DIR);
    if (existing.some((e) => `${PANELS_DIR}/${e.name}` === path)) throw new PanelExistsError(path);
  }
  const text = JSON.stringify({ ...layout, title: name }, null, 2) + "\n";
  await session.writeFile(path, utf8Encode(text));
  return path;
}
