// Usage: node web/scripts/bump-service-version.mjs <major|minor|patch>
// Bumps robot/lib/xrpcode/VERSION and rewrites robot/SERVICE_HASH
// (run after changing anything under robot/).
import { writeFileSync } from "node:fs";
import { HASH_FILE, VERSION_FILE, hashServiceFiles, readVersion } from "./robot-files.mjs";

const kind = process.argv[2];
if (!["major", "minor", "patch"].includes(kind)) {
  console.error("usage: bump-service-version.mjs <major|minor|patch>");
  process.exit(1);
}
const [maj, min, pat] = readVersion().split(".").map(Number);
const next = kind === "major" ? [maj + 1, 0, 0] : kind === "minor" ? [maj, min + 1, 0] : [maj, min, pat + 1];
writeFileSync(VERSION_FILE, next.join(".") + "\n");
// VERSION is part of the hashed files, so hash after writing it.
writeFileSync(HASH_FILE, hashServiceFiles() + "\n");
console.log(`service version ${next.join(".")}`);
