// Build-time list of docs page slugs (specs/doc.md -> web/src/docs/pages.ts).
import slugs from "../../.docs-build/pages.json";

/** True when `docs/<slug>` is a published page (`""` is the docs landing page). */
export function docsPageExists(slug: string): boolean {
  return (slugs as string[]).includes(slug.replace(/^\/+|\/+$/g, ""));
}
