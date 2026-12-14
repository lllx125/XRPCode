import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fillDestination, matchVercelHeaders, matchVercelRule } from "../../../web/vite-plugins/vercel-dev";

const config = JSON.parse(readFileSync(path.resolve(__dirname, "../../../web/vercel.json"), "utf8"));

describe("vercel.json", () => {
  it("is valid and has the three rule lists", () => {
    expect(Array.isArray(config.redirects)).toBe(true);
    expect(Array.isArray(config.rewrites)).toBe(true);
    expect(Array.isArray(config.headers)).toBe(true);
  });

  it("redirects /download/windows with a 302 (permanent: false); /download/linux matches nothing", () => {
    const m = matchVercelRule(config.redirects, "/download/windows");
    expect(m?.rule.destination).toBe("https://github.com/lllx125/XRPCode/releases/latest/download/xrpVibe-Setup.exe");
    expect(m?.rule.permanent).toBe(false);
    expect(matchVercelRule(config.redirects, "/download/linux")).toBeNull();
  });

  it("rewrites /docs/a/b.md to Doc's raw markdown route", () => {
    const m = matchVercelRule(config.rewrites, "/docs/a/b.md")!;
    expect(fillDestination(m.rule.destination, m.groups)).toBe("/llms.mdx/docs/a/b.md");
    const folder = matchVercelRule(config.rewrites, "/docs/a/index.md")!;
    expect(fillDestination(folder.rule.destination, folder.groups)).toBe("/llms.mdx/docs/a.md");
  });

  it("keeps the SPA fallback as the last rewrite", () => {
    const last = config.rewrites[config.rewrites.length - 1];
    expect(last).toEqual({ source: "/(.*)", destination: "/__spa-fallback.html" });
    expect(matchVercelRule(config.rewrites, "/alice-0c85e/code")?.rule).toBe(last);
  });

  it("serves /robot-page/**, /xrpweb/**, /firmware-loader/** and /models/** with CORS headers", () => {
    for (const p of ["/robot-page/v1/robot-page.js", "/xrpweb/x", "/firmware-loader/boards/XRPLib/index.json", "/models/xrp/board-map.json"]) {
      const headers = matchVercelHeaders(config.headers, p).flatMap((r) => r.headers);
      expect(headers).toContainEqual({ key: "Access-Control-Allow-Origin", value: "*" });
    }
  });

  it("caches hashed assets forever", () => {
    const headers = matchVercelHeaders(config.headers, "/assets/index-abc.js").flatMap((r) => r.headers);
    expect(headers).toContainEqual({ key: "Cache-Control", value: "public, max-age=31536000, immutable" });
  });
});
