# Doc

Deploys the repo's `docs/` folder as user documentation at `xrpcode.cornellcuprobotics.com/docs`, rendered with **fumadocs**. Every page is also served as plain markdown (`/docs/<page>.md`) with an index (`/llms.txt`), so the Agent and any chatbot can read the docs without parsing HTML.

Scope (decision 2026-11-20, issue #20): this module is **only the deployment code** (build, rendering, navigation, search, raw markdown, checks). It writes no documentation content. Whatever markdown is in `docs/` is published as-is; existing pages are not modified, and pages need no special format beyond plain markdown.

## Relevant code

- `web/scripts/prepare-docs.mjs` (copies `docs/` to `web/.docs-build/`, adding the frontmatter fumadocs needs)
- `web/source.config.ts` (fumadocs-mdx: collection over `.docs-build`, frontmatter schema)
- `web/src/docs/source.ts` (fumadocs `loader()` with `baseUrl: "/docs"`)
- `web/src/docs/markdown.ts` (raw markdown for a page; `llms.txt` builders)
- `web/src/app/docs/layout.tsx` (fumadocs `DocsLayout`)
- `web/src/app/docs/[[...slug]]/page.tsx` (rendered page)
- `web/src/app/docs-md/[...path]/route.ts` (raw markdown, reached through a rewrite from `/docs/<page>.md`)
- `web/src/app/llms.txt/route.ts`, `web/src/app/llms-full.txt/route.ts`
- `web/src/app/api/search/route.ts` (fumadocs search API)
- `web/src/docs/CopyMarkdownButton.tsx`
- `web/next.config.mjs` (rewrite rule; owned by Site, the rule is specified here)
- `scripts/check_docs.py` (link checker, run in CI)

Tests: `tests/web/docs/*.test.ts`, `tests/docs/test_check_docs.py`.

## Imports

- `ThemeProvider` / `useTheme()` from Site (fumadocs' `RootProvider` is configured to follow it: `theme={{enabled: false}}`, and the `dark` class set by Site's provider styles fumadocs).
- No robot or app access: the docs are static.
- External: `fumadocs-core`, `fumadocs-ui`, `fumadocs-mdx` (latest 15.x line matching Next.js 15).

## Implementations

### What `docs/` may contain (accepted input)

- `.md` files (GitHub-flavored markdown). `.mdx` is rejected by `check_docs.py` (raw markdown must stay readable as-is).
- **Title** of a page, first match wins: frontmatter `title`; the first line `# Heading` (the usual GitHub style, as in the existing `docs/xrpcode-official-issues/*.md`); the file name (`wifi-setup.md` → "Wifi setup").
- **Description** (optional): frontmatter `description`; otherwise none (no text is invented).
- Folders: `index.md` is the folder's landing page (optional). `meta.json` (`{"title": "...", "pages": ["index", "..."]}`, fumadocs format) is optional and gives the order and folder title; without it pages are sorted by title and the folder title comes from `index.md`'s title or the folder name.
- Links between pages: relative links to `.md` files (`[B3](bluetooth.md#b3-...)`), as on GitHub. Images next to the pages, referenced relatively.

### web/scripts/prepare-docs.mjs

- Runs before `dev`, `build` and `test` (package scripts `predev`, `prebuild`, `pretest`); `pnpm dev` also runs it with `--watch` (re-runs on any change under `docs/`, using `fs.watch` with `recursive: true`).
- Deletes and recreates `web/.docs-build/` (gitignored), then for every file under `docs/`:
  - `.md`: parses existing frontmatter (`gray-matter`). If `title` is missing and the body's first non-empty line is `# X`, sets `title: X` and removes that line from the body (fumadocs renders the title itself, so it would show twice); otherwise uses the file-name title. Keeps any `description`. Writes the file with the completed frontmatter. The body is otherwise byte-for-byte unchanged.
  - Every other file (`meta.json`, images) is copied unchanged.
- If `docs/index.md` is missing, writes `.docs-build/index.md` with `title: XRPCode Docs` and a bullet list linking every top-level page and folder (by title), so `/docs` always exists. If `docs/` has no pages at all, the list is empty and the page says "No documentation yet."
- Writes `.docs-build/.sources.json`: `{ "<build path>": "<original docs/ path>" }`, used for "Edit on GitHub" links and raw markdown.

### web/source.config.ts

- `export const docs = defineDocs({ dir: ".docs-build", docs: { schema: frontmatterSchema.extend({ description: z.string().optional() }) } })`; files matched: `**/*.md`; `meta.json` files as fumadocs meta.
- Remark plugins: GitHub-flavored markdown (fumadocs default), heading ids (fumadocs default, GitHub slug rules), and fumadocs' relative-link resolver so `.md` links become page URLs.

### web/src/docs/source.ts

- `export const source = loader({ baseUrl: "/docs", source: docs.toFumadocsSource() })`.
- `pageFilePath(page) -> string`: the page's original path relative to `docs/` (from `.sources.json`; the generated index → `null`).

### web/src/app/docs/layout.tsx and [[...slug]]/page.tsx

- `DocsLayout` with `tree={source.pageTree}`, nav title "XRPCode Docs" linking to `/`, a link back to the robot selection.
- Page: `DocsPage` with the table of contents, `DocsTitle`, `DocsDescription` (only when set), `DocsBody`, previous/next links, "Edit on GitHub" (`https://github.com/lllx125/XRPCode/edit/main/docs/<pageFilePath>`, hidden for the generated index), and `<CopyMarkdownButton>`.
- `generateStaticParams()` from `source.generateParams()`; `generateMetadata` uses the title and description. Unknown pages → `notFound()`.

### Raw markdown: `/docs/<page>.md`

- Rewrite in `next.config.mjs`: `{ source: "/docs/:path(.*)\\.md", destination: "/docs-md/:path" }`. Also `/docs.md` → `/docs-md/index`.
- `web/src/app/docs-md/[...path]/route.ts` (`GET`, statically generated for every page with `generateStaticParams`):
  - Finds the page whose slug equals `path` (`index` for folder landing pages: `/docs/a/index.md` and `/docs/a.md` both work).
  - Returns `markdownForPage(page)` with `Content-Type: text/markdown; charset=utf-8`, `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *`.
  - Unknown → `404` with a plain-text body listing `/llms.txt`.
- `web/next.config.mjs` `outputFileTracingIncludes`: `.docs-build/**` (the routes read the markdown at build time; included so request-time fallbacks work too).
- `web/src/docs/markdown.ts`:
  - `markdownForPage(page): string`: `# <title>\n\n` + (`> <description>\n\n` when set) + the prepared body (frontmatter removed). Relative links are kept (they resolve against the `.md` URL); relative image paths are rewritten to absolute `https://xrpcode.cornellcuprobotics.com/docs-assets/...` URLs (see Images below).
  - `llmsTxt(): string` (the [llms.txt](https://llmstxt.org) format): `# XRPCode` / `> one-line summary` / one `## <folder title>` per top-level folder in navigation order (top-level pages under `## Pages`), with `- [Title](https://xrpcode.cornellcuprobotics.com/docs/<path>.md)` per page, followed by `: description` when set.
  - `llmsFullTxt(): string`: every page's `markdownForPage`, in navigation order, separated by `\n\n---\n\n`, each preceded by `Source: <url>`.
- `/llms.txt` and `/llms-full.txt` route handlers return those (`text/plain; charset=utf-8`), statically generated.
- Images in rendered pages: fumadocs-mdx's default image plugin turns relative image paths into bundled static assets. For raw markdown, `prepare-docs.mjs` also copies every image to `web/public/docs-assets/<path>` (gitignored), and `markdownForPage` rewrites relative image paths to `https://xrpcode.cornellcuprobotics.com/docs-assets/<path>`.

### web/src/app/api/search/route.ts

- `createFromSource(source)` (fumadocs Orama search), `GET /api/search?query=<text>` → JSON results `[{id, url, type, content}]`. Used by the docs search box and by the Agent's `docs_search` tool. Results' `url` are rendered-page URLs; consumers append `.md` handling themselves (Agent maps `/docs/x#h` → `/docs/x.md`).

### web/src/docs/CopyMarkdownButton.tsx

- Button on every page: fetches `/docs/<page>.md` and copies it to the clipboard ("Copy page as Markdown"), plus a link "Open as Markdown".

### scripts/check_docs.py

- `check_docs.py [docs_dir]` (default `docs/`). Walks the folder and prints `file:line: error|warning: message`; exit 1 if any error.
- Errors: an `.mdx` file; a `meta.json` that is not valid JSON or lists a missing page; a relative link or image to a missing file; a link to a missing heading anchor in a `.md` file (anchors computed with GitHub's slug rules: lowercase, spaces → `-`, punctuation other than `-` and `_` removed, duplicates get `-1`, `-2`).
- Warnings (never fail): a page not listed in an existing `meta.json` that has no `"..."` entry (fumadocs hides it from navigation); a page titled from its file name (no frontmatter title, no `# H1`).
- An empty or missing `docs/` folder passes.
- Run in CI and by `pnpm test`.

## Tests

### tests/docs/test_check_docs.py

- On a temporary docs tree: a valid tree passes; each error case is reported with the right file and line; warnings do not change the exit code; a link to `other.md#a-heading` passes only when that heading exists, and `#a-heading-1` matches the second identical heading; an empty folder passes.
- The real `docs/` folder passes (`check_docs.py docs/` exits 0).

### tests/web/docs/prepare-docs.test.ts

- On a fixture `docs/` tree: a page with `# Title` gets `title: Title` and loses that line; a page with frontmatter keeps it unchanged; a page without either gets the file-name title; `meta.json` and images are copied byte for byte; a missing `index.md` produces the generated index listing the top-level entries; `.sources.json` maps each build file to its original path.

### tests/web/docs/markdown.test.ts

- With a fixture source of three pages in two folders (one without description): `markdownForPage` starts with the title, includes `> description` only when set, and contains the body without frontmatter; relative images become absolute; `llmsTxt` lists the pages grouped by folder in navigation order with `.md` URLs; `llmsFullTxt` contains every page once.

### tests/web/docs/routes.test.ts

- The `docs-md` route returns `text/markdown` for `a/index`, the same content for `a`, and `404` for an unknown page. The rewrite pattern in `next.config.mjs` maps `/docs/a/b.md` → `/docs-md/a/b` (tested with `path-to-regexp`).
- `/api/search?query=bluetooth` returns the Bluetooth diagnosis page among the results (built from the real `docs/` folder).
