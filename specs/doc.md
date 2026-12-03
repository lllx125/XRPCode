# Doc

Deploys the repo's `docs/` folder as user documentation at `xrpcode.cornellcuprobotics.com/docs`, rendered with **fumadocs** on React Router (the site's framework, see Site) and **prerendered to static files**. Every page is also served as plain markdown (`/docs/<page>.md`) with an index (`/llms.txt`), so the Agent and any chatbot can read the docs without parsing HTML.

Scope (decision 2026-11-20, issue #20): this module is **only the deployment code** (build, rendering, navigation, search, raw markdown, checks). It writes no documentation content. Whatever markdown is in `docs/` is published as-is; existing pages are not modified, and pages need no special format beyond plain markdown.

Framework (decision 2026-11-20, issue #25): fumadocs' React Router SPA setup (the `react-router-spa` template of `create-fumadocs-app` 16.x): `ssr: false`, docs routes prerendered at build time, static search index searched in the browser. No server.

## Relevant code

- `web/scripts/prepare-docs.mjs` (copies `docs/` to `web/.docs-build/`, adding the frontmatter fumadocs needs)
- `web/source.config.ts` (fumadocs-mdx global config: `defineConfig()` defaults; imported by Site's `vite.config.ts` and by `prerender.ts`)
- `web/src/docs/source.ts` (fumadocs-mdx collection over `.docs-build`, fumadocs `loader()`, `llms()` helper)
- `web/src/docs/markdown.ts` (`markdownForPage`, URL helpers)
- `web/src/docs/pages.ts` (`docsPageExists`, from the build-time page list)
- `web/src/docs/prerender.ts` (`docsPrerenderPaths()`, used by `react-router.config.ts`)
- `web/src/docs/layout.shared.tsx` (fumadocs `baseOptions()`)
- `web/src/docs/mdx.tsx` (MDX components: fumadocs defaults)
- `web/src/docs/SearchDialog.tsx` (fumadocs search dialog with static search)
- `web/src/app/routes/docs.tsx` (rendered page, `/docs/*`)
- `web/src/app/routes/llms.txt.ts`, `llms-full.txt.ts`, `llms.mdx.ts` (raw markdown and indexes)
- `web/src/app/routes/search.ts` (`/api/search`: the static search index)
- `web/src/app/routes/docs-index.json.ts` (`/docs-index.json`: plain search index for the Agent)
- `web/vercel.json` entries (rewrites and headers; file owned by Site, entries specified here)
- `scripts/check_docs.py` (link checker, run in CI)

Tests: `tests/web/docs/*.test.ts`, `tests/docs/test_check_docs.py`.

## Imports

- `ThemeProvider` / `useTheme()` from Site; fumadocs' `RootProvider` is mounted by Site's `root.tsx` with `theme={{enabled: false}}`, and the `dark` class set by Site's provider styles fumadocs.
- Site's route table includes this module's routes; Site's `react-router.config.ts` calls `docsPrerenderPaths()`.
- No robot or app access: the docs are static.
- External: `fumadocs-core@16`, `fumadocs-ui@16`, `fumadocs-mdx` (latest; its Vite plugin `fumadocs-mdx/vite` is in Site's `vite.config.ts`), `gray-matter` (prepare script).

## Implementations

### What `docs/` may contain (accepted input)

- `.md` files (GitHub-flavored markdown). `.mdx` is rejected by `check_docs.py` (raw markdown must stay readable as-is).
- **Title** of a page, first match wins: frontmatter `title`; the first line `# Heading` (the usual GitHub style, as in the existing `docs/xrpcode-official-issues/*.md`); the file name (`wifi-setup.md` → "Wifi setup").
- **Description** (optional): frontmatter `description`; otherwise none (no text is invented).
- Folders: `index.md` is the folder's landing page (optional). `meta.json` (`{"title": "...", "pages": ["index", "..."]}`, fumadocs format) is optional and gives the order and folder title; without it pages are sorted by title and the folder title comes from `index.md`'s title or the folder name.
- Links between pages: relative links to `.md` files (`[B3](bluetooth.md#b3-...)`), as on GitHub. Images next to the pages, referenced relatively.

### web/scripts/prepare-docs.mjs

- Run by Site's `web/scripts/prepare.mjs` before `dev`, `build` and `test`; `pnpm dev` also starts it with `--watch` as a second process next to the dev server (re-runs on any change under `docs/`, using `fs.watch` with `recursive: true`).
- `XRPCODE_DOCS_DIR` overrides the source folder (tests). The module exports `prepareDocs({docsDir, buildDir, assetsDir})` so tests can call it directly.
- Deletes and recreates `web/.docs-build/` (gitignored), then for every file under `docs/`:
  - `.md`: parses existing frontmatter (`gray-matter`). If `title` is missing and the body's first non-empty line is `# X`, sets `title: X` and removes that line from the body (fumadocs renders the title itself, so it would show twice); otherwise uses the file-name title. Keeps any `description`. Writes the file with the completed frontmatter. The body is otherwise byte-for-byte unchanged.
  - Images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`): copied to `.docs-build/` (fumadocs-mdx bundles relative images in rendered pages) and to `web/public/docs-assets/<same path>` (gitignored; used by raw markdown).
  - Every other file (`meta.json`) is copied unchanged.
- If `docs/index.md` is missing, writes `.docs-build/index.md` with `title: XRPCode Docs` and a bullet list linking every top-level page and folder (by title), so `/docs` always exists. If `docs/` has no pages at all, the list is empty and the page says "No documentation yet."
- Writes `.docs-build/.sources.json` (`{ "<build path>": "<original docs/ path>" }`, for "Edit on GitHub") and `.docs-build/pages.json` (sorted list of page slugs, e.g. `["", "xrpcode-official-issues", "xrpcode-official-issues/bluetooth"]`).

### web/src/docs/source.ts

- Same structure as the fumadocs `react-router-spa` template's `app/lib/source.ts`:
  - `export const docs = defineDocs({ dir: ".docs-build", docs: { async: true, postprocess: { includeProcessedMarkdown: true } } })` (`fumadocs-mdx/macro`). Default frontmatter schema (`title` required, `description` optional); `prepare-docs.mjs` guarantees `title`. Docs files matched: `**/*.md`; meta files: `**/meta.json` only (`pages.json` and `.sources.json` live in the same folder and must not be parsed as meta).
  - `export const source = loader({ source: docs.toFumadocsSource(), baseUrl: "/docs" })`.
  - `export const docsLlms = createDocsLlms(source)` (`markdown.ts`; it is `llms(source, { renderPage: markdownForPage, renderUrl: item => publicMarkdownUrl(item.url) })`, kept in `markdown.ts` so tests can build it from a fixture loader without the MDX plugin) (fumadocs `llms()` from `fumadocs-core/source`: `/llms.txt` index, `/llms-full.txt` (pages joined with blank lines), `<page url>.md` per page, `<folder>/llms-full.txt` per top-level folder).
- Remark plugins: fumadocs defaults (GitHub-flavored markdown, heading ids with GitHub slug rules, relative `.md` links resolved to page URLs, relative images bundled).
- `pageFilePath(page) -> string | null`: the page's original path relative to `docs/` (from `.sources.json`; the generated index → `null`).

### web/src/docs/markdown.ts

- `SITE = "https://xrpcode.cornellcuprobotics.com"`.
- `createDocsLlms(source)`: see `source.ts`.
- `stripHeadingIds(markdown)`: removes the ` [#id]` suffix fumadocs adds to headings in processed markdown (applied by `markdownForPage` and `docs-index.json`).
- `markdownForPage(page): Promise<string>`: `# <title>\n\n` + (`> <description>\n\n` when set) + `Source: <SITE><page.url>\n\n` + `await page.data.getText("processed")` with relative image paths rewritten to `<SITE>/docs-assets/<path resolved against the page's folder>`. Relative `.md` links are kept (they resolve against the `.md` URL).
- `publicMarkdownUrl(path)`: `<SITE>` + `path` (fumadocs gives `/docs/a/b.md`; that public URL is served through the rewrite below).

### Rendered pages: web/src/app/routes/docs.tsx, layout.shared.tsx, mdx.tsx, SearchDialog.tsx

- `docs.tsx` follows the template's `routes/docs.tsx`: `loader` (runs at prerender time) finds `source.getPage(slugs)` (404 response if missing) and returns `{path, markdownUrl, pageTree}`; the component uses `useFumadocsLoader` and renders `DocsLayout` (`baseOptions()`, `tree`) with `DocsPage` (table of contents from `page.data.load()`; the loader awaits `load()` so prerendered HTML contains the body, and the content component sits in a `<Suspense>` so hydration keeps the server HTML while the lazy body loads in the browser; no `clientLoader`, which would prerender an empty fallback), `DocsTitle`, `DocsDescription` (only when set), `DocsBody` with the MDX body, `MarkdownCopyButton` and `ViewOptionsPopover` (both exported by `fumadocs-ui/layouts/docs/page`) (`markdownUrl` = `/docs/<page>.md`) and `ViewOptionsPopover` (Open as Markdown, Edit on GitHub: `https://github.com/lllx125/XRPCode/blob/main/docs/<pageFilePath>`, hidden for the generated index). `<title>` / `<meta name="description">` from the page. No OG image route (the template's `og.docs` is dropped).
- `layout.shared.tsx`: `baseOptions()` = nav title "XRPCode Docs" linking to `/`, GitHub URL `https://github.com/lllx125/XRPCode`, a link "Robots" to `/`.
- `SearchDialog.tsx`: the template's dialog with `useStaticSearch()` (`fumadocs-core/search/client`), which downloads `/api/search` once and searches in the browser.

### Prerendering: web/src/docs/prerender.ts

- `docsPrerenderPaths(): Promise<string[]>` (as the template's `react-router.config.ts`): every `/docs/<slug>` from `.docs-build/pages.json`, plus `"/llms.mdx" + path` for every path of `docsLlms.files()` that ends in `.md` or is a folder `llms-full.txt`, plus `/llms.txt`, `/llms-full.txt`, `/api/search`, `/docs-index.json`. It loads `source.ts` with Vite's `runnerImport` and the `fumadocsMdx()` plugin, as the template does.
- Output: static files in `build/client/` (`docs/<slug>/index.html`, `llms.mdx/docs/<slug>.md`, `llms.txt`, `api/search` JSON, …).

### Raw markdown and indexes

- Route modules (template code): `llms.txt.ts` → `docsLlms.serve("/llms.txt")`; `llms-full.txt.ts` → `docsLlms.serve("/llms-full.txt")`; `llms.mdx.ts` (`llms.mdx/*`) → `docsLlms.serve("/" + params["*"])` or 404.
- Public URLs, via `vercel.json` (Vercel serves static files first, then rewrites; `vercelDev` does the same in dev), in this order:
  - `{ "source": "/docs.md", "destination": "/llms.mdx/docs.md" }` and `{ "source": "/docs/index.md", "destination": "/llms.mdx/docs.md" }`
  - `{ "source": "/docs/(.*)/index\\.md", "destination": "/llms.mdx/docs/$1.md" }` (folder landing page, both forms work)
  - `{ "source": "/docs/(.*)\\.md", "destination": "/llms.mdx/docs/$1.md" }`
  - Headers: `/llms.mdx/(.*)` → `Content-Type: text/markdown; charset=utf-8`; `/llms.txt`, `/llms-full.txt` → `text/plain; charset=utf-8`; both plus `/docs-index.json` and `/api/search` → `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=300`.
- An unknown `/docs/x.md` reaches the SPA fallback, whose not-found page lists `/llms.txt`.

### web/src/app/routes/search.ts and docs-index.json.ts

- `search.ts` (template, a `loader` that returns `staticGET()`): `createFromSource(source, { language: "english" }).staticGET()` → the Orama index JSON at `/api/search`, used by the docs search box.
- `docs-index.json.ts`: a plain index for non-browser clients (the Agent's `docs_search`): `[{ title, description, url: publicMarkdownUrl(...), headings: string[], text }]` per page, `text` = the processed markdown. Plain JSON, so any client can search it without Orama.

### web/src/docs/pages.ts

- `docsPageExists(slug: string): boolean`: `slug` is in `.docs-build/pages.json` (imported at build time). Used by Site (Help menu's Privacy entry).

### scripts/check_docs.py

- `check_docs.py [docs_dir]` (default `docs/`). Walks the folder and prints `file:line: error|warning: message`; exit 1 if any error.
- Errors: an `.mdx` file; a `meta.json` that is not valid JSON or lists a missing page; a relative link or image to a missing file; a link to a missing heading anchor in a `.md` file (anchors computed with GitHub's slug rules: lowercase, spaces → `-`, punctuation other than `-` and `_` removed, duplicates get `-1`, `-2`).
- Warnings (never fail): a page not listed in an existing `meta.json` that has no `"..."` entry (fumadocs hides it from navigation); a page titled from its file name (no frontmatter title, no `# H1`).
- An empty or missing `docs/` folder passes.
- Run in CI and by the root script `pnpm test:py` (stays Python: it is a small standalone script with no shared code).

## Tests

### tests/docs/test_check_docs.py

- On a temporary docs tree: a valid tree passes; each error case is reported with the right file and line; warnings do not change the exit code; a link to `other.md#a-heading` passes only when that heading exists, and `#a-heading-1` matches the second identical heading; an empty folder passes.
- The real `docs/` folder passes (`check_docs.py docs/` exits 0).

### tests/web/docs/prepare-docs.test.ts

- On a fixture `docs/` tree: a page with `# Title` gets `title: Title` and loses that line; a page with frontmatter keeps it unchanged; a page without either gets the file-name title; `meta.json` is copied byte for byte; images go to `.docs-build/` and `public/docs-assets/`; a missing `index.md` produces the generated index listing the top-level entries; `.sources.json` and `pages.json` are correct.

### tests/web/docs/markdown.test.ts

- Test files that start Vite (`prerender.ts`) use `// @vitest-environment node`: esbuild does not work under jsdom.

- With a fixture source of three pages in two folders (one without description): `markdownForPage` starts with the title, includes `> description` only when set, contains the `Source:` line and the body without frontmatter; relative images become `<SITE>/docs-assets/...`; `docsLlms.serve("/llms.txt")` lists every page with `<SITE>/docs/<path>.md` links; `/llms-full.txt` contains every page once; `docsLlms.files()` and `docsPrerenderPaths()` include every page's `.md` path.

### tests/web/docs/build.test.ts (runs `react-router build` on the fixture docs once; slow suite, only when `XRPCODE_BUILD_TESTS=1` because it needs every other site module)

- `build/client/` contains `docs/<slug>/index.html` for each fixture page, `llms.mdx/docs/<slug>.md`, `llms.txt`, `llms-full.txt`, `api/search`, `docs-index.json`; `docs-index.json` has one entry per page with `.md` URLs.
- Through `matchVercelRule` (Site): `/docs/a/b.md`, `/docs/a/index.md` and `/docs/a.md` map to existing files in `build/client/`.
- A search for `bluetooth` with the static Orama index (`fumadocs-core/search` client API in Node) returns the Bluetooth diagnosis page (real `docs/` folder).
