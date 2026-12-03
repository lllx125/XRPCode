import { describe, expect, it, vi } from "vitest";
import { DocsClient } from "../../../app/src/agent/docs-client";

const BASE = "https://docs.test";
const INDEX = [
  { title: "Motors", url: "/docs/motors", headings: ["Drive"], text: "Use the motor to drive. ".repeat(3) },
  { title: "Wiring", url: "/docs/wiring", headings: [], text: "A motor connects to port 1. " + "x".repeat(400) },
  { title: "Other", url: "/docs/other", headings: [], text: "nothing relevant" },
];

/** Fake fetch serving the index and recording the URLs asked for. */
function setup() {
  const urls: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    urls.push(url);
    const body = url.endsWith("docs-index.json") ? JSON.stringify(INDEX) : `# page ${url}`;
    return new Response(body, { status: 200 });
  });
  return { urls, client: new DocsClient(BASE, fetchImpl as unknown as typeof fetch) };
}

describe("DocsClient.search", () => {
  it("ranks title hits first and drops score-0 pages", async () => {
    const { client } = setup();
    const hits = await client.search("motor");
    expect(hits.map((h) => h.title)).toEqual(["Motors", "Wiring"]);
  });

  it("respects the limit and keeps snippets short", async () => {
    const { client } = setup();
    expect(await client.search("motor", 1)).toHaveLength(1);
    const wiring = (await client.search("port"))[0];
    expect(wiring.snippet).toContain("port");
    expect(wiring.snippet.length).toBeLessThanOrEqual(200);
  });

  it("fetches the index once within the cache window", async () => {
    const { client, urls } = setup();
    await client.search("motor");
    await client.search("wiring");
    expect(urls.filter((u) => u.endsWith("docs-index.json"))).toHaveLength(1);
  });
});

describe("DocsClient.read", () => {
  it("normalizes the accepted spellings to one URL", async () => {
    const { client, urls } = setup();
    for (const p of ["connection/index", "/docs/connection", `${BASE}/docs/connection.md`]) {
      await client.read(p);
    }
    expect(urls[0]).toBe(`${BASE}/docs/connection/index.md`);
    // The last two spellings are the same page, so the second is served from the cache.
    expect(urls.slice(1)).toEqual([`${BASE}/docs/connection.md`]);
  });

  it("refuses other sites", () => {
    expect(() => setup().client.read("https://evil.test/docs/x")).toThrow(/XRPCode website/);
  });
});
