// Page links in docs bodies (specs/doc.md -> Rendered pages, issue #63).
//
// Docs link to each other GitHub-style (`[B](bluetooth.md)`). The compiled MDX
// keeps that href as-is, and React Router would resolve it against the current
// URL, landing on the raw-markdown URL. fumadocs' `source.resolveHref` maps a
// file path to the target page's URL, but only for explicit `./` / `../` paths.

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * Turns a body link into a page URL when it points at another docs page.
 *
 * `resolve` is `(h) => source.resolveHref(h, page)`; it returns its input
 * unchanged when no page matches, in which case the original href is kept.
 */
export function docsLinkHref(href: string, resolve: (href: string) => string): string {
  // External links, in-page anchors, absolute paths and empty hrefs need nothing.
  if (!href || SCHEME_RE.test(href) || href.startsWith("#") || href.startsWith("/")) return href;
  const relative = href.startsWith("./") || href.startsWith("../") ? href : `./${href}`;
  const resolved = resolve(relative);
  return resolved === relative ? href : resolved;
}
