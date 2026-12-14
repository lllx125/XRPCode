// Tests for web/scripts/vendor-xrpweb.mjs (run against a fixture tarball, offline) and
// `xrpwebAssetUrl` (specs/coding-panel.md -> Tests).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetOrigin, setAssetOrigin, xrpwebAssetUrl } from "@/coding/xrpweb-url";
import { firmwareLoaderUrl } from "@/robot-setup/firmware-loader";
import { siteAssetUrl } from "@/site/asset-url";

const SCRIPT = path.resolve(__dirname, "../../../web/scripts/vendor-xrpweb.mjs");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

let work: string; // scratch folder holding the fake web dir and the fixture tree

/** Writes `text` to `root/rel`, creating folders. */
function put(root: string, rel: string, text: string) {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Builds a minimal XRPWeb tree; `configs` is the content of xrp_blockly_configs.ts. */
function makeTree(root: string, configs: string) {
  const blockly = "src/components/blockly";
  put(root, `${blockly}/xrp_blocks.js`, "export const a = 1;\n");
  put(root, `${blockly}/xrp_blocks_python.js`, "export const b = 2;\n");
  put(root, `${blockly}/xrp_blockly_configs.ts`, configs);
  put(root, "src/utils/blockly-locales.ts", "import i18n from '@/utils/i18n';\nexport const l = i18n;\n");
  put(root, "src/utils/blockly-global.ts", "export const g = 1;\n");
  for (const f of ["en/en", "en/blockly", "es/es", "es/blockly"]) {
    put(root, `src/utils/i18n/locales/${f}.json`, "{}");
  }
  put(root, "public/stdlib-source-with-typeshed-pyi.zip", "zip");
  put(root, "public/plugins/a/blocks.js", "// plugin");
  put(root, "public/drivers/d/package.json", "{}");
}

const GOOD_CONFIGS =
  "import './x';\nimport b from '@components/blockly/xrp_blocks';\nimport i18n from '@/utils/i18n';\nexport default [b, i18n];\n";

/** Packs `tree` into `<web>/.cache/xrpweb-<commit>.tar.gz` (one top-level folder, like GitHub) and runs the script. */
function runScript(tree: string, web: string) {
  mkdirSync(path.join(web, ".cache"), { recursive: true });
  writeFileSync(path.join(web, "xrpweb.json"), JSON.stringify({ repo: "fake/XRPWeb", commit: COMMIT }));
  const top = path.join(work, "pack");
  rmSync(top, { recursive: true, force: true });
  mkdirSync(top);
  spawnSync("cp", ["-r", tree, path.join(top, "XRPWeb-root")]);
  const tarball = path.join(web, ".cache", `xrpweb-${COMMIT}.tar.gz`);
  const t = spawnSync("tar", ["-czf", tarball, "-C", top, "XRPWeb-root"]);
  expect(t.status).toBe(0);
  return spawnSync("node", [SCRIPT, "--offline", "--web-dir", web], { encoding: "utf8" });
}

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), "vendor-test-"));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("vendor-xrpweb.mjs", () => {
  it("writes the files, rewrites aliases, adds the header and lists them in SOURCE", () => {
    const tree = path.join(work, "tree");
    const web = path.join(work, "web");
    makeTree(tree, GOOD_CONFIGS);
    const r = runScript(tree, web);
    expect(r.status, r.stderr).toBe(0);

    const configs = readFileSync(path.join(web, "src/vendor/xrpweb/blockly/xrp_blockly_configs.ts"), "utf8");
    expect(configs.split("\n")[0]).toMatch(/^\/\/ Vendored from fake\/XRPWeb 0123456 src\/components\/blockly\/xrp_blockly_configs\.ts/);
    expect(configs).toContain("'./xrp_blocks'");
    expect(configs).toContain("'@/site/i18n'");
    expect(configs).not.toContain("@components");
    expect(readFileSync(path.join(web, "src/vendor/xrpweb/blockly/blockly-locales.ts"), "utf8")).toContain("'@/site/i18n'");
    expect(readFileSync(path.join(web, "src/vendor/xrpweb/blockly/xrp_blocks.js"), "utf8").startsWith("// Vendored from")).toBe(true);

    // JSON and assets are copied unchanged.
    expect(readFileSync(path.join(web, "src/vendor/xrpweb/locales/en/en.json"), "utf8")).toBe("{}");
    expect(existsSync(path.join(web, "public/xrpweb/plugins/a/blocks.js"))).toBe(true);
    expect(existsSync(path.join(web, "public/xrpweb/drivers/d/package.json"))).toBe(true);

    const source = readFileSync(path.join(web, "src/vendor/xrpweb/SOURCE"), "utf8");
    expect(source).toContain(`commit: ${COMMIT}`);
    for (const f of [
      "src/vendor/xrpweb/blockly/xrp_blocks.js",
      "src/vendor/xrpweb/locales/es/blockly.json",
      "public/xrpweb/plugins/a/blocks.js",
      "public/xrpweb/stdlib-source-with-typeshed-pyi.zip",
    ]) {
      expect(source).toContain(`  ${f}`);
    }
  });

  it("fails when an expected import pattern is missing", () => {
    const tree = path.join(work, "tree");
    const web = path.join(work, "web");
    makeTree(tree, "import i18n from '@/utils/i18n';\nexport default i18n;\n"); // no @components import
    const r = runScript(tree, web);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("expected import pattern");
  });
});

describe("xrpwebAssetUrl", () => {
  it("resolves origin-relative paths against <origin>/xrpweb/", () => {
    const origin = window.location.origin;
    expect(xrpwebAssetUrl("/plugins/a/b.js")).toBe(`${origin}/xrpweb/plugins/a/b.js`);
    expect(xrpwebAssetUrl("plugins/a/b.js")).toBe(`${origin}/xrpweb/plugins/a/b.js`);
  });

  it("leaves absolute URLs unchanged", () => {
    expect(xrpwebAssetUrl("https://x/y")).toBe("https://x/y");
  });

  it("uses the origin given with setAssetOrigin (robot page, issues #87, #109)", () => {
    const own = window.location.origin;
    try {
      setAssetOrigin("https://site.example");
      expect(assetOrigin()).toBe("https://site.example");
      expect(xrpwebAssetUrl("/plugins/a/b.js")).toBe("https://site.example/xrpweb/plugins/a/b.js");
      expect(firmwareLoaderUrl("boards/XRPLib/index.json")).toBe("https://site.example/firmware-loader/boards/XRPLib/index.json");
      expect(siteAssetUrl("/models/xrp/xrp.glb")).toBe("https://site.example/models/xrp/xrp.glb");
    } finally {
      setAssetOrigin(own);
    }
  });
});
