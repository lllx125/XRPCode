// `/docs-index.json`: plain JSON search index for non-browser clients (the Agent's
// `docs_search`), one entry per page (prerendered).
import { publicMarkdownUrl, stripHeadingIds } from "@/docs/markdown";
import { source } from "@/docs/source";

export async function loader() {
  const entries = await Promise.all(
    source.getPages().map(async (page) => {
      const text = stripHeadingIds(await page.data.getText("processed"));
      return {
        title: page.data.title,
        description: page.data.description ?? "",
        url: publicMarkdownUrl(`${page.url}.md`),
        // Headings are the markdown heading lines of the body.
        headings: [...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => m[1]),
        text,
      };
    }),
  );
  return new Response(JSON.stringify(entries), { headers: { "Content-Type": "application/json" } });
}
