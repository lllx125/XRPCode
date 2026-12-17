// #166: the app bundle is CommonJS; the Claude Agent SDK is ESM-only and external, so the bundle
// must load it with a dynamic import(), never require() (Electron's Node refuses that and the app
// would not start at all).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appDir = resolve(__dirname, "../../../app");

describe("app bundle (#166)", () => {
  it("loads @anthropic-ai/claude-agent-sdk with import(), not require()", () => {
    // Same esbuild command as `pnpm --filter @xrpcode/app build`, written to a temp file.
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { scripts: { build: string } };
    const out = join(mkdtempSync(join(tmpdir(), "xrp-bundle-")), "main.js");
    const args = pkg.scripts.build.split(" ").slice(1).map((a) => (a.startsWith("--outfile=") ? `--outfile=${out}` : a));
    // `pnpm exec esbuild` finds the right binary on every OS (Windows has no bin/esbuild file).
    const quoted = args.map((a) => (a.includes(" ") ? `"${a}"` : a));
    execFileSync("pnpm", ["exec", "esbuild", ...quoted], { cwd: appDir, stdio: "pipe", shell: true });
    const code = readFileSync(out, "utf8");
    expect(code).not.toMatch(/require\(["']@anthropic-ai\/claude-agent-sdk["']\)/);
    expect(code).toMatch(/import\(["']@anthropic-ai\/claude-agent-sdk["']\)/);
    // #168: pino stays external; inlined, its transport worker paths point into dist/ and the logger never starts.
    expect(code).toMatch(/require\(["']pino["']\)/);
    expect(code).not.toContain("thread-stream/lib/worker");
  }, 30_000);
});
