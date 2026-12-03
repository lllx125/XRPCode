// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import config from "../../../vitest.config";

const root = path.resolve(__dirname, "../../..");
const prepare = path.join(root, "web/scripts/prepare.mjs");
const GENERATORS = ["vendor-xrpweb", "prepare-docs", "fetch-xrp-firmware", "gen-firmware-manifests", "gen-service-files"];

/** Folder of stub generators; each appends "<name> <args>" to log.txt, and `failing` exits 1. */
function makeStubs(failing?: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "prepare-"));
  const log = path.join(dir, "log.txt");
  for (const name of GENERATORS) {
    const body = `import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(log)}, "${name} " + process.argv.slice(2).join(" ") + "\\n");
${name === failing ? "process.exit(1);" : ""}`;
    writeFileSync(path.join(dir, name + ".mjs"), body);
  }
  return { dir, log };
}

const run = (dir: string, args: string[] = []) =>
  spawnSync(process.execPath, [prepare, ...args], { env: { ...process.env, XRPCODE_PREPARE_DIR: dir }, encoding: "utf8" });

describe("web/scripts/prepare.mjs", () => {
  it("runs the generators in order and passes --offline through", () => {
    const { dir, log } = makeStubs();
    const r = run(dir, ["--", "--offline"]);
    expect(r.status).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(GENERATORS.map((n) => `${n} --offline`));
  });

  it("stops at the first failing generator and names it", () => {
    const { dir, log } = makeStubs("prepare-docs");
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("prepare-docs.mjs");
    expect(readFileSync(log, "utf8").trim().split("\n").map((l) => l.trim())).toEqual(["vendor-xrpweb", "prepare-docs"]);
  });
});

describe("workspace configuration", () => {
  it("root vitest.config.ts defines the projects core, web, app, hardware", () => {
    const projects = (config as any).test.projects.map((p: any) => p.test.name);
    expect(projects).toEqual(["core", "web", "app", "hardware"]);
  });

  it("core/tsconfig.json has no dom lib and no node types", () => {
    const tsconfig = JSON.parse(readFileSync(path.join(root, "core/tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.lib).toEqual(["ES2023"]);
    expect(tsconfig.compilerOptions.types).toEqual([]);
    const pkg = JSON.parse(readFileSync(path.join(root, "core/package.json"), "utf8"));
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain("@types/node");
  });
});
