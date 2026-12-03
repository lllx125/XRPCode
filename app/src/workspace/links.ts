/**
 * Registry of the project folder linked to each robot (see `specs/coding-panel.md` ->
 * "app/src/workspace/links.ts"). Stored in `dataDir()/workspaces.json`, never inside
 * the user's folders. One folder can be linked to several robots.
 */
import { resolve } from "node:path";
import { HttpError } from "../errors.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";

/** Where one robot's files live on the laptop. */
export interface Link {
  /** Absolute path of the linked folder. */
  folder: string;
  /** POSIX path inside `folder` that maps to the robot's `/` (`"."` = the whole folder). */
  syncRoot: string;
  /** True for the default folder `workspacesDir()/<slug>` created by the app. */
  isDefault: boolean;
}

interface LinksFile {
  version: 1;
  links: Record<string, Link>;
}

/**
 * Normalizes a user-typed sync root: trims, `\` -> `/`, drops leading `./` and trailing
 * `/`; empty means `"."`. Absolute paths and `..` segments are rejected with
 * `HttpError(400, "invalid_sync_root")`.
 */
export function normalizeSyncRoot(rel: string): string {
  const bad = () => new HttpError(400, "invalid_sync_root", `Invalid sync root: ${rel}`);
  if (typeof rel !== "string") throw bad();
  const s = rel.trim().replace(/\\/g, "/");
  if (s.startsWith("/") || /^[a-zA-Z]:/.test(s)) throw bad();
  const segments = s.split("/").filter((x) => x !== "" && x !== ".");
  if (segments.includes("..")) throw bad();
  return segments.length === 0 ? "." : segments.join("/");
}

/** Compares two folders: resolved, and case-insensitive where the OS usually is. */
export function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = resolve(p);
    return process.platform === "win32" || process.platform === "darwin" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

export class LinkStore {
  private links: Record<string, Link> = {};

  constructor(private readonly path: string) {}

  /** Reads the registry; a missing or corrupt file gives an empty one. */
  async load(): Promise<void> {
    const data = await readJsonFile<Partial<LinksFile> | null>(this.path, null);
    this.links = data?.version === 1 && data.links && typeof data.links === "object" ? data.links : {};
  }

  get(robotId: string): Link | null {
    return this.links[robotId] ?? null;
  }

  /** Stores (and saves) the link of one robot. */
  async set(robotId: string, link: Link): Promise<void> {
    this.links[robotId] = link;
    const out: LinksFile = { version: 1, links: this.links };
    await writeJsonFile(this.path, out);
  }

  /** Ids of every robot linked to `folder`. */
  robotsFor(folder: string): string[] {
    return Object.entries(this.links)
      .filter(([, l]) => sameFolder(l.folder, folder))
      .map(([id]) => id);
  }

  all(): Record<string, Link> {
    return { ...this.links };
  }
}
