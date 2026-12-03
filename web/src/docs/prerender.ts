// Paths for `react-router.config.ts` to prerender (specs/doc.md -> web/src/docs/prerender.ts).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import fumadocsMdx from "fumadocs-mdx/vite";
import * as MdxConfig from "../../source.config";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Every page URL and raw-markdown file that must exist as a static file.
 * `source.ts` uses the fumadocs-mdx macro, so it is loaded through Vite's `runnerImport`
 * with the same plugin (the config file itself runs before Vite plugins are available).
 */
export async function docsPrerenderPaths(): Promise<string[]> {
  const { source, docsLlms } = (
    await runnerImport<typeof import("./source")>(path.join(webDir, "src/docs/source.ts"), {
      root: webDir,
      configFile: false,
      plugins: [fumadocsMdx(MdxConfig)],
    })
  ).module;

  const paths = source.getPages().map((page) => page.url);
  // `files()` lists `/llms.txt`, `/llms-full.txt`, `<page>.md` and `<folder>/llms-full.txt`.
  for (const file of await docsLlms.files()) {
    if (file.endsWith(".md") || (file.endsWith("/llms-full.txt") && file !== "/llms-full.txt")) {
      paths.push("/llms.mdx" + file);
    }
  }
  paths.push("/llms.txt", "/llms-full.txt", "/api/search", "/docs-index.json");
  return paths;
}
