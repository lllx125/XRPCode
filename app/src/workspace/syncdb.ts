/**
 * `.xrpcode/sync.json` of one workspace: the last-synced hash ("base") of each
 * file and what the last robot scan saw (see `specs/coding-panel.md` ->
 * "app/src/workspace/syncdb.ts").
 */
import { readJsonFile, writeJsonFile } from "../json-file.js";

/** What is remembered about one workspace-relative path. */
export interface SyncEntry {
  /** SHA-256 of the content both sides had at the last sync, `null` if never synced. */
  base: string | null;
  /** Size of that content. */
  size: number | null;
  /**
   * What the last robot scan saw: the SHA-256, `null` (file missing on the robot), or
   * `"size:<n>"` when the file was not hashed because its size already proves it differs
   * from the base (such a marker equals no real hash).
   */
  robotHash: string | null;
  robotSize: number | null;
}

interface SyncFile {
  version: 1;
  robotId: string;
  files: Record<string, SyncEntry>;
  robotScannedAt: number | null;
}

export class SyncDb {
  robotId: string;
  robotScannedAt: number | null = null;
  private files: Record<string, SyncEntry> = {};

  constructor(
    private readonly path: string,
    robotId: string,
  ) {
    this.robotId = robotId;
  }

  /** Reads the file; a missing or corrupt file (moved to `.bad` by `readJsonFile`) gives an empty db. */
  async load(): Promise<void> {
    const data = await readJsonFile<Partial<SyncFile> | null>(this.path, null);
    if (!data || data.version !== 1 || typeof data.files !== "object" || data.files === null) return;
    this.robotId = data.robotId ?? this.robotId;
    this.files = data.files;
    this.robotScannedAt = data.robotScannedAt ?? null;
  }

  async save(): Promise<void> {
    const out: SyncFile = { version: 1, robotId: this.robotId, files: this.files, robotScannedAt: this.robotScannedAt };
    await writeJsonFile(this.path, out);
  }

  get(path: string): SyncEntry | undefined {
    return this.files[path];
  }

  /** All remembered paths. */
  paths(): string[] {
    return Object.keys(this.files);
  }

  private entry(path: string): SyncEntry {
    return (this.files[path] ??= { base: null, size: null, robotHash: null, robotSize: null });
  }

  /** Records the content both sides now share. */
  setBase(path: string, sha: string, size: number): void {
    const e = this.entry(path);
    e.base = sha;
    e.size = size;
  }

  /** Records what the robot has (`null` = file missing there). */
  setRobot(path: string, sha: string | null, size: number | null): void {
    const e = this.entry(path);
    e.robotHash = sha;
    e.robotSize = size;
  }

  forget(path: string): void {
    delete this.files[path];
  }
}
