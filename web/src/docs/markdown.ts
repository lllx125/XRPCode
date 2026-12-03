// Plain-markdown rendering of docs pages and URL helpers (specs/doc.md -> web/src/docs/markdown.ts).
// This file must not import `source.ts`: the tests build their own fixture source and pass it in.
import { llms } from "fumadocs-core/source";
import type { LoaderOutput, LoaderConfig } from "fumadocs-core/source";

export const SITE = "https://xrpcode.cornellcuprobotics.com";

/** The slice of a fumadocs page that `markdownForPage` needs. */
export interface MarkdownPage {
  url: string;
  data: {
    title: string;
    description?: string;
    getText: (type: "raw" | "processed") => Promise<string>;
  };
}

/** Absolute public URL for a site path (`/docs/a/b.md` -> `<SITE>/docs/a/b.md`). */
export function publicMarkdownUrl(path: string): string {
  return SITE + path;
}

/** Folder part of a page URL: `/docs/a/b` -> `/docs/a`, `/docs` -> `/docs`. */
function pageFolder(pageUrl: string, isIndex: boolean): string {
  return isIndex ? pageUrl : pageUrl.slice(0, pageUrl.lastIndexOf("/")) || "/";
}

/**
 * Rewrites relative image paths (`![x](img/a.png)`) to absolute `<SITE>/docs-assets/...` URLs.
 * Relative `.md` links are kept: they resolve against the page's `.md` URL.
 * `folderUrl` is the page's folder URL; `/docs/x` maps to docs-assets path `x`.
 */
export function rewriteImages(markdown: string, folderUrl: string): string {
  const folder = folderUrl.replace(/^\/docs\/?/, "");
  return markdown.replace(/(!\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (match, open, target, close) => {
    if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) return match; // already absolute
    // Resolve `./` and `../` segments against the page's folder.
    const parts = folder ? folder.split("/") : [];
    for (const seg of target.split("/")) {
      if (seg === "." || seg === "") continue;
      if (seg === "..") parts.pop();
      else parts.push(seg);
    }
    return `${open}${SITE}/docs-assets/${parts.join("/")}${close}`;
  });
}

/** fumadocs appends ` [#id]` to headings in processed markdown; plain markdown does not need it. */
export function stripHeadingIds(markdown: string): string {
  return markdown.replace(/^(#{1,6} .*?) \[#[^\]\s]+\][ \t]*$/gm, "$1");
}

/**
 * The page as a standalone markdown document: title, optional description, source URL, body.
 * `isIndex` tells whether the page is a folder landing page (its URL is the folder itself).
 */
export async function markdownForPage(page: MarkdownPage, isIndex = false): Promise<string> {
  const body = await page.data.getText("processed");
  // Folder landing pages are `index.md` files, so their relative paths start at their own URL.
  const folderUrl = pageFolder(page.url, isIndex || isFolderIndex(page));
  const head = [`# ${page.data.title}`, ""];
  if (page.data.description) head.push(`> ${page.data.description}`, "");
  head.push(`Source: ${publicMarkdownUrl(page.url)}`, "");
  return head.join("\n") + "\n" + rewriteImages(stripHeadingIds(body), folderUrl);
}

/** Folder pages carry `index` in their file path (`a/index.md`), which fumadocs keeps as `page.path`. */
function isFolderIndex(page: MarkdownPage): boolean {
  const path = (page as { path?: string }).path;
  return path !== undefined && /(^|\/)index\.md$/.test(path);
}

/** Builds the `llms()` helper (index, full text, per-page `.md`) for a loader. */
export function createDocsLlms<C extends LoaderConfig>(source: LoaderOutput<C>) {
  return llms(source, {
    renderPage: (page) => markdownForPage(page as unknown as MarkdownPage),
    renderUrl: (item) => publicMarkdownUrl(item.url),
  });
}
