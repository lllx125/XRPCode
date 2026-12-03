// Shared helpers for gen-service-files.mjs and bump-service-version.mjs:
// list the robot service files and hash them (see specs/xrp-local.md).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROBOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "robot");
export const VERSION_FILE = join(ROBOT_DIR, "lib", "xrpcode", "VERSION");
export const HASH_FILE = join(ROBOT_DIR, "SERVICE_HASH");

/** Every file under robot/ except SERVICE_HASH and caches, as robot paths ("/boot.py"), sorted. */
export function listServiceFiles(dir = ROBOT_DIR) {
  const out = [];
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs)) {
      if (name === "__pycache__" || name.endsWith(".pyc")) continue;
      const a = join(abs, name);
      const r = `${rel}/${name}`;
      if (statSync(a).isDirectory()) walk(a, r);
      else if (r !== "/SERVICE_HASH") out.push({ path: r, content: readFileSync(a, "utf8") });
    }
  };
  walk(dir, "");
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}

/** SHA-256 hex over the sorted paths and contents (`path NUL content NUL` each). */
export function hashServiceFiles(files = listServiceFiles()) {
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f.path, "utf8");
    h.update("\0");
    h.update(f.content, "utf8");
    h.update("\0");
  }
  return h.digest("hex");
}

export function readVersion() {
  return readFileSync(VERSION_FILE, "utf8").trim();
}
