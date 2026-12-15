/**
 * One robot's view of its linked project folder (see `specs/coding-panel.md` ->
 * "app/src/workspace/workspace.ts").
 *
 * The robot's `/` maps to the "sync directory" `join(folder, syncRoot)` (`root` below).
 * Paths in this class are relative to that directory with `/` separators (`lib/foo.py`);
 * the robot path of a file is the same string with a leading `/`. Paths matched by the
 * `IgnoreRules` (dot files, `README.md`, `.xrpignore` patterns...) are not robot files.
 * Nothing is deleted on either side automatically, and a file edited on both sides is a
 * conflict that needs a decision.
 */
import { createHash } from "node:crypto";
import { existsSync, realpathSync, watch as fsWatch, type FSWatcher } from "node:fs";
import { mkdir, readFile, readdir, rename as fsRename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  RobotBusyError,
  RobotError,
  isSystemPath,
  syncState,
  type DirEntry,
  type FileStatus,
  type RobotSession,
  type SyncResult,
  type WorkspaceEvent,
} from "@xrpcode/core";
import { HttpError } from "../errors.js";
import { writeFileAtomic } from "../json-file.js";
import { IGNORE_FILE, IgnoreRules } from "./ignore.js";
import { HASH_BATCH, parseLines, snippetHash, snippetWalk } from "./snippets.js";
import { SyncDb } from "./syncdb.js";
/** A robot scan younger than this is trusted by `upload` (no re-hash of the robot file). */
const FRESH_SCAN_MS = 5_000;
/** `fs.watch` events are batched for this long into one `changed` event. */
const WATCH_BATCH_MS = 200;

const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

/**
 * Turns a client-supplied relative path into an absolute one below `root`.
 * Rejects `..` segments and absolute and drive paths with `HttpError(400, "invalid_path")`. `""` and `"."` mean the root itself.
 */
export function resolveInside(root: string, path: string): { abs: string; rel: string } {
  const bad = () => new HttpError(400, "invalid_path", `Invalid path: ${path}`);
  if (typeof path !== "string" || path.includes("\0")) throw bad();
  if (path.startsWith("/") || path.startsWith("\\") || /^[a-zA-Z]:/.test(path)) throw bad();
  const segments = path.split(/[\\/]+/).filter((s) => s !== "" && s !== ".");
  if (segments.includes("..")) throw bad();
  const rel = segments.join("/");
  const abs = resolve(root, ...segments);
  // Defence in depth: the joined path must still be inside the root.
  if (abs !== resolve(root) && !abs.startsWith(resolve(root) + sep)) throw bad();
  return { abs, rel };
}

export class Workspace {
  /** The sync directory: `join(folder, syncRoot)`, the robot's `/`. */
  readonly root: string;
  private readonly db: SyncDb;
  /** Loaded by `init()`; until then nothing is ignored except the built-ins of an empty rule set. */
  private rules: IgnoreRules;
  /** Local hash cache keyed by relative path, valid while `(mtimeMs, size)` is unchanged. */
  private readonly hashCache = new Map<string, { mtimeMs: number; size: number; hash: string }>();
  private readonly watchers = new Set<FSWatcher>();

  /**
   * @param folder    absolute path of the linked folder (the repo root)
   * @param syncRoot  normalized POSIX path inside `folder` (`"."` = whole folder)
   * @param dbPath    where this robot's sync state is stored (`dataDir()/sync/<robotId>.json`)
   */
  constructor(
    readonly folder: string,
    readonly syncRoot: string,
    readonly robotId: string,
    private readonly getSession: () => RobotSession | null,
    dbPath: string,
  ) {
    this.root = syncRoot === "." ? folder : join(folder, ...syncRoot.split("/"));
    this.db = new SyncDb(dbPath, robotId, folder, syncRoot);
    this.rules = new IgnoreRules(this.root);
  }

