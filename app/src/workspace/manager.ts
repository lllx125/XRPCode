/**
 * Owns the link between each robot and its project folder, and the `Workspace` objects
 * (see `specs/coding-panel.md` -> "app/src/workspace/manager.ts").
 *
 * - Links are stored in `<data>/workspaces.json` (`LinkStore`); sync states in
 *   `<data>/sync/<robotId>.json`. Nothing is written inside the user's folders.
 * - A robot with no link gets a default folder `<root>/<slug>` on first use.
 * - Linking another folder never syncs anything by itself.
 */
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { defaultName, formatSlug, type RobotSession, type RobotSummary, type WorkspaceInfo } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { dataDir } from "../paths.js";
import { LinkStore, normalizeSyncRoot, sameFolder, type Link } from "./links.js";
import { Workspace } from "./workspace.js";

/** The part of Connection's `ConnectionManager` the workspaces use. */
export interface ConnectionsLike {
  session(robotId: string): RobotSession | null;
  summaries(): RobotSummary[];
  onSession(cb: (robotId: string, session: RobotSession) => void): () => void;
}

/** Called when a robot is linked to another folder (the events route re-attaches its watcher). */
export type LinkedListener = (info: WorkspaceInfo, ws: Workspace) => void;

export class WorkspaceManager {
  private readonly cache = new Map<string, Workspace>();
  /** Per-robot lock so two requests never create or relink the same robot at once. */
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Initial pulls started by `onSession`, awaited by `idle()`. */
  private readonly pulls = new Set<Promise<void>>();
  private readonly listeners = new Map<string, Set<LinkedListener>>();
  private readonly offSession: () => void;
  private readonly links: LinkStore;
  private linksLoaded: Promise<void> | null = null;

  /**
   * @param root  parent of the default folders (`workspacesDir()`)
   * @param data  folder holding `workspaces.json` and `sync/` (`dataDir()`)
   */
  constructor(
    private readonly connections: ConnectionsLike,
    private readonly root: string,
    private readonly data: string = dataDir(),
  ) {
    this.links = new LinkStore(join(data, "workspaces.json"));
    // First connect of a robot without a link: create its default folder and pull the robot's files.
    this.offSession = connections.onSession((robotId) => {
      const job = this.initialPull(robotId).catch(() => undefined);
      this.pulls.add(job);
      void job.finally(() => this.pulls.delete(job));
    });
  }

  /** The robot's workspace (default folder created on first use). Unknown robot -> `HttpError(404, "unknown_robot")`. */
  workspace(robotId: string): Promise<Workspace> {
    return this.serialized(robotId, () => this.resolve(robotId));
  }

  /** Absolute path of the robot's linked folder (the repo root; the agents' working directory). */
  async path(robotId: string): Promise<string> {
    return (await this.workspace(robotId)).folder;
  }

  /** Absolute path of the sync directory (`join(folder, syncRoot)`). */
  async syncDir(robotId: string): Promise<string> {
    return (await this.workspace(robotId)).root;
  }

  async info(robotId: string): Promise<WorkspaceInfo> {
    return this.infoOf(robotId, await this.workspace(robotId));
  }

  /**
   * Links the robot to `folder` (absolute). A missing folder is `not_found` unless
   * `create`; a file is `not_a_directory`. The old sync state is deleted and nothing is
   * synced: the user decides in the Sync dialog.
   */
  link(robotId: string, opts: { folder: string; syncRoot?: string; create?: boolean }): Promise<WorkspaceInfo> {
    return this.serialized(robotId, async () => {
      const summary = this.summary(robotId);
      if (typeof opts.folder !== "string" || !isAbsolute(opts.folder)) {
        throw new HttpError(400, "invalid_path", "The folder must be an absolute path");
      }
      const folder = resolve(opts.folder);
      const syncRoot = normalizeSyncRoot(opts.syncRoot ?? ".");
      await this.checkFolder(folder, opts.create === true);

      this.cache.get(robotId)?.close();
      this.cache.delete(robotId);
      await rm(this.dbPath(robotId), { force: true });
      await this.loadLinks();
      const isDefault = sameFolder(folder, join(this.root, this.slug(summary)));
      await this.links.set(robotId, { folder, syncRoot, isDefault });

      const ws = await this.open(robotId, { folder, syncRoot, isDefault });
      const info = this.infoOf(robotId, ws);
      for (const cb of this.listeners.get(robotId) ?? []) cb(info, ws);
      return info;
    });
  }

