// Stages the latest official Open-STEM/XRP_Firmware release (specs/robot-setup.md ->
// "Release content (build)"). Same pipeline as XRPWeb's deploy.yml, so the website
// always ships the newest official XRPLib and MicroPython.
//
//   node scripts/fetch-xrp-firmware.mjs [--offline] [--web-dir <dir>]
//
// * Asks the GitHub API for `releases/latest`; the tag is recorded in
//   <web>/public/firmware-loader/RELEASE. When that tag is already staged nothing is
//   downloaded. `--offline` never touches the network (a missing release only warns).
// * Extracts the release tarball's `boards/` folder into
//   <web>/public/firmware-loader/boards/ (git-ignored).
// * Once, copies XRPWeb's `index.json`, `wizard-assets.json` and `images/` from the cached
//   XRPWeb tarball (see vendor-xrpweb.mjs) into <web>/public/firmware-loader/ (committed).
//
// `fetchFirmware()` is exported so tests can drive it with a mocked `fetch`.
import { spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const RELEASE_API = "https://api.github.com/repos/Open-STEM/XRP_Firmware/releases/latest";

/** Copies XRPWeb's committed loader files from its cached tarball when they are missing. */
function ensureXrpwebFiles(webDir, fwRoot, log) {
  const needed = ["index.json", "wizard-assets.json", "images"];
  if (needed.every((n) => existsSync(path.join(fwRoot, n)))) return;
  const pinFile = path.join(webDir, "xrpweb.json");
  if (!existsSync(pinFile)) {
    log(`fetch-xrp-firmware: warning: ${needed.join(", ")} missing and there is no ${pinFile}`);
    return;
  }
  const pin = JSON.parse(readFileSync(pinFile, "utf8"));
  const tarball = path.join(webDir, ".cache", `xrpweb-${pin.commit}.tar.gz`);
  if (!existsSync(tarball)) {
    log(`fetch-xrp-firmware: warning: ${needed.join(", ")} missing and ${tarball} is not cached (run vendor-xrpweb first)`);
    return;
  }
  const tmp = mkdtempSync(path.join(os.tmpdir(), "xrpweb-fw-"));
  try {
    const r = spawnSync("tar", ["-xzf", tarball, "-C", tmp, "--strip-components=1"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`tar failed extracting ${tarball}`);
    for (const n of needed) cpSync(path.join(tmp, "public/firmware-loader", n), path.join(fwRoot, n), { recursive: true });
    log("fetch-xrp-firmware: copied XRPWeb index.json, wizard-assets.json and images/");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * @param {{webDir: string, offline?: boolean, fetchFn?: typeof fetch, log?: (m: string) => void}} opts
 * @returns {Promise<"skipped" | "staged" | "offline-missing">}
 */
export async function fetchFirmware({ webDir, offline = false, fetchFn = fetch, log = console.log }) {
  const fwRoot = path.join(webDir, "public/firmware-loader");
  const releaseFile = path.join(fwRoot, "RELEASE");
  mkdirSync(fwRoot, { recursive: true });
  ensureXrpwebFiles(webDir, fwRoot, log);

  const staged = existsSync(releaseFile) && existsSync(path.join(fwRoot, "boards"))
    ? readFileSync(releaseFile, "utf8").trim() : null;
  if (offline) {
    if (staged) { log(`fetch-xrp-firmware: offline, keeping ${staged}`); return "skipped"; }
    log("fetch-xrp-firmware: warning: offline and no XRP_Firmware release staged; firmware updates are unavailable");
    return "offline-missing";
  }

  // GITHUB_TOKEN (when set) only raises the API rate limit; it is never printed.
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "xrpcode-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  let release;
  try {
    const res = await fetchFn(RELEASE_API, { headers });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    release = await res.json();
  } catch (e) {
    // A network or rate-limit problem must not break a build that already has a release.
    if (staged) { log(`fetch-xrp-firmware: cannot reach GitHub (${e.message}); keeping ${staged}`); return "skipped"; }
    throw new Error(`cannot read ${RELEASE_API}: ${e.message}`, { cause: e });
  }
  const tag = release.tag_name;
  if (!tag || !release.tarball_url) throw new Error("release JSON has no tag_name / tarball_url");
  if (staged === tag) { log(`fetch-xrp-firmware: up to date (${tag})`); return "skipped"; }

  log(`fetch-xrp-firmware: downloading XRP_Firmware ${tag}`);
  const res = await fetchFn(release.tarball_url, { headers });
  if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "xrp-firmware-"));
  try {
    const tarball = path.join(tmp, "release.tar.gz");
    writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
    const out = path.join(tmp, "src");
    mkdirSync(out);
    // GNU tar and bsdtar both accept this form; the archive has one top-level folder.
    const r = spawnSync("tar", ["-xzf", tarball, "-C", out, "--strip-components=1"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("tar failed extracting the release");
    if (!existsSync(path.join(out, "boards"))) throw new Error("the release has no boards/ folder");
    rmSync(path.join(fwRoot, "boards"), { recursive: true, force: true });
    cpSync(path.join(out, "boards"), path.join(fwRoot, "boards"), { recursive: true });
    // RELEASE is written last, so an interrupted run is retried next time.
    writeFileSync(releaseFile, tag + "\n");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  log(`fetch-xrp-firmware: staged ${tag}`);
  return "staged";
}

// Run as a script (not when imported by a test).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dirFlag = args.indexOf("--web-dir");
  const webDir = path.resolve(dirFlag >= 0 ? args[dirFlag + 1] : path.join(here, ".."));
  fetchFirmware({ webDir, offline: args.includes("--offline") }).catch((e) => {
    console.error(`fetch-xrp-firmware: ${e.message}`);
    process.exit(1);
  });
}