  /** Creates the sync directory if missing, loads the sync state and the ignore rules. */
  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    await this.db.load();
    this.rules = await IgnoreRules.load(this.root);
  }

  /** True when `rel` is not a robot file (ignore rules or a robot system path). */
  private skipped(rel: string, isDir: boolean): boolean {
    return this.rules.ignored(rel, isDir) || isSystemPath("/" + rel);
  }

  /** Stops every watcher. */
  close(): void {
    for (const w of this.watchers) w.close();
    this.watchers.clear();
  }

  /** True when the robot is currently connected. */
  get robotConnected(): boolean {
    return this.getSession() !== null;
  }

  // ---------------------------------------------------------------------
  // Local file operations
  // ---------------------------------------------------------------------

  async list(path: string): Promise<DirEntry[]> {
    const { abs, rel } = resolveInside(this.root, path);
    let names;
    try {
      names = await readdir(abs, { withFileTypes: true });
    } catch (e) {
      throw this.fsError(e, path);
    }
    const out: DirEntry[] = [];
    for (const d of names) {
      const isDir = d.isDirectory();
      if (this.rules.ignored(rel ? `${rel}/${d.name}` : d.name, isDir)) continue;
      const size = isDir ? 0 : (await stat(join(abs, d.name))).size;
      out.push({ name: d.name, type: isDir ? "dir" : "file", size });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async read(path: string): Promise<Uint8Array> {
    const { abs } = resolveInside(this.root, path);
    try {
      return await readFile(abs);
    } catch (e) {
      throw this.fsError(e, path);
    }
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    const { abs, rel } = resolveInside(this.root, path);
    if (rel === "") throw new HttpError(400, "invalid_path", "Invalid path");
    await writeFileAtomic(abs, data);
  }

  async rename(src: string, dst: string): Promise<void> {
    const from = resolveInside(this.root, src).abs;
    const to = resolveInside(this.root, dst).abs;
    await mkdir(dirname(to), { recursive: true });
    try {
      await fsRename(from, to);
    } catch (e) {
      throw this.fsError(e, src);
    }
  }

  async remove(path: string): Promise<void> {
    const { abs, rel } = resolveInside(this.root, path);
    if (rel === "") throw new HttpError(400, "invalid_path", "Cannot remove the workspace root");
    await rm(abs, { recursive: true, force: true });
  }

  async mkdir(path: string): Promise<void> {
    await mkdir(resolveInside(this.root, path).abs, { recursive: true });
  }

  /** Maps a Node fs error to an `HttpError` (`ENOENT` -> 404). */
  private fsError(e: unknown, path: string): unknown {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return new HttpError(404, "not_found", `Not found: ${path}`);
    return e;
  }

  // ---------------------------------------------------------------------
  // Sync
  // ---------------------------------------------------------------------

  private requireSession(): RobotSession {
    const s = this.getSession();
    if (!s) throw new HttpError(409, "robot_not_connected", "The robot is not connected");
    return s;
  }

  /** Runs `code` on the robot and returns stdout; a traceback becomes a `RobotError`. */
  private async execOk(session: RobotSession, code: string): Promise<string> {
    const r = await session.exec(code);
    if (r.stderr.trim()) throw new RobotError("exec_failed", r.stderr.trim());
    return r.stdout;
  }

  /** Hashes robot files in batches; returns `path -> hash | null` (`null` = missing). */
  private async hashOnRobot(session: RobotSession, robotPaths: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    for (let i = 0; i < robotPaths.length; i += HASH_BATCH) {
      const batch = robotPaths.slice(i, i + HASH_BATCH);
      for (const [p, h] of parseLines(await this.execOk(session, snippetHash(batch)))) out.set(p, h === "-" ? null : h);
    }
    return out;
  }

  /**
   * One walk of the robot, then hashes only the files that cannot be judged by
   * size alone: those whose robot size equals the base size, and those whose
   * size equals the local copy's size (they might already be identical).
   * Other files get a `size:<n>` marker. Throws `RobotBusyError` while a program runs.
   */
  async scanRobot(): Promise<void> {
    const session = this.requireSession();
    const walked = new Map<string, number>();
    for (const [p, size] of parseLines(await this.execOk(session, snippetWalk()))) {
      if (p.startsWith("/") && !this.skipped(p.slice(1), false)) walked.set(p.slice(1), Number(size));
    }
    // Decide which files need a real hash.
    const toHash: string[] = [];
    const hashed = new Set<string>();
    for (const [rel, size] of walked) {
      const base = this.db.get(rel);
      const local = await this.localInfo(rel);
      if ((base?.base && base.size === size) || (local && local.size === size)) {
        toHash.push(rel);
        hashed.add(rel);
      }
    }
    const hashes = await this.hashOnRobot(session, toHash.map((r) => "/" + r));
    for (const [rel, size] of walked) {
      const h = hashes.get("/" + rel);
      // A hashed file that vanished meanwhile (`null`) counts as missing.
      if (hashed.has(rel) && h === null) this.db.setRobot(rel, null, null);
      else this.db.setRobot(rel, h ?? `size:${size}`, size);
    }
    // Files remembered but not on the robot any more.
    for (const rel of this.db.paths()) {
      if (walked.has(rel)) continue;
      if (this.db.get(rel)?.base) this.db.setRobot(rel, null, null);
      else this.db.forget(rel);
    }
    this.db.robotScannedAt = Date.now();
    await this.db.save();
  }

  /** Size and mtime of a local file, `null` if missing. */
  private async localInfo(rel: string): Promise<{ size: number; mtimeMs: number } | null> {
    try {
      const s = await stat(join(this.root, ...rel.split("/")));
      return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null;
    } catch {
      return null;
    }
  }

  /** SHA-256 of a local file (cached by mtime and size), `null` if missing. */
  private async localHash(rel: string): Promise<string | null> {
    const info = await this.localInfo(rel);
    if (!info) return null;
    const cached = this.hashCache.get(rel);
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.hash;
    const hash = sha256(await readFile(join(this.root, ...rel.split("/"))));
    this.hashCache.set(rel, { ...info, hash });
    return hash;
  }

  /** Every syncable local file (relative paths): no ignored paths or robot system paths. */
  private async localFiles(dir = ""): Promise<string[]> {
    const out: string[] = [];
    for (const d of await readdir(join(this.root, ...(dir ? dir.split("/") : [])), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${d.name}` : d.name;
      if (this.skipped(rel, d.isDirectory())) continue;
      if (d.isDirectory()) out.push(...(await this.localFiles(rel)));
      else if (d.isFile()) out.push(rel);
    }
    return out;
  }

  /**
   * The sync state of every file. `refresh` scans the robot first; otherwise the
   * last scan is used (`unknown` before the first one).
   */
  async status(refresh = false): Promise<FileStatus[]> {
    if (refresh) await this.scanRobot();
    const scanned = this.db.robotScannedAt !== null;
    const names = new Set(await this.localFiles());
    for (const rel of this.db.paths()) if (!this.skipped(rel, false)) names.add(rel);
    const out: FileStatus[] = [];
    for (const rel of [...names].sort()) {
      const entry = this.db.get(rel);
      const info = await this.localInfo(rel);
      const local = info ? await this.localHash(rel) : null;
      const robot = scanned ? (entry?.robotHash ?? null) : undefined;
      if (local === null && robot === null) continue; // gone on both sides
      out.push({
        path: rel,
        state: syncState(local, robot, entry?.base ?? null),
        localSize: info?.size ?? null,
        robotSize: scanned ? (entry?.robotSize ?? null) : null,
      });
    }
    return out;
  }

  /**
   * Copies robot files to the folder. Without `paths`: every `robot_changed` /
   * `robot_only` file; `conflict` files are listed in `conflicts` unless `force`
   * (then they are pulled too: the Sync dialog's "Pull robot -> folder").
   * With `paths` (the user's explicit choice, e.g. "Use robot version") the named
   * files are overwritten whatever their state. Ignored paths are never pulled.
   */
  async pull(paths?: string[], force = false): Promise<SyncResult> {
    const session = this.requireSession();
    if (this.db.robotScannedAt === null) await this.scanRobot();
    const result: SyncResult = { done: [], conflicts: [], errors: {} };
    let targets: string[];
    if (paths) {
      targets = paths.map((p) => resolveInside(this.root, p).rel);
    } else {
      targets = [];
      for (const f of await this.status()) {
        if (f.state === "robot_changed" || f.state === "robot_only") targets.push(f.path);
        else if (f.state === "conflict") (force ? targets : result.conflicts).push(f.path);
      }
    }
    for (const rel of targets) {
      if (this.skipped(rel, false)) {
        result.errors[rel] = "Ignored path (not a robot file)";
        continue;
      }
      try {
        const data = await session.readFile("/" + rel);
        await writeFileAtomic(join(this.root, ...rel.split("/")), data);
        const hash = sha256(data);
        this.db.setBase(rel, hash, data.length);
        this.db.setRobot(rel, hash, data.length);
        result.done.push(rel);
      } catch (e) {
        if (e instanceof RobotBusyError) throw e;
        result.errors[rel] = (e as Error).message;
      }
    }
    await this.db.save();
    return result;
  }

  /**
   * Copies local files to the robot. Without `paths`: every `local_changed` /
   * `local_only` file, plus `conflict` files (listed in `conflicts` unless `force`).
   * Each file is checked against the robot's current copy (a fresh scan is trusted
   * for 5 s, otherwise that one file is re-hashed): if the robot changed it since
   * the last sync and `force` is false, it is reported in `conflicts` instead.
   */
  async upload(paths?: string[], force = false): Promise<SyncResult> {
    const session = this.requireSession();
    if (this.db.robotScannedAt === null) await this.scanRobot();
    const result: SyncResult = { done: [], conflicts: [], errors: {} };
    let targets: string[];
    if (paths) {
      targets = paths.map((p) => resolveInside(this.root, p).rel);
    } else {
      targets = (await this.status())
        .filter((f) => f.state === "local_changed" || f.state === "local_only" || f.state === "conflict")
        .map((f) => f.path);
    }
    for (const rel of targets) {
      if (this.skipped(rel, false)) {
        result.errors[rel] = "Ignored path (not a robot file)";
        continue;
      }
      try {
        const abs = join(this.root, ...rel.split("/"));
        const local = await this.localHash(rel);
        if (local === null) {
          result.errors[rel] = "File not found in the workspace";
          continue;
        }
        const entry = this.db.get(rel);
        const robot = await this.currentRobotHash(session, rel);
        if (robot === local) {
          // Already identical: only remember it as synced.
          this.db.setBase(rel, local, (await stat(abs)).size);
          result.done.push(rel);
          continue;
        }
        if (robot !== null && robot !== (entry?.base ?? null) && !force) {
          result.conflicts.push(rel);
          continue;
        }
        const data = await readFile(abs);
        // Parent folders first (`mkdir` ignores existing ones).
        const parts = rel.split("/").slice(0, -1);
        for (let i = 1; i <= parts.length; i++) await session.mkdir("/" + parts.slice(0, i).join("/"));
        await session.writeFile("/" + rel, data);
        this.db.setBase(rel, local, data.length);
        this.db.setRobot(rel, local, data.length);
        result.done.push(rel);
      } catch (e) {
        if (e instanceof RobotBusyError) throw e;
        result.errors[rel] = (e as Error).message;
      }
    }
    await this.db.save();
    return result;
  }

  /**
   * Deletes files on the robot, but only those whose state is `robot_only` (the user
   * deleted them locally, e.g. by switching Git branches). Other paths land in `errors`.
   * This is the only way the app deletes robot files, and only on an explicit request.
   */
  async deleteOnRobot(paths: string[]): Promise<SyncResult> {
    const session = this.requireSession();
    await this.scanRobot(); // never delete on stale information
    const states = new Map((await this.status()).map((f) => [f.path, f.state]));
    const result: SyncResult = { done: [], conflicts: [], errors: {} };
    for (const p of paths) {
      let rel: string;
      try {
        rel = resolveInside(this.root, p.replace(/^\/+/, "")).rel;
      } catch {
        result.errors[p] = "Invalid path";
        continue;
      }
      if (states.get(rel) !== "robot_only") {
        result.errors[rel] = "not robot_only";
        continue;
      }
      try {
        await session.remove("/" + rel);
        this.db.forget(rel);
        result.done.push(rel);
      } catch (e) {
        if (e instanceof RobotBusyError) throw e;
        result.errors[rel] = (e as Error).message;
      }
    }
    await this.db.save();
    return result;
  }

  /** The robot's current hash of `rel`: from a fresh scan, else one `snippetHash`. `null` = missing. */
  private async currentRobotHash(session: RobotSession, rel: string): Promise<string | null> {
    const scannedAt = this.db.robotScannedAt;
    if (scannedAt !== null && Date.now() - scannedAt < FRESH_SCAN_MS) return this.db.get(rel)?.robotHash ?? null;
    const hash = (await this.hashOnRobot(session, ["/" + rel])).get("/" + rel) ?? null;
    this.db.setRobot(rel, hash, hash === null ? null : (this.db.get(rel)?.robotSize ?? null));
    return hash;
  }

  // ---------------------------------------------------------------------
  // Watching
  // ---------------------------------------------------------------------

  /**
   * Reports local changes (made by an agent, an editor or the browser) as `changed`
   * events: `fs.watch` events are batched for 200 ms; ignored paths are left out. A change
   * to `.xrpignore` reloads the rules and is reported as `changed` with `[]` (everything
   * may have appeared or disappeared).
   * Returns the function that stops watching.
   */
  watch(onEvent: (e: WorkspaceEvent) => void): () => void {
    const pending = new Set<string>();
    let timer: NodeJS.Timeout | null = null;
    let rulesChanged = false;
    const rootNames = new Set([basename(this.root)]);
    try {
      rootNames.add(basename(realpathSync(this.root)));
    } catch {
      // Ignore if root cannot be resolved; `basename(this.root)` still catches it.
    }
    const watcher = fsWatch(this.root, { recursive: true }, (_type, name) => {
      if (!name) return;
      const rel = name.toString().split(sep).join("/");
      if (!rel || rel === ".") return;
      // On macOS (libuv fsevents), events on the watched root folder itself arrive with
      // `filename === basename(root)`. Ignore unless a matching child actually exists.
      if (rootNames.has(rel) && !existsSync(join(this.root, rel))) return;
      if (rel === IGNORE_FILE) rulesChanged = true;
      // The watcher does not say whether `rel` is a directory; checking as a file is
      // enough because a directory-only pattern also hides every file below it.
      else if (this.rules.ignored(rel, false)) return;
      else pending.add(rel);
      timer ??= setTimeout(() => {
        timer = null;
        const reload = rulesChanged;
        rulesChanged = false;
        const paths = reload ? [] : [...pending].sort();
        pending.clear();
        if (reload) void this.rules.reload().then(() => onEvent({ type: "changed", paths }));
        else onEvent({ type: "changed", paths });
      }, WATCH_BATCH_MS);
    });
    this.watchers.add(watcher);
    return () => {
      if (timer) clearTimeout(timer);
      watcher.close();
      this.watchers.delete(watcher);
    };
  }
}
