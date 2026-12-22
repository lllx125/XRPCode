// The scratch folder of a project: test and debug programs that never become robot files (#186).
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ToolError } from "./robots.js";

/** Below the linked project folder. Dot folders are never synced to the robot. */
export const SCRATCH_DIR = ".xrpcode/tmp";

/** Creates the scratch folder, with a `.gitignore` so its files are never committed. */
export async function ensureScratchDir(folder: string): Promise<string> {
  const dir = join(folder, SCRATCH_DIR);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  return dir;
}

/**
 * Reads the program `path` of the scratch folder: a path inside that folder, one that starts at
 * the project folder (`.xrpcode/tmp/x.py`), or an absolute one. Anything outside is refused.
 */
export async function readScratch(folder: string, path: string, maxBytes: number): Promise<string> {
  const dir = await realpath(await ensureScratchDir(folder));
  const normalized = path.replace(/\\/g, "/");
  const file = normalized.startsWith(SCRATCH_DIR + "/") ? resolve(folder, normalized) : resolve(dir, path);
  let real: string;
  try {
    real = await realpath(file); // follows links, so a link cannot lead outside
  } catch {
    throw new ToolError(`${path} does not exist; write it to ${dir} first`);
  }
  const rel = relative(dir, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new ToolError(`run_scratch only runs files in ${dir}`);
  const info = await stat(real);
  if (!info.isFile()) throw new ToolError(`${path} is not a file`);
  if (info.size > maxBytes) throw new ToolError(`${path} is larger than ${maxBytes / 1024} KB`);
  return readFile(real, "utf8");
}
