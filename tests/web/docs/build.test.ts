// @vitest-environment node
// Slow suite (specs/doc.md -> Tests): runs the real `react-router build` once and checks the
// static output. Needs every other site module to exist, so it only runs when
// XRPCODE_BUILD_TESTS=1 (CI sets it after all modules are merged).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { fillDestination, matchVercelRule } from "../../../web/vite-plugins/vercel-dev";
import vercelConfig from "../../../web/vercel.json";
// @ts-expect-error plain .mjs script without types
import { prepareDocs } from "../../../web/scripts/prepare-docs.mjs";

const web = path.resolve(__dirname, "../../../web");
const client = path.join(web, "build/client");
const fixtureDocs = fs.mkdtempSync(path.join(os.tmpdir(), "docs-build-"));

describe.skipIf(!process.env.XRPCODE_BUILD_TESTS)("docs build", () => {
  beforeAll(() => {
    // Fixture docs: a folder with an index and a page, plus a top-level page.
    fs.mkdirSync(path.join(fixtureDocs, "a"));
    fs.writeFileSync(path.join(fixtureDocs, "a/index.md"), "# A\n\nLanding.\n");
    fs.writeFileSync(path.join(fixtureDocs, "a/b.md"), "# B\n\nSee [A](index.md).\n");
    fs.writeFileSync(path.join(fixtureDocs, "top.md"), "# Top\n\nText\n");
    prepareDocs({ docsDir: fixtureDocs });
    const result = spawnSync("npx", ["react-router", "build"], { cwd: web, stdio: "inherit" });
    expect(result.status).toBe(0);
  }, 600_000);

  const pages = ["a", "a/b", "top"];

  it("writes pages, raw markdown, indexes and the search index", () => {
    for (const p of pages) {
      expect(fs.existsSync(path.join(client, "docs", p, "index.html"))).toBe(true);
      expect(fs.existsSync(path.join(client, "llms.mdx/docs", `${p}.md`))).toBe(true);
    }
    for (const f of ["llms.txt", "llms-full.txt", "api/search", "docs-index.json"]) {
      expect(fs.existsSync(path.join(client, f))).toBe(true);
    }
    const index = JSON.parse(fs.readFileSync(path.join(client, "docs-index.json"), "utf8"));
    expect(index).toHaveLength(pages.length + 1); // + generated or explicit landing page
    for (const entry of index) expect(entry.url).toMatch(/\.md$/);
  });

  it("maps public .md URLs to existing files through the vercel.json rewrites", () => {
    for (const url of ["/docs/a/b.md", "/docs/a/index.md", "/docs/a.md", "/docs.md", "/docs/index.md"]) {
      const hit = matchVercelRule(vercelConfig.rewrites, url)!;
      const dest = fillDestination(hit.rule.destination, hit.groups);
      expect(fs.existsSync(path.join(client, dest)), `${url} -> ${dest}`).toBe(true);
    }
  });

  it("finds the Bluetooth page with the static search index (real docs/)", async () => {
    prepareDocs(); // real docs
    expect(spawnSync("npx", ["react-router", "build"], { cwd: web, stdio: "inherit" }).status).toBe(0);
    const { staticClient } = await import("fumadocs-core/search/client");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(fs.readFileSync(path.join(client, "api/search")))) as typeof fetch;
    try {
      const results = await staticClient({ from: "/api/search" }).search("bluetooth");
      expect(results.some((r) => r.url.includes("bluetooth"))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }, 600_000);
});
