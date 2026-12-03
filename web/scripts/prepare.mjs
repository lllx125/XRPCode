// Runs every generator before `dev`, `build` and `test` (specs/site.md -> web/scripts/prepare.mjs).
// Each generator is a child `node` process; the first failure stops the run and names the script.
// `--offline` is passed to every generator (use cached downloads only).
// XRPCODE_PREPARE_DIR points at another folder of scripts (used by tests with stubs).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Generators in the order they must run. */
export const GENERATORS = [
  "vendor-xrpweb.mjs",
  "prepare-docs.mjs",
  "fetch-xrp-firmware.mjs",
  "gen-firmware-manifests.mjs",
  "gen-service-files.mjs",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.XRPCODE_PREPARE_DIR ?? here;
// `pnpm prepare-assets -- --offline` may leave a literal "--"; ignore it.
const passThrough = process.argv.slice(2).filter((a) => a !== "--");

for (const name of GENERATORS) {
  const result = spawnSync(process.execPath, [path.join(dir, name), ...passThrough], {
    stdio: "inherit",
    // Generators resolve their paths relative to web/.
    cwd: path.resolve(here, ".."),
  });
  if (result.status !== 0) {
    console.error(`prepare: ${name} failed (exit ${result.status ?? result.signal})`);
    process.exit(result.status || 1);
  }
}
