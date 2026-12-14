// Vendors the reusable parts of Open-STEM/XRPWeb (GPL-3.0) at the commit pinned in
// web/xrpweb.json (specs/coding-panel.md -> "web/scripts/vendor-xrpweb.mjs").
//
//   node scripts/vendor-xrpweb.mjs [--offline] [--web-dir <dir>]
//
// * Downloads the commit's tarball once into <web>/.cache/ (reused afterwards;
//   --offline fails instead of downloading).
// * Copies the listed files into <web>/src/vendor/xrpweb/ and <web>/public/xrpweb/,
//   rewriting two import aliases in the .ts/.js files and adding a header line.
// * Skips all work when <web>/src/vendor/xrpweb/SOURCE already names the pinned commit
//   and every output file exists.
import { spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// --- command line -----------------------------------------------------------
const args = process.argv.slice(2);
const offline = args.includes("--offline");
const dirFlag = args.indexOf("--web-dir");
const webDir = path.resolve(dirFlag >= 0 ? args[dirFlag + 1] : path.join(here, ".."));

// --- what to vendor ----------------------------------------------------------
// `from` is relative to the XRPWeb repo root, `to` relative to <web>.
// `transform: true` = source file: rewrite aliases and add the header.
const FILES = [
  ...["xrp_blocks.js", "xrp_blocks_python.js", "xrp_blockly_configs.ts"].map((f) => ({
    from: `src/components/blockly/${f}`, to: `src/vendor/xrpweb/blockly/${f}`, transform: true,
  })),
  ...["blockly-locales.ts", "blockly-global.ts"].map((f) => ({
    from: `src/utils/${f}`, to: `src/vendor/xrpweb/blockly/${f}`, transform: true,
  })),
  // Translations (consumed by Site's i18n.ts); JSON cannot carry a header.
  ...["en/en", "en/blockly", "es/es", "es/blockly"].map((f) => ({
    from: `src/utils/i18n/locales/${f}.json`, to: `src/vendor/xrpweb/locales/${f}.json`, transform: false,
  })),
];
// Whole trees / single assets copied unchanged into public/xrpweb/.
const ASSETS = ["stdlib-source-with-typeshed-pyi.zip", "plugins", "drivers"];

// Import rewrites. `expect` lists the files that must contain the pattern; the script
// fails when one does not, so an XRPWeb update that moves things is noticed.
const REWRITES = [
  { pattern: /(['"])@components\/blockly\/([\w.-]+)\1/g, replace: (_m, q, x) => `${q}./${x}${q}`,
    expect: ["xrp_blockly_configs.ts"] },
  { pattern: /(['"])@\/utils\/i18n\1/g, replace: (_m, q) => `${q}@/site/i18n${q}`,
    expect: ["xrp_blockly_configs.ts", "blockly-locales.ts"] },
];

// --- main --------------------------------------------------------------------
const pin = JSON.parse(readFileSync(path.join(webDir, "xrpweb.json"), "utf8"));
const { repo, commit } = pin;
const outDir = path.join(webDir, "src/vendor/xrpweb");
const sourceFile = path.join(outDir, "SOURCE");

if (isCurrent()) {
  ensureBlocklyMedia();
  console.log(`vendor-xrpweb: up to date (${commit.slice(0, 7)})`);
  process.exit(0);
}

const tarball = await ensureTarball();
const tmp = mkdtempSync(path.join(os.tmpdir(), "xrpweb-"));
try {
  // GNU tar and bsdtar both accept this form; the archive has one top-level folder.
  const r = spawnSync("tar", ["-xzf", tarball, "-C", tmp, "--strip-components=1"], { stdio: "inherit" });
  if (r.status !== 0) fail(`tar failed extracting ${tarball}`);
  vendor(tmp);
  ensureBlocklyMedia();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

/** Copies Blockly's sprite/sound assets into `public/xrpweb/blockly-media/` (#125). */
function ensureBlocklyMedia() {
  const dest = path.join(webDir, "public/xrpweb/blockly-media");
  if (existsSync(path.join(dest, "sprites.png"))) return;
  try {
    const req = createRequire(import.meta.url);
    const media = path.join(path.dirname(req.resolve("blockly")), "media");
    if (existsSync(media)) cpSync(media, dest, { recursive: true });
  } catch {
    /* blockly package unavailable in isolated script tests */
  }
}

function fail(message) {
  console.error(`vendor-xrpweb: ${message}`);
  process.exit(1);
}

/** True when SOURCE names the pinned commit and every output still exists. */
function isCurrent() {
  if (!existsSync(sourceFile)) return false;
  const text = readFileSync(sourceFile, "utf8");
  if (!text.includes(`commit: ${commit}`)) return false;
  return FILES.every((f) => existsSync(path.join(webDir, f.to))) &&
    ASSETS.every((a) => existsSync(path.join(webDir, "public/xrpweb", a)));
}

/** Path of the cached tarball, downloading it when missing (unless --offline). */
async function ensureTarball() {
  const file = path.join(webDir, ".cache", `xrpweb-${commit}.tar.gz`);
  if (existsSync(file)) return file;
  if (offline) fail(`--offline and ${file} is not cached`);
  const url = `https://codeload.github.com/${repo}/tar.gz/${commit}`;
  console.log(`vendor-xrpweb: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) fail(`download failed: ${res.status} ${res.statusText}`);
  mkdirSync(path.dirname(file), { recursive: true });
  // Write to a temp name first so an interrupted download is never mistaken for a cache hit.
  writeFileSync(file + ".part", Buffer.from(await res.arrayBuffer()));
  cpSync(file + ".part", file);
  rmSync(file + ".part");
  return file;
}

/** Copies, rewrites and records everything from the extracted tree `src`. */
function vendor(src) {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(path.join(webDir, "public/xrpweb"), { recursive: true, force: true });

  const written = [];
  for (const f of FILES) {
    const from = path.join(src, f.from);
    if (!existsSync(from)) fail(`${f.from} is missing from ${repo}@${commit.slice(0, 7)}`);
    const to = path.join(webDir, f.to);
    mkdirSync(path.dirname(to), { recursive: true });
    if (f.transform) {
      writeFileSync(to, transform(readFileSync(from, "utf8"), f.from));
    } else {
      cpSync(from, to);
    }
    written.push(f.to);
  }
  for (const asset of ASSETS) {
    const from = path.join(src, "public", asset);
    if (!existsSync(from)) fail(`public/${asset} is missing from ${repo}@${commit.slice(0, 7)}`);
    const to = path.join(webDir, "public/xrpweb", asset);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true });
    written.push(...(statSync(from).isDirectory() ? listFiles(to).map((p) => path.relative(webDir, p)) : [path.relative(webDir, to)]));
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(sourceFile, `repo: ${repo}\ncommit: ${commit}\nfiles:\n${written.map((w) => `  ${w}`).join("\n")}\n`);
  console.log(`vendor-xrpweb: vendored ${written.length} files from ${repo}@${commit.slice(0, 7)}`);
}

/** Applies the import rewrites and prepends the header. */
function transform(text, original) {
  const name = path.basename(original);
  let out = text;
  for (const rule of REWRITES) {
    const found = new RegExp(rule.pattern.source).test(out);
    // Fail loudly when XRPWeb changed an import we depend on (or dropped it).
    if (rule.expect.includes(name) && !found) fail(`expected import pattern ${rule.pattern} not found in ${original}`);
    out = out.replace(rule.pattern, rule.replace);
  }
  // Any other alias import means XRPWeb added something we do not know how to resolve.
  const leftover = out.match(/from\s+['"]@(components|managers|utils|widgets|connections|services|schema)?\/[^'"]*['"]|import\s+['"]@components[^'"]*['"]/);
  if (leftover && !/@\/site\/i18n/.test(leftover[0])) fail(`unhandled alias import ${leftover[0]} in ${original}`);
  const header = `// Vendored from ${repo} ${commit.slice(0, 7)} ${original} (GPL-3.0). Do not edit; see web/scripts/vendor-xrpweb.mjs.`;
  return header + "\n" + out;
}

/** All files below `dir`, recursively. */
function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
