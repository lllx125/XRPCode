// @vitest-environment node
// Markdown rendering, llms helpers and prerender paths (specs/doc.md -> Tests).
// Uses a fixture fumadocs loader (no MDX plugin needed) except for the prerender test,
// which runs the real pipeline over the repo's docs/.
import { loader } from "fumadocs-core/source";
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createDocsLlms, markdownForPage, rewriteImages, SITE, stripHeadingIds } from "@/docs/markdown";
// @ts-expect-error plain .mjs script without types
import { prepareDocs } from "../../../web/scripts/prepare-docs.mjs";

/** Fixture: three pages in two folders; `a/two` has no description. */
function fixturePage(p: string, title: string, body: string, description?: string) {
  return {
    type: "page" as const,
    path: p,
    data: { title, description, getText: async () => body },
  };
}
const source = loader({
  baseUrl: "/docs",
  source: {
    files: [
      fixturePage("index.md", "Home", "Welcome. See [one](a/one.md).\n", "The landing page"),
      fixturePage("a/one.md", "One", "## Heading [#heading]\n\n![x](img/p.png)\n", "First"),
      fixturePage("b/two.md", "Two", "Body two\n"),
    ],
  },
} as never);
const llms = createDocsLlms(source);

describe("markdownForPage", () => {
  it("starts with the title, includes the description only when set, then Source and body", async () => {
    const [home, one, two] = [
      source.getPage([])!,
      source.getPage(["a", "one"])!,
      source.getPage(["b", "two"])!,
    ];
    const md = await markdownForPage(home as never);
    expect(md.startsWith("# Home\n\n> The landing page\n\nSource: " + SITE + "/docs\n\n")).toBe(true);
    expect(md).toContain("Welcome. See [one](a/one.md).");
    expect(md).not.toContain("title:");
    const mdTwo = await markdownForPage(two as never);
    expect(mdTwo.startsWith("# Two\n\nSource: " + SITE + "/docs/b/two\n\nBody two")).toBe(true);
    expect(mdTwo).not.toContain(">");
    expect(await markdownForPage(one as never)).toContain("## Heading\n"); // heading id removed
  });

  it("rewrites relative images to absolute docs-assets URLs", async () => {
    const one = source.getPage(["a", "one"])!;
    expect(await markdownForPage(one as never)).toContain(`![x](${SITE}/docs-assets/a/img/p.png)`);
    expect(rewriteImages("![x](../p.png) ![y](https://e.com/y.png)", "/docs/a/b")).toBe(
      `![x](${SITE}/docs-assets/a/p.png) ![y](https://e.com/y.png)`,
    );
    expect(stripHeadingIds("# T [#t]\ntext [#no]")).toBe("# T\ntext [#no]");
  });
});

describe("docsLlms", () => {
  it("/llms.txt lists every page with absolute .md links", async () => {
    const text = await (await llms.serve("/llms.txt"))!.text();
    for (const url of ["/docs.md", "/docs/a/one.md", "/docs/b/two.md"]) expect(text).toContain(`(${SITE}${url})`);
  });

  it("/llms-full.txt contains every page exactly once", async () => {
    const text = await (await llms.serve("/llms-full.txt"))!.text();
    for (const title of ["# Home", "# One", "# Two"]) expect(text.split(title + "\n").length - 1).toBe(1);
  });

  it("files() lists a .md path for every page", async () => {
    const files = await llms.files();
    expect(files).toEqual(expect.arrayContaining(["/docs.md", "/docs/a/one.md", "/docs/b/two.md"]));
  });
});

describe("docsPrerenderPaths (real docs/)", () => {
  beforeAll(() => prepareDocs());

  it("includes every page and its raw markdown path", async () => {
    const { docsPrerenderPaths } = await import("@/docs/prerender");
    const paths = await docsPrerenderPaths();
    const slugs: string[] = JSON.parse(fs.readFileSync(path.resolve("web/.docs-build/pages.json"), "utf8"));
    for (const slug of slugs) {
      const url = slug ? `/docs/${slug}` : "/docs";
      expect(paths).toContain(url);
      expect(paths).toContain(`/llms.mdx${url}.md`);
    }
    expect(paths).toEqual(expect.arrayContaining(["/llms.txt", "/llms-full.txt", "/api/search", "/docs-index.json"]));
  }, 60_000);
});
