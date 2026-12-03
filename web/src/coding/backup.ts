// ZIP backup / restore of a robot's files (specs/coding-panel.md -> "backup.ts").
// Replaces XRPWeb's Google Drive backup. Works on any `FileSource`: the robot in
// browser mode, the local workspace mirror in app mode.
import JSZip from "jszip";
import { isSystemPath } from "@xrpcode/core";
import { ancestorsOf, type FileSource } from "./file-source";
import { walk } from "./file-ops";

/** Name of the metadata entry inside every backup (never restored). */
export const BACKUP_META = "xrpcode-backup.json";

export interface BackupMeta {
  slug: string;
  createdAt: string;
  files: number;
  includeSystem: boolean;
}

export type Progress = (done: number, total: number, path: string) => void;

/** `<slug>-backup-YYYYMMDD-HHmmss.zip` (local time). */
export function backupFileName(slug: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${slug}-backup-${stamp}.zip`;
}

/** Zips every file of `source` (paths relative to `/`) plus `xrpcode-backup.json`. */
export async function backupToZip(
  source: FileSource,
  slug: string,
  opts: { includeSystem?: boolean; now?: Date } = {},
  onProgress?: Progress,
): Promise<Blob> {
  const includeSystem = opts.includeSystem ?? false;
  const paths = await walk(source, "/", includeSystem);
  const zip = new JSZip();
  for (const [i, path] of paths.entries()) {
    zip.file(path.slice(1), await source.read(path));
    onProgress?.(i + 1, paths.length, path);
  }
  const meta: BackupMeta = {
    slug,
    createdAt: (opts.now ?? new Date()).toISOString(),
    files: paths.length,
    includeSystem,
  };
  zip.file(BACKUP_META, JSON.stringify(meta, null, 2));
  return zip.generateAsync({ type: "blob" });
}

/** What a restore would write, shown by `RestoreDialog` before anything happens. */
export interface RestorePlan {
  meta: BackupMeta | null;
  /** Absolute robot paths that will be written. */
  paths: string[];
  /** Subset of `paths` that already exist on the source. */
  overwrites: string[];
}

/** Opens the zip and lists its restorable entries (metadata and unwanted system paths skipped). */
export async function planRestore(source: FileSource, zipFile: Blob): Promise<{ plan: RestorePlan; zip: JSZip }> {
  const zip = await JSZip.loadAsync(zipFile);
  const metaEntry = zip.file(BACKUP_META);
  let meta: BackupMeta | null = null;
  if (metaEntry) {
    try {
      meta = JSON.parse(await metaEntry.async("string")) as BackupMeta;
    } catch {
      meta = null; // a damaged metadata entry only loses the "includeSystem" hint
    }
  }
  const includeSystem = meta?.includeSystem ?? false;
  const paths = Object.values(zip.files)
    .filter((f) => !f.dir && f.name !== BACKUP_META)
    .map((f) => "/" + f.name)
    .filter((p) => includeSystem || !isSystemPath(p));
  // One `list` per distinct parent folder tells which files exist already.
  const existing = new Set<string>();
  const parents = new Set(paths.map((p) => p.slice(0, Math.max(p.lastIndexOf("/"), 1))));
  for (const dir of parents) {
    try {
      for (const e of await source.list(dir)) {
        if (e.type === "file") existing.add((dir === "/" ? "" : dir) + "/" + e.name);
      }
    } catch {
      /* folder does not exist yet: nothing to overwrite there */
    }
  }
  return { plan: { meta, paths, overwrites: paths.filter((p) => existing.has(p)) }, zip };
}

/** Writes every planned entry (parents created first). Returns the written paths. */
export async function restoreFromZip(
  source: FileSource,
  zipFile: Blob,
  onProgress?: Progress,
): Promise<string[]> {
  const { plan, zip } = await planRestore(source, zipFile);
  const made = new Set<string>();
  for (const [i, path] of plan.paths.entries()) {
    for (const dir of ancestorsOf(path)) {
      if (made.has(dir)) continue;
      await source.mkdir(dir).catch(() => undefined); // already exists is fine
      made.add(dir);
    }
    await source.write(path, await zip.file(path.slice(1))!.async("uint8array"));
    onProgress?.(i + 1, plan.paths.length, path);
  }
  return plan.paths;
}
