// The one place that reads and writes the app's JSON state files.
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Reads and parses a JSON file. A missing file yields `fallback`; an invalid
 * file is moved to `<path>.bad` (replacing an older one) so the user's data is
 * not lost, and `fallback` is returned.
 */
export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    await rm(`${path}.bad`, { force: true });
    await rename(path, `${path}.bad`);
    return fallback;
  }
}

/**
 * Writes `data` so that `path` is never left half-written: write a temp file,
 * flush it to disk, then rename it over the target (atomic on one volume).
 */
export async function writeFileAtomic(path: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  const handle = await open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** Atomically writes `value` as pretty-printed JSON. */
export async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await writeFileAtomic(path, JSON.stringify(value, null, 2));
}
