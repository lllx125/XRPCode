/**
 * Owns the workspace folders of all robots (see `specs/coding-panel.md` ->
 * "app/src/workspace/manager.ts").
 */
import { mkdir, readdir, rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { defaultName, formatSlug, type RobotSession, type RobotSummary } from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { readJsonFile } from "../json-file.js";
import { META_DIR, Workspace } from "./workspace.js";

/** The part of Connection's `ConnectionManager` the workspaces use. */
export interface ConnectionsLike {
  session(robotId: string): RobotSession | null;
  summaries(): RobotSummary[];
  onSession(cb: (robotId: string, session: RobotSession) => void): () => void;
}

export class WorkspaceManager {
  private readonly cache = new Map<string, Workspace>();
  /** Per-robot lock so two requests never create or rename the same folder at once. */
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Initial pulls started by `onSession`, awaited by `idle()`. */
  private readonly pulls = new Set<Promise<void>>();
  private readonly offSession: () => void;

  constructor(
    private readonly connections: ConnectionsLike,
    private readonly root: string,
  ) {
    // First connect of a robot without a workspace: create it and pull the robot's files.
    this.offSession = connections.onSession((robotId) => {
      const job = this.initialPull(robotId).catch(() => undefined);
      this.pulls.add(job);
      void job.finally(() => this.pulls.delete(job));
    });
  }

  /** The robot's workspace (created on first use). Unknown robot -> `HttpError(404, "unknown_robot")`. */
  workspace(robotId: string): Promise<Workspace> {
    return this.serialized(robotId, () => this.resolve(robotId));
  }

  /** Absolute path of the robot's workspace folder. */
  async path(robotId: string): Promise<string> {
    return (await this.workspace(robotId)).root;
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

  /** Initial pull: only when no folder for this robot exists yet. */
  private async initialPull(robotId: string): Promise<void> {
    const existed = await this.serialized(robotId, async () => (await this.findFolder(robotId)) !== null);
    if (existed) return;
    const ws = await this.workspace(robotId);
    await ws.pull();
  }

  /** Looks for the folder whose `.xrpcode/sync.json` names `robotId`. */
  private async findFolder(robotId: string): Promise<string | null> {
    let names: string[];
    try {
      names = (await readdir(this.root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return null;
    }
    for (const name of names) {
      const db = await readJsonFile<{ robotId?: string } | null>(join(this.root, name, META_DIR, "sync.json"), null);
      if (db?.robotId === robotId) return join(this.root, name);
    }
    return null;
  }

  private async resolve(robotId: string): Promise<Workspace> {
    const summary = this.connections.summaries().find((s) => s.id === robotId);
    if (!summary) throw new HttpError(404, "unknown_robot", `Unknown robot: ${robotId}`);
    const shortId = summary.shortId ?? robotId.slice(-5);
    const slug = formatSlug(summary.name ?? defaultName(shortId), shortId);
    const wanted = join(this.root, slug);

    let ws = this.cache.get(robotId);
    const existing = ws?.root ?? (await this.findFolder(robotId));
    let folder = existing ?? wanted;

    // A renamed robot keeps its folder; it is renamed too unless that name is taken.
    if (existing && basename(existing) !== slug && !(await this.exists(wanted))) {
      ws?.close();
      ws = undefined;
      await rename(existing, wanted);
      folder = wanted;
    }
    if (!ws || ws.root !== folder) {
      ws = new Workspace(folder, robotId, () => this.connections.session(robotId));
      await mkdir(dirname(folder), { recursive: true });
      await ws.init();
      this.cache.set(robotId, ws);
    }
    return ws;
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await readdir(path);
      return true;
    } catch {
      return false;
    }
  }
}