  /** Subscribes to relinks of one robot. Returns the unsubscribe function. */
  onLinked(robotId: string, cb: LinkedListener): () => void {
    let set = this.listeners.get(robotId);
    if (!set) this.listeners.set(robotId, (set = new Set()));
    set.add(cb);
    return () => set.delete(cb);
  }

  /** Resolves when every initial pull started so far has finished (used by tests). */
  async idle(): Promise<void> {
    while (this.pulls.size > 0) await Promise.all([...this.pulls]);
  }

  /** Stops every watcher and the `onSession` subscription (called by App shell's `stop()`). */
  close(): void {
    this.offSession();
    for (const w of this.cache.values()) w.close();
    this.cache.clear();
  }

  // ---------------------------------------------------------------------

  private serialized<T>(robotId: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(robotId) ?? Promise.resolve()).then(fn, fn);
    this.locks.set(robotId, run.catch(() => undefined));
    return run;
  }

  private loadLinks(): Promise<void> {
    return (this.linksLoaded ??= this.links.load());
  }

  private dbPath(robotId: string): string {
    // Robot ids are hex/alphanumeric; anything else is replaced so the name is a safe file name.
    return join(this.data, "sync", `${robotId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
  }

  private summary(robotId: string): RobotSummary {
    const summary = this.connections.summaries().find((s) => s.id === robotId);
    if (!summary) throw new HttpError(404, "unknown_robot", `Unknown robot: ${robotId}`);
    return summary;
  }

  private slug(summary: RobotSummary): string {
    const shortId = summary.shortId ?? (summary.id ?? "").slice(-5);
    return formatSlug(summary.name ?? defaultName(shortId), shortId);
  }

  private infoOf(robotId: string, ws: Workspace): WorkspaceInfo {
    return {
      path: ws.folder,
      syncRoot: ws.syncRoot,
      isDefault: this.links.get(robotId)?.isDefault ?? false,
      robotConnected: ws.robotConnected,
      sharedWith: this.links.robotsFor(ws.folder).filter((id) => id !== robotId),
    };
  }

  /** Initial pull: only when the robot has no link yet (a brand-new default folder). */
  private async initialPull(robotId: string): Promise<void> {
    const linked = await this.serialized(robotId, async () => {
      await this.loadLinks();
      return this.links.get(robotId) !== null;
    });
    if (linked) return;
    const ws = await this.workspace(robotId);
    await ws.pull();
  }

  private async resolve(robotId: string): Promise<Workspace> {
    const summary = this.summary(robotId);
    const cached = this.cache.get(robotId);
    if (cached) return cached;
    await this.loadLinks();
    let link = this.links.get(robotId);
    if (!link) {
      link = { folder: await this.defaultFolder(robotId, summary), syncRoot: ".", isDefault: true };
      await this.links.set(robotId, link);
    }
    return this.open(robotId, link);
  }

  private async open(robotId: string, link: Link): Promise<Workspace> {
    const ws = new Workspace(link.folder, link.syncRoot, robotId, () => this.connections.session(robotId), this.dbPath(robotId));
    await ws.init();
    this.cache.set(robotId, ws);
    return ws;
  }

  /**
   * `root/<slug>`, or `<slug>-2`, `-3`... when that folder is linked to another robot or
   * already holds files (the initial pull must never mix two robots' files).
   */
  private async defaultFolder(robotId: string, summary: RobotSummary): Promise<string> {
    const slug = this.slug(summary);
    for (let n = 1; ; n++) {
      const folder = join(this.root, n === 1 ? slug : `${slug}-${n}`);
      const taken = this.links.robotsFor(folder).some((id) => id !== robotId);
      if (!taken && (await this.emptyOrMissing(folder))) return folder;
    }
  }

  private async emptyOrMissing(folder: string): Promise<boolean> {
    try {
      return (await readdir(folder)).length === 0;
    } catch {
      return true;
    }
  }

  private async checkFolder(folder: string, create: boolean): Promise<void> {
    let s;
    try {
      s = await stat(folder);
    } catch {
      if (!create) throw new HttpError(404, "not_found", `Folder not found: ${folder}`);
      await mkdir(folder, { recursive: true });
      return;
    }
    if (!s.isDirectory()) throw new HttpError(400, "not_a_directory", `Not a folder: ${folder}`);
  }
}
