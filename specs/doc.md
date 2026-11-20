# Doc

User documentation at `xrpcode.cornellcuprobotics.com/docs`, rendered with **fumadocs** from the repo's `docs/` folder. Every page is also served as plain markdown (`/docs/<page>.md`) with an index (`/llms.txt`), so the Agent and any chatbot can read the docs without parsing HTML.

This module owns the docs framework (rendering, navigation, search, raw markdown, link checks) and the top-level pages (home, getting started). Each feature module writes its own user pages under `docs/<module>/` (listed in its spec).

## Relevant code

- `web/source.config.ts` (fumadocs-mdx: collection over `../docs`, frontmatter schema)
- `web/src/docs/source.ts` (fumadocs `loader()` with `baseUrl: "/docs"`)
- `web/src/docs/markdown.ts` (raw markdown for a page; `llms.txt` builders)
- `web/src/app/docs/layout.tsx` (fumadocs `DocsLayout`)
- `web/src/app/docs/[[...slug]]/page.tsx` (rendered page)
- `web/src/app/docs-md/[...path]/route.ts` (raw markdown, reached through a rewrite from `/docs/<page>.md`)
- `web/src/app/llms.txt/route.ts`, `web/src/app/llms-full.txt/route.ts`
- `web/src/app/api/search/route.ts` (fumadocs search API)
- `web/src/docs/CopyMarkdownButton.tsx`
- `web/next.config.mjs` (rewrite rule; owned by Site, the rule is specified here)
- `scripts/check_docs.py` (frontmatter and link checker, run in CI)
- Content: `docs/index.md`, `docs/meta.json`, `docs/getting-started/*.md`; existing `docs/xrpcode-official-issues/*` (frontmatter added by this module)

Tests: `tests/web/docs/*.test.ts`, `tests/docs/test_check_docs.py`.

## Imports

- `ThemeProvider` / `useTheme()` from Site (fumadocs' `RootProvider` is configured to follow it: `theme={{enabled: false}}`, and the `dark` class set by Site's provider styles fumadocs).
- No robot or app access: the docs are static.
- External: `fumadocs-core`, `fumadocs-ui`, `fumadocs-mdx` (latest 15.x line matching Next.js 15).

## Implementations

### Content rules (`docs/`)

- Files are `.md` (plain markdown, GitHub-flavored; MDX features are not used so the raw markdown is readable as-is). `.mdx` is not allowed (checked by `check_docs.py`).
- Every page starts with frontmatter:
  ```yaml
  ---
  title: Bluetooth diagnosis
  description: Why the official Bluetooth link is slow, and what we found.
  ---
  ```
  The page body then does **not** repeat the title as an `# H1` (fumadocs renders the title). Existing pages are converted: their `# H1` becomes `title`, the first paragraph's first sentence becomes `description`.
- Each folder has a `meta.json` (`{"title": "...", "pages": ["index", "..."]}`) giving the order; `index.md` is the folder's landing page.
- Links between pages are relative markdown links to `.md` files (`[B3](bluetooth.md#b3-...)`); fumadocs resolves them to `/docs/...` URLs when rendering, and the raw markdown keeps them (they also resolve relative to the `.md` URL).
- Images live next to the page (`docs/<folder>/img/*.png`) and are referenced relatively.
- Top-level structure (`docs/meta.json` order):
  1. `index` — what XRPCode is, links to the sections.
  2. `getting-started/` — `index` (choose: app or browser), `install-app` (links to `docs/app/install.md`), `first-program`, `wifi-setup`, `phones`.
  3. `connection/` (Connection), `coding/` (Coding Panel), `control-panel/` (Control Panel), `robot/` (Digital Twin), `agent/` (Agent), `app/` (App shell).
  4. `xrpcode-official-issues/` — developer notes, titled "Developer notes: official code issues".
- Pages owned by other modules are listed in those modules' specs; this module creates a stub (`title`, `description`, "Coming soon") for every folder in `docs/meta.json` that has no `index.md` yet, so navigation never breaks.

### web/source.config.ts

- `export const docs = defineDocs({ dir: "../docs", docs: { schema: frontmatterSchema.extend({ description: z.string().min(1) }) } })`; files matched: `**/*.md`; `meta.json` files as fumadocs meta.
- Remark plugins: GitHub-flavored markdown (fumadocs default), heading ids (fumadocs default), and fumadocs' relative-link resolver so `.md` links become page URLs.

### web/src/docs/source.ts

