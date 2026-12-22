# Doc

Deploys the repo's `docs/` folder as user documentation at `xrpcode.cornellcuprobotics.com/docs`, rendered with **fumadocs** on React Router (the site's framework, see Site) and **prerendered to static files**. Every page is also served as plain markdown (`/docs/<page>.md`) with an index (`/llms.txt`), so the Agent and any chatbot can read the docs without parsing HTML.

Scope (decision 2026-11-20, issue #20): this module is **only the deployment code** (build, rendering, navigation, search, raw markdown, checks). It writes no documentation content. Whatever markdown is in `docs/` is published as-is; existing pages are not modified, and pages need no special format beyond plain markdown.

Framework (decision 2026-11-20, issue #25): fumadocs' React Router SPA setup (the `react-router-spa` template of `create-fumadocs-app` 16.x): `ssr: false`, docs routes prerendered at build time, static search index searched in the browser. No server.

## Relevant code

- `web/scripts/prepare-docs.mjs` (copies `docs/` to `web/.docs-build/`, adding the frontmatter fumadocs needs)
- `web/source.config.ts` (fumadocs-mdx global config: `defineConfig()` defaults; imported by Site's `vite.config.ts` and by `prerender.ts`)
- `web/src/docs/source.ts` (fumadocs-mdx collection over `.docs-build`, fumadocs `loader()`, `llms()` helper)
- `web/src/docs/markdown.ts` (`markdownForPage`, URL helpers)
- `web/src/docs/stale.ts` (`reloadForMissingPage`, recovery for tabs running an older deploy)
- `web/src/docs/links.ts` (`docsLinkHref`, page links in bodies)
- `web/src/docs/prerender.ts` (`docsPrerenderPaths()`, used by `react-router.config.ts`)
- `web/src/docs/layout.shared.tsx` (fumadocs `baseOptions()`)
- `web/src/docs/docs-agent.tsx` (Agent sidebar next to the docs, #195)
- `web/src/docs/mdx.tsx` (MDX components: fumadocs defaults)
- `web/src/docs/SearchDialog.tsx` (fumadocs search dialog with static search)
- `web/src/app/routes/docs.tsx` (rendered page, `/docs/*`)
- `web/src/app/routes/llms.txt.ts`, `llms-full.txt.ts`, `llms.mdx.ts` (raw markdown and indexes)
- `web/src/app/routes/search.ts` (`/api/search`: the static search index)
- `web/src/app/routes/docs-index.json.ts` (`/docs-index.json`: plain search index for the Agent)
- `web/vercel.json` entries (rewrites and headers; file owned by Site, entries specified here)
- `scripts/check_docs.py` (link checker, run in CI)
- `scripts/import_official_docs.py` + `scripts/requirements-docs-import.txt` (Official docs import: dev tool that writes `docs/xrp-official-docs/`)

Tests: `tests/web/docs/*.test.ts`, `tests/docs/test_check_docs.py`, `tests/docs/test_import_official_docs.py`.

## Imports

- `useAgentSidebarOpen()`, `readLastRobot()`, `useMediaQuery()`, `PHONE_QUERY` from Site; `probeApp()` from Connection; `<AgentSidebar>` from Agent (#195).
- `ThemeProvider` / `useTheme()` from Site; fumadocs' `RootProvider` is mounted by Site's `root.tsx` with `theme={{enabled: false}}`, and the `dark` class set by Site's provider styles fumadocs.
- Site's route table includes this module's routes; Site's `react-router.config.ts` calls `docsPrerenderPaths()`.
- No robot or app access: the docs are static.
- External: `fumadocs-core@16`, `fumadocs-ui@16`, `fumadocs-mdx` (latest; its Vite plugin `fumadocs-mdx/vite` is in Site's `vite.config.ts`), `gray-matter` (prepare script).

## Implementations

### What `docs/` may contain (accepted input)

- `.md` files (GitHub-flavored markdown). `.mdx` is rejected by `check_docs.py` (raw markdown must stay readable as-is).
- **Title** of a page, first match wins: frontmatter `title`; the first line `# Heading` (the usual GitHub style, as in the existing `docs/xrpcode-official-issues/*.md`); the file name (`wifi-setup.md` → "Wifi Setup"). Every title shown on the site is **title-cased** at build time (`titleCase`, below), like a book title (decision 2026-12-03, issue #54).
- **Description** (optional): frontmatter `description`; otherwise none (no text is invented).
- Folders: `index.md` is the folder's landing page (optional). `meta.json` (`{"title": "...", "pages": ["index", "..."]}`, fumadocs format) is optional and gives the order and folder title; without it pages are sorted by title and the folder title comes from `index.md`'s title or the folder name.
- `docs/index.md` is the **Getting Started** page (`# Getting Started`): a short introduction to the docs, what each top-level section contains, with links to them; an **XRPCode source & issues** section linking the public GitHub repository (`https://github.com/lllx125/XRPCode`) and issue tracker (`https://github.com/lllx125/XRPCode/issues`) (#199); and an **Official XRP resources** section linking the official XRPCode editor (https://xrpcode.wpi.edu), the XRP site (https://experiential.bot), the official XRP User's Guide (https://xrpusersguide.readthedocs.io/en/latest/) and the XRPLib API docs (https://open-stem.github.io/XRP_MicroPython/). Written by hand.
- Links between pages: relative links to `.md` files (`[B3](bluetooth.md#b3-...)`), as on GitHub. Images next to the pages, referenced relatively.

### web/scripts/prepare-docs.mjs

- Run by Site's `web/scripts/prepare.mjs` before `dev`, `build` and `test`; `pnpm dev` also starts it with `--watch` as a second process next to the dev server (re-runs on any change under `docs/`, using `fs.watch` with `recursive: true`).
- `XRPCODE_DOCS_DIR` overrides the source folder (tests). The module exports `prepareDocs({docsDir, buildDir, assetsDir})` so tests can call it directly.
- Deletes and recreates `web/.docs-build/` (gitignored), then for every file under `docs/`:
  - `.md`: parses existing frontmatter (`gray-matter`). If `title` is missing and the body's first non-empty line is `# X`, sets `title: X` and removes that line from the body (fumadocs renders the title itself, so it would show twice); otherwise uses the file-name title. The title (also one given in frontmatter) is passed through `titleCase`. Keeps any `description`. A file whose frontmatter `title` is already title-cased is kept byte for byte; otherwise it is written with the completed frontmatter, the body unchanged.
  - Images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`): copied to `.docs-build/` (fumadocs-mdx bundles relative images in rendered pages) and to `web/public/docs-assets/<same path>` (gitignored; used by raw markdown).
  - `meta.json`: written with its `title` and each separator entry of `pages` (`"---Text---"`) passed through `titleCase`; everything else unchanged (2-space JSON). Invalid JSON is copied unchanged (reported by `check_docs.py`).
  - Every other file is copied unchanged.
- `titleCase(text: string): string` (exported): splits on spaces; each word that has no uppercase letter gets its first letter uppercased (each `-`-separated part too: `wi-fi` → `Wi-Fi`), except the minor words `a an the and but or nor for of on in at to by as via vs` when not the first or last word. Words that already contain an uppercase letter (`XRP`, `XRPLib`, `BLE`, `iPad`) and words starting with a non-letter (`/law.py`, `` `code` ``) are unchanged. `titleFromName` returns `titleCase` of the name with `-`/`_` turned into spaces.
- If `docs/index.md` is missing, writes `.docs-build/index.md` with `title: Getting Started` and a bullet list linking every top-level page and folder (by title), so `/docs` always exists. If `docs/` has no pages at all, the list is empty and the page says "No documentation yet."
- Writes `.docs-build/.sources.json` (`{ "<build path>": "<original docs/ path>" }`, for "Edit on GitHub") and `.docs-build/pages.json` (sorted list of page slugs, e.g. `["", "xrpcode-official-issues", "xrpcode-official-issues/bluetooth"]`).

### web/src/docs/source.ts

- Same structure as the fumadocs `react-router-spa` template's `app/lib/source.ts`:
  - `export const docs = defineDocs({ dir: ".docs-build", docs: { async: true, postprocess: { includeProcessedMarkdown: true } } })` (`fumadocs-mdx/macro`). Default frontmatter schema (`title` required, `description` optional); `prepare-docs.mjs` guarantees `title`. Docs files matched: `**/*.md`; meta files: `**/meta.json` only (`pages.json` and `.sources.json` live in the same folder and must not be parsed as meta).
  - `export const source = loader({ source: docs.toFumadocsSource(), baseUrl: "/docs" })`.
  - `export const docsLlms = createDocsLlms(source)` (`markdown.ts`; it is `llms(source, { renderPage: markdownForPage, renderUrl: item => publicMarkdownUrl(item.url) })`, kept in `markdown.ts` so tests can build it from a fixture loader without the MDX plugin) (fumadocs `llms()` from `fumadocs-core/source`: `/llms.txt` index, `/llms-full.txt` (pages joined with blank lines), `<page url>.md` per page, `<folder>/llms-full.txt` per top-level folder).
- Remark plugins: fumadocs defaults (GitHub-flavored markdown, heading ids with GitHub slug rules, relative images bundled). Relative `.md` links are **not** resolved by the defaults (the compiled MDX keeps `href: "bluetooth.md"`, which React Router resolves against the current URL to the raw-markdown URL; issue #63): `docs.tsx` resolves them, see Rendered pages.
- `pageFilePath(page) -> string | null`: the page's original path relative to `docs/` (from `.sources.json`; the generated index → `null`).

### web/src/docs/markdown.ts

- `SITE = "https://xrpcode.cornellcuprobotics.com"`.
- `createDocsLlms(source)`: see `source.ts`.
- `stripHeadingIds(markdown)`: removes the ` [#id]` suffix fumadocs adds to headings in processed markdown (applied by `markdownForPage` and `docs-index.json`).
- `markdownForPage(page): Promise<string>`: `# <title>\n\n` + (`> <description>\n\n` when set) + `Source: <SITE><page.url>\n\n` + `await page.data.getText("processed")` with relative image paths rewritten to `<SITE>/docs-assets/<path resolved against the page's folder>`. Relative `.md` links are kept (they resolve against the `.md` URL).
- `publicMarkdownUrl(path)`: `<SITE>` + `path` (fumadocs gives `/docs/a/b.md`; that public URL is served through the rewrite below).

### Rendered pages: web/src/app/routes/docs.tsx, layout.shared.tsx, mdx.tsx, SearchDialog.tsx

- `docs.tsx` follows the template's `routes/docs.tsx`: `loader` (runs at prerender time) finds `source.getPage(slugs)` (404 response if missing) and returns `{path, markdownUrl, pageTree}`; the component uses `useFumadocsLoader` and renders `DocsLayout` (`baseOptions()`, `tree`) with `DocsPage` (table of contents from `page.data.load()`; the loader awaits `load()` so prerendered HTML contains the body, and the content component sits in a `<Suspense>` so hydration keeps the server HTML while the lazy body loads in the browser; no `clientLoader`, which would prerender an empty fallback), `DocsTitle`, `DocsDescription` (only when set), `DocsBody` with the MDX body, `MarkdownCopyButton` and `ViewOptionsPopover` (both exported by `fumadocs-ui/layouts/docs/page`) (`markdownUrl` = `/docs/<page>.md`) and `ViewOptionsPopover` (Open as Markdown, Edit on GitHub: `https://github.com/lllx125/XRPCode/blob/main/docs/<pageFilePath>`, hidden for the generated index). `<title>` / `<meta name="description">` from the page. No OG image route (the template's `og.docs` is dropped).
- Links in page bodies (issue #63): `DocsContent` renders the body with `getMDXComponents({ a: DocsLink })`, where `DocsLink` is fumadocs' default `a` with `href = docsLinkHref(href, h => source.resolveHref(h, page))`. `docsLinkHref(href, resolve)` in `web/src/docs/links.ts`: an href with a scheme (`https:`, `mailto:`), starting with `#` or `/`, or empty is returned unchanged; otherwise it is made explicitly relative (`./` prepended unless it starts with `./` or `../`) and passed to `resolve` (fumadocs resolves only `./`/`../` hrefs, against the page's **file** path, to the target page's URL plus `#hash`); if `resolve` returns its input unchanged (no such page, e.g. a non-page file) the original href is returned.
- Page missing from the client bundle (decision 2026-12-03, issue #48): a tab still running an older deploy's JS can navigate client-side to a page added by a newer deploy (the `.data` comes from the new deploy, the docs collection from the old bundle). The content component must not throw: when `source.getPages()` has no page with the loader's `path`, it renders `<StaleDocsPage path>`, which calls `reloadForMissingPage(path)` from `web/src/docs/stale.ts` in an effect and meanwhile shows "Loading the latest docs…".
  - `reloadForMissingPage(path, storage = sessionStorage, reload = () => location.reload()): boolean`: if `storage` has no key `xrpcode-docs-reload:<path>`, sets it and calls `reload()` (the full load fetches the new deploy's assets), returns `true`; otherwise (already reloaded once for this path: the page really is missing) removes the key and returns `false`, and the component shows "This page could not be loaded." with a link to `/docs`. Storage errors (private mode) count as "already reloaded" so it never loops.
- `layout.shared.tsx`: `baseOptions()` = nav title "XRPCode" linking to `/` (the robot selection page); no GitHub URL and no extra links; `themeSwitch: {enabled: false}` (the docs follow the site theme, set by Site's toggle or the OS; decision 2026-12-03, issue #53). Browser `<title>` of a page: `<page title> - XRPCode`.
- `docs-agent.tsx` (#195): the Agent sidebar next to every docs page, for the robot whose page was open last, on laptops with the app running only (not `useMediaQuery(PHONE_QUERY)`), with the same open/closed state as on the robot pages (`useAgentSidebarOpen()` from Site).
  - The docs route stays outside `ConnectionProvider`: reading the docs must not probe the local app. Only a browser that has already used a robot through the app (`readLastRobot()` is set, on a laptop) calls `probeApp()`: when the page loads and when the window gets the focus again. Nothing is read before the first effect, so prerendered pages contain neither button nor panel.
  - `useDocsAgent(): { button: ReactNode; aiChat: AIChatOptions | undefined }`: `docs.tsx` passes `button` as the layout's `nav.children` (next to the "XRPCode" title) and `aiChat` to `DocsLayout`. `aiChat` is fumadocs' own slot for a chat panel: beside the page on wide windows (it covers the table of contents), floating over it on narrow ones. No last robot or no app → `button` is `null` and `aiChat` is `undefined`.
  - `button`: the TopBar's agent button (`Sparkles`, `aria-label="Agent sidebar"`, `aria-pressed`).
  - Panel (rendered only while open): Agent's lazy `<AgentSidebar robot={lastRobot} onClose>`.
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

### scripts/check_docs.py

- `check_docs.py [docs_dir]` (default `docs/`). Walks the folder and prints `file:line: error|warning: message`; exit 1 if any error.
- Errors: an `.mdx` file; a `meta.json` that is not valid JSON or lists a missing page; a relative link or image to a missing file; a link to a missing heading anchor in a `.md` file (anchors computed with GitHub's slug rules: lowercase, spaces → `-`, punctuation other than `-` and `_` removed, duplicates get `-1`, `-2`).
- Warnings (never fail): a page not listed in an existing `meta.json` that has no `"..."` entry (fumadocs hides it from navigation); a page titled from its file name (no frontmatter title, no `# H1`).
- An empty or missing `docs/` folder passes.
- Run in CI and by the root script `pnpm test:py` (stays Python: it is a small standalone script with no shared code).

### Official docs import: scripts/import_official_docs.py

Decision (2026-12-03, issue #46): the site also serves a cached copy of Open-STEM's official XRP docs, converted from their Sphinx (reStructuredText) sources to Markdown. This is the one content-writing tool of this module; it is a **dev tool run by hand** (`python3 scripts/import_official_docs.py`), never by `prepare.mjs` or the Vercel build, and its output is committed so every refresh is a reviewable diff.

- Sources (each cloned with `git clone --depth 1` into a temporary folder; `--src NAME=PATH` uses a local checkout instead, for tests and offline runs):
  - `users-guide`: `https://github.com/Open-STEM/XRPUsersGuide` (Sphinx root `.`), license GPL-3.0, official site `https://xrpusersguide.readthedocs.io/en/latest/`, folder title "XRP User's Guide".
  - `xrplib`: `https://github.com/Open-STEM/XRP_MicroPython` (Sphinx root `docs/`; autodoc imports `XRPLib` from the repo root and `literalinclude`s `XRPExamples/`, both present in the clone), license GPL-3.0 (repo `LICENSE.txt`) with the doc pages also marked MIT (`Copyright (c) 2023 Open STEM Authors for WPI`; the MIT notice is kept on the section home), official site `https://open-stem.github.io/XRP_MicroPython/`, folder title "XRPLib API".
  - Not imported: `IntroToRobotics` / `IntroToRoboticsV2` (no license). Our repo is GPL-3.0, so both imported sources are compatible.
- Requirements: Python ≥ 3.10 with `scripts/requirements-docs-import.txt` (pinned: `sphinx`, `sphinx-markdown-builder`, plus the upstream extensions `sphinx_design`, `sphinxcontrib-youtube`, `sphinxcontrib-video`, `sphinx-tabs`, `sphinx-rtd-theme`, and `pillow` for images). The script exits with a message naming the requirements file if `sphinx_markdown_builder` is missing.
- Output: `docs/xrp-official-docs/` is deleted and rewritten:
  - `meta.json`: `{"title": "XRP Official Docs", "pages": ["index", "users-guide", "xrplib"]}`.
  - `index.md` (section home): `# XRP Official Docs`, then a notice that these pages are a **cached copy that may be out of date**, linking each source's official site as the up-to-date version; a table of sources (title link to the folder, official site, upstream repo, commit short SHA, import date `YYYY-MM-DD`, license); the license notices (both GPL-3.0, like this repo; plus the MIT notice text for XRPLib's doc pages); a note that pages must not be edited here (re-run the script).
  - `<source>/`: one `.md` per upstream page, **flattened** to the folder root under the page's base name (`course/building_nano/nano.rst` → `nano.md`; a duplicate base name exits with an error). Images keep their upstream relative path inside the folder (`course/images/XRP.jpg`) and only referenced images are copied, downscaled to at most 1000 px wide and re-encoded in the same format (JPEG quality 80, optimized PNG/GIF; the original bytes are kept when that is not smaller), so the committed folder stays small. Animated GIFs (several MB each, they do not shrink) are not copied: their links point to `https://raw.githubusercontent.com/Open-STEM/<repo>/<full commit SHA>/<path>` instead.
  - `<source>/meta.json`: `title` = the folder title; `pages` from the upstream root `index.rst` toctrees in order, each toctree `:caption:` becoming a fumadocs separator `"---Caption---"` before its pages (an entry `self` or an external `Name <url>` entry is skipped); upstream pages in no toctree are appended at the end under `"---Other---"`. The upstream root page becomes `index.md` unless it is only a redirect (it contains `http-equiv=refresh`): then `index.md` is generated as the folder title, the cached-copy notice, and a bullet list of the folder's pages by title.
- Sphinx run: `sphinx-build -b markdown -q -c <tmp>` on the upstream Sphinx root, where `<tmp>/conf.py` is a generated wrapper that executes the upstream `conf.py` with the working directory set to its folder (upstream `sys.path` tricks use relative paths), then appends `sphinx_markdown_builder` and the script's own translator extension `_official_docs_md` (written to `<tmp>`, which is on `sys.path`) to `extensions` and clears `templates_path` and `html_static_path` (HTML only). The translator subclasses `sphinx_markdown_builder.translator.MarkdownTranslator` (registered with `app.set_translator("markdown", ..., override=True)`) and adds:
  - `youtube` node → `[Video on YouTube](https://www.youtube.com/watch?v=<id>)`; `video_node` → `[Video](<url>)` for an http(s) source, else skipped.
  - generic `admonition` → a block quote whose first line is `**<title>**`.
  - `caption` (code-block and figure captions) → an italic paragraph.
  - `raw` HTML: each `<img src="X">` becomes `![](P)` with `P` = `X` resolved from the page's source folder and made relative to the Sphinx root (so step 1 below treats it like any image); everything else in raw blocks (scripts, `<div>`, `<br>`) and `meta` are skipped.
- Post-processing of each generated page (pure functions, unit-tested; applied in this order):
  1. `rewrite_links(md, page_dir, page_map)`: every markdown link or image target that is not absolute (`scheme:`) or an in-page anchor is resolved from the Sphinx source root (sphinx-markdown-builder writes root-relative targets); page targets (`x.md`, the docname in `page_map`) become the flattened file name; image targets are kept relative to the folder; a target that resolves to neither (`genindex.md`, `search.md`, `py-modindex.md`, missing files) is unlinked (`[text](t)` → `text`, `![alt](t)` dropped).
  2. `strip_html(md)`: removes `<!-- ... -->` comments, `<a id="..."></a>` lines, and the `: ` marker of definition-list lines outside code fences (not GFM; the definition becomes a plain line under the term); and maps code-fence languages to ones the site's highlighter loads (an unknown Shiki language fails the build): `default` (Sphinx's default, Python), `python3`, `py`, `pycon` → `python`; `console` → `shell`; `sh` → `bash`; kept as-is: `python`, `text`, `json`, `bash`, `shell`, `javascript`, `typescript`, `c`, `cpp`, `yaml`; anything else → `text`.
  3. `normalize_headings(md)`: the first `# H1` becomes the title (removed from the body); every later heading of any level gets one more `#` (capped at `######`), so Sphinx's sibling top-level sections nest under the title. A page without H1 uses its base name as title.
  4. `fix_anchors(pages)`: across the folder, a link `#anchor` or `other.md#anchor` whose anchor is not a heading slug of the target (GitHub rules, same as `check_docs.py`) is unlinked (autodoc cross-references like `#XRPLib.encoder.Encoder`).
  5. Frontmatter `title: <title>` is added, then a first body line `> Cached copy of [<page title>](<official page URL>) from the official <folder title>; it may be out of date.` (official page URL = official site + upstream docname + `.html`).
- After writing, runs `check_docs.py docs/xrp-official-docs` and exits with its status.

## Tests

### tests/docs/test_check_docs.py

- On a temporary docs tree: a valid tree passes; each error case is reported with the right file and line; warnings do not change the exit code; a link to `other.md#a-heading` passes only when that heading exists, and `#a-heading-1` matches the second identical heading; an empty folder passes.
- The real `docs/` folder passes (`check_docs.py docs/` exits 0).

### tests/docs/test_import_official_docs.py

- Imports the script as a module (no Sphinx needed for these tests).
- `rewrite_links`: a root-relative image `course/images/a.png` stays `course/images/a.png`; `course/driving.md` maps to `driving.md`; `genindex.md` is unlinked keeping the text; a missing image is dropped; `https://` links and `#x` anchors are unchanged.
- `strip_html` removes comments and `<a id>` lines only.
- `normalize_headings`: returns the first H1 as title and demotes later headings (`# B` → `## B`, `## C` → `### C`, `###### D` stays); a page without H1 returns no title.
- `fix_anchors`: `#xrplib.encoder.Encoder` without a matching heading is unlinked; `#heading-text` and `other.md#heading-text` with a matching heading are kept.
- Toctree parsing on a fixture `index.rst` (captions, `self`, external entries, hidden option) gives the expected `pages` list with separators; a redirect root is detected.
- The committed `docs/xrp-official-docs/` passes `check_docs.py` (covered by `tests/docs/test_check_docs.py`'s real-folder case).

### tests/web/docs/prepare-docs.test.ts

- On a fixture `docs/` tree: a page with `# Title` gets `title: Title` and loses that line; a page with title-cased frontmatter keeps it byte for byte; frontmatter `title: setting up the robot` becomes `Setting Up the Robot`; a page without either gets the file-name title; `meta.json` gets its `title` and `---separator---` entries title-cased, other fields unchanged; `titleCase`: `"using a game pad"` → `"Using a Game Pad"`, `"wi-fi and firmware"` → `"Wi-Fi and Firmware"`, `"XRPLib API"` unchanged, `"what is /law.py"` → `"What Is /law.py"`; images go to `.docs-build/` and `public/docs-assets/`; a missing `index.md` produces the generated index (`title: Getting Started`) listing the top-level entries; `.sources.json` and `pages.json` are correct.

### tests/web/docs/links.test.ts

- `docsLinkHref` with a fake `resolve` mapping `./bluetooth.md` → `/docs/issues/bluetooth`, `./users-guide/index.md` → `/docs/x/users-guide`, `../a.md#h` → `/docs/a#h`: `bluetooth.md` and `./bluetooth.md` give `/docs/issues/bluetooth`; `users-guide/index.md` gives `/docs/x/users-guide`; `../a.md#h` gives `/docs/a#h`; `https://x/y.md`, `mailto:a@b`, `#top`, `/docs/z` and `""` are unchanged and `resolve` is not called; an unresolved `file.py` is returned as `file.py`.

### tests/web/docs/docs-agent.test.tsx

- No last robot, or a phone → `probeApp` is never called and there is no button; app not running → no button.
- App running: the button opens the last robot's sidebar and stores `"open"`; closing removes it; a stored `"open"` shows the panel at once. Focusing the window after the app started shows the button.

### tests/web/docs/stale.test.ts

- `reloadForMissingPage`: with an empty in-memory storage, calls `reload` once, sets the key and returns `true`; a second call for the same path does not reload, removes the key and returns `false`; another path reloads again; a storage whose `getItem` throws returns `false` without reloading.

### tests/web/docs/markdown.test.ts

- Test files that start Vite (`prerender.ts`) use `// @vitest-environment node`: esbuild does not work under jsdom.

- With a fixture source of three pages in two folders (one without description): `markdownForPage` starts with the title, includes `> description` only when set, contains the `Source:` line and the body without frontmatter; relative images become `<SITE>/docs-assets/...`; `docsLlms.serve("/llms.txt")` lists every page with `<SITE>/docs/<path>.md` links; `/llms-full.txt` contains every page once; `docsLlms.files()` and `docsPrerenderPaths()` include every page's `.md` path.

### tests/web/docs/build.test.ts (runs `react-router build` on the fixture docs once; slow suite, only when `XRPCODE_BUILD_TESTS=1` because it needs every other site module)

- `build/client/` contains `docs/<slug>/index.html` for each fixture page, `llms.mdx/docs/<slug>.md`, `llms.txt`, `llms-full.txt`, `api/search`, `docs-index.json`; `docs-index.json` has one entry per page with `.md` URLs.
- Through `matchVercelRule` (Site): `/docs/a/b.md`, `/docs/a/index.md` and `/docs/a.md` map to existing files in `build/client/`.
- A search for `bluetooth` with the static Orama index (`fumadocs-core/search` client API in Node) returns the Bluetooth diagnosis page (real `docs/` folder).
