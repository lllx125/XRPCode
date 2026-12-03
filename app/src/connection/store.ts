/**
 * The app's list of robots it has seen (`<data dir>/robots.json`), so robots
 * can be listed, found on Wi-Fi by their last IP, and matched by short id
 * (see `specs/connection.md` → "app/src/connection/store.ts").
 */

import type { TransportKind } from "@xrpcode/core";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { dataDir } from "../paths.js";

export interface KnownRobot {
  /** `machine.unique_id()` as lowercase hex. */
  id: string;
  shortId: string;
  name: string;
  model: string;
  /** Last Wi-Fi address (IP, or `<name>.local`), probed by Discovery. */
  lastIp: string | null;
  lastTransport: TransportKind | null;
  /** `Date.now()` of the last connection. */
  lastSeen: number;
  /** Bluetooth address of the last Bluetooth connection. */
  bleAddress: string | null;
}

export class KnownRobotStore {
  readonly path: string;
  /** Cached contents, keyed by robot id (empty until `load()` resolved). */
  private robots = new Map<string, KnownRobot>();
  /** The one read of the file; later `load()` calls reuse it. */
  private loading: Promise<Map<string, KnownRobot>> | null = null;
  /** Tail of the write queue, so two writes never race on the temp file. */
  private writeTail: Promise<void> = Promise.resolve();

  constructor(path = dataDir() + "/robots.json") {
    this.path = path;
  }

  /**
   * Reads the file once (missing → empty; corrupt → renamed to `.bad` by
   * `readJsonFile`, empty) and caches it.
   */
  load(): Promise<Map<string, KnownRobot>> {
    this.loading ??= (async () => {
      const list = await readJsonFile<unknown>(this.path, []);
      const map = new Map<string, KnownRobot>();
      if (Array.isArray(list)) {
        for (const r of list as KnownRobot[]) {
          if (r && typeof r.id === "string") map.set(r.id, r);
        }
      }
      // Keep entries upserted before the read finished (they are newer).
      for (const [id, r] of this.robots) map.set(id, r);
      this.robots = map;
      return map;
    })();
    return this.loading;
  }

  get(id: string): KnownRobot | null {
    return this.robots.get(id) ?? null;
  }

  all(): KnownRobot[] {
    return [...this.robots.values()];
  }

  byShortId(shortId: string): KnownRobot[] {
    return this.all().filter((r) => r.shortId === shortId);
  }

  /** Adds or replaces a robot and saves the file. */
  async upsert(robot: KnownRobot): Promise<void> {
    await this.load();
    this.robots.set(robot.id, { ...robot });
    await this.save();
  }

  async remove(id: string): Promise<void> {
    await this.load();
    if (!this.robots.delete(id)) return;
    await this.save();
  }

  /** Queues an atomic write of the current contents. */
  private save(): Promise<void> {
    const result = this.writeTail.then(() => writeJsonFile(this.path, this.all()));
    this.writeTail = result.catch(() => undefined);
    return result;
  }
}