- `export const source = loader({ baseUrl: "/docs", source: docs.toFumadocsSource() })`.
- `pageFilePath(page) -> string`: the page's path relative to `docs/` (e.g. `connection/index.md`).

### web/src/app/docs/layout.tsx and [[...slug]]/page.tsx

- `DocsLayout` with `tree={source.pageTree}`, nav title "XRPCode Docs" linking to `/`, a link back to the robot selection.
- Page: `DocsPage` with the table of contents, `DocsTitle`, `DocsDescription`, `DocsBody`, previous/next links, "Edit on GitHub" (`https://github.com/lllx125/XRPCode/edit/main/docs/<file>`), and `<CopyMarkdownButton>`.
- `generateStaticParams()` from `source.generateParams()`; `generateMetadata` uses the frontmatter title and description. Unknown pages → `notFound()`.

### Raw markdown: `/docs/<page>.md`

- Rewrite in `next.config.mjs`: `{ source: "/docs/:path(.*)\\.md", destination: "/docs-md/:path" }`. Also `/docs.md` → `/docs-md/index`.
- `web/src/app/docs-md/[...path]/route.ts` (`GET`, statically generated for every page with `generateStaticParams`):
  - Finds the page whose slug equals `path` (`index` for folder landing pages: `/docs/connection/index.md` and `/docs/connection.md` both work).
  - Returns `markdownForPage(page)` with `Content-Type: text/markdown; charset=utf-8`, `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *`.
  - Unknown → `404` with a plain-text body listing `/llms.txt`.
- `web/src/docs/markdown.ts`:
  - `markdownForPage(page): string`: `# <title>\n\n> <description>\n\n` + the file body without frontmatter, unchanged otherwise. Relative links are kept (they resolve against the `.md` URL); relative image paths are rewritten to absolute `https://xrpcode.cornellcuprobotics.com/docs/...` URLs.
  - `llmsTxt(): string` (the [llms.txt](https://llmstxt.org) format): `# XRPCode` / `> one-line summary` / one `## <section title>` per top-level folder in `meta.json` order with `- [Title](https://xrpcode.cornellcuprobotics.com/docs/<path>.md): description` per page.
  - `llmsFullTxt(): string`: every page's `markdownForPage`, in navigation order, separated by `\n\n---\n\n`, each preceded by `Source: <url>`.
- `/llms.txt` and `/llms-full.txt` route handlers return those (`text/plain; charset=utf-8`), statically generated.

### web/src/app/api/search/route.ts

- `createFromSource(source)` (fumadocs Orama search), `GET /api/search?query=<text>` → JSON results `[{id, url, type, content}]`. Used by the docs search box and by the Agent's `docs_search` tool. Results' `url` are rendered-page URLs; consumers append `.md` handling themselves (Agent maps `/docs/x#h` → `/docs/x.md`).

### web/src/docs/CopyMarkdownButton.tsx

- Button on every page: fetches `/docs/<page>.md` and copies it to the clipboard ("Copy page as Markdown"), plus a link "Open as Markdown".

### scripts/check_docs.py

- Walks `docs/`. Errors (exit 1) for: a `.md` file without `title` or `description`; an `.mdx` file; a folder without `meta.json`; a `meta.json` listing a missing page; a page missing from its folder's `meta.json`; a relative link or image to a missing file or a missing heading anchor (anchors computed with GitHub's slug rules: lowercase, spaces → `-`, punctuation removed); a top-level `# H1` in the body.
- Prints `file:line: message` per problem. Run in CI and by `pnpm test`.

## Tests

### tests/docs/test_check_docs.py

- On a temporary docs tree: a valid tree passes; each error case above is reported with the right file and line; a link to `other.md#a-heading` passes only when that heading exists.
- The real `docs/` folder passes (`check_docs.py docs/` exits 0).

### tests/web/docs/markdown.test.ts

- With a fixture source of three pages in two folders: `markdownForPage` starts with the title and description and contains the body without frontmatter; relative images become absolute; `llmsTxt` lists the pages grouped by folder in `meta.json` order with `.md` URLs; `llmsFullTxt` contains every page once.

### tests/web/docs/routes.test.ts

- The `docs-md` route returns `text/markdown` for `connection/index`, the same content for `connection`, and `404` for an unknown page. The rewrite pattern in `next.config.mjs` maps `/docs/a/b.md` → `/docs-md/a/b` (tested with `path-to-regexp`).
- `/api/search?query=bluetooth` returns the Bluetooth diagnosis page among the results (fixture source).
