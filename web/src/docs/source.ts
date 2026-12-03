// The docs collection: fumadocs-mdx (macro API) over `.docs-build/`, produced by
// scripts/prepare-docs.mjs (specs/doc.md -> web/src/docs/source.ts).
import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";
import sources from "../../.docs-build/.sources.json";
import { createDocsLlms } from "./markdown";

export const docs = defineDocs({
  dir: ".docs-build",
  // Only these files are collections; `pages.json` / `.sources.json` live in the same folder.
  meta: { files: ["**/meta.json"] },
  docs: {
    files: ["**/*.md"],
    // Compile page bodies lazily; the processed markdown is kept for `/llms.txt` etc.
    async: true,
    postprocess: { includeProcessedMarkdown: true },
  },
});

export const source = loader({ source: docs.toFumadocsSource(), baseUrl: "/docs" });

/** `/llms.txt`, `/llms-full.txt` and one `.md` file per page. */
export const docsLlms = createDocsLlms(source);

/** Original path of a page relative to `docs/`, or null for the generated index. */
export function pageFilePath(page: { path: string }): string | null {
  return (sources as Record<string, string>)[page.path] ?? null;
}
