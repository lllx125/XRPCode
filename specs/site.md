# Site

The website frame at `xrpcode.cornellcuprobotics.com` (static site on Vercel, built with **Vite + React Router**): the repository's pnpm workspace skeleton, the project skeleton under `web/`, the root layout, the home page, and the robot page `/(name)-(short id)`, whose **top bar** links to one **subpage per module** (decision 2026-11-20). It also builds the robot-page bundle that robots serve to phones over Wi-Fi.

The Site contains no feature logic: every subpage renders one component exported by its module. It also owns the cross-cutting UI: languages (i18n, browser-detected) and the light/dark theme toggle. XRPWeb's Settings dialog, Help menu and changelog popup were dropped (issues #51, #52; 2026-12-03): the docs are linked from the home header and the theme is the only setting.

Decision (2026-11-20, issue #25): **Vite instead of Next.js**, like XRPWeb, so XRPWeb's Monaco / Pyright / Blockly code and its Vite settings are reused as they are. The site needs no server: robot work runs in the browser or the local app, docs are prerendered to static files, and download links are Vercel redirects.

## Relevant code

- `LICENSE` (GPL-3.0, repo root; decision 2026-11-20: the site reuses GPL-3.0 code from the official XRPCode / XRPWeb)
- Workspace skeleton (repo root): `package.json` (private, scripts below), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `eslint.config.js`; `core/package.json` and `core/tsconfig.json` (package `@xrpcode/core`; its source files belong to Connection, Coding Panel and Agent). `.npmrc` belongs to App shell, `app/package.json` to App shell.
- `web/package.json`, `web/vite.config.ts`, `web/react-router.config.ts`, `web/tsconfig.json`, `web/src/app.css` (Tailwind 4 entry)
- `web/scripts/prepare.mjs` (runs every generator before `dev`, `build` and `test`)
- `web/vercel.json` (redirects, rewrites, headers; the only hosting config)
- `web/vite-plugins/vercel-dev.ts` (applies `vercel.json` rules in `vite dev` / `vite preview`)
- `web/src/app/root.tsx` (root layout and providers)
- `web/src/app/routes.ts` (route table)
- `web/src/app/routes/app-providers.tsx` (pathless layout route: robot providers for `/`, `/download` and `/robot/:slug/*`)
- `web/src/app/routes/home.tsx` (home page `/`)
- `web/src/app/routes/download.tsx` (Download page `/download`)
- `web/src/site/SiteHeader.tsx` (header of the home and Download pages)
- `web/src/site/media.ts` (`useMediaQuery`)
- `web/src/site/CupLogo.tsx` (`CupLogo`, `CupLogoLink`, `CUP_HOME_URL`: the Cornell Cup Robotics logo link in the header bars)
- `web/src/site/immersive.tsx` (`ImmersiveContext`, `useImmersive`)
- `web/src/app/routes/robot.tsx` (robot shell `/robot/:slug`: resolves the robot, top bar)
- `web/src/app/routes/legacy-robot.tsx` (redirects old `/<slug>[/<tab>]` links to `/robot/...`)
- `web/src/app/routes/robot-index.tsx` (redirect to the default subpage)
- `web/src/app/routes/code.tsx`, `control.tsx`, `twin.tsx`, `agent.tsx`, `connection.tsx` (subpages)
- `web/src/app/routes/not-found.tsx`
- `web/src/site/RobotContext.tsx` (`RobotContext`, `useCurrentRobot()`)
- `web/src/site/TopBar.tsx` (robot top bar / phone bottom bar)
- `web/src/site/RobotPicker.tsx` (several robots match the URL)
- `web/src/site/theme.tsx` (`ThemeProvider`, `useTheme()`)
- `web/src/site/routes.ts` (subpage list, reserved paths)
- `web/src/site/i18n.ts` (i18next instance; XRPWeb's translations + ours)
- `web/src/site/locales/en/xrpcode.json` (strings XRPWeb does not have)
- `web/src/vendor/xrpweb/locales/{en,es}/{en,es}.json`, `blockly.json` (vendored by Coding Panel's `vendor-xrpweb.mjs`, unchanged)
- `web/src/robot-page/main.tsx` (entry of the robot-page bundle)
- `web/vite.robot-page.config.ts` (second Vite build: the robot-page bundle)
- `web/vite.monaco.ts` (`monacoViteSettings()`: Monaco/@codingame Vite settings shared by both builds, issue #87)

Tests: `tests/web/site/*.test.ts(x)`.

## Imports

- `ConnectionProvider`, `useConnection()`, `useRobot(slug)` from Connection (`web/src/connection/react.tsx`); `formatSlug`, `RobotSummary`, `RobotSession`, `ConnectionState` from Connection (`@xrpcode/core`).
- `<UpdatePrompt>` from Robot setup (`web/src/robot-setup/UpdatePrompt.tsx`).
- Generator scripts run by `prepare.mjs`: `vendor-xrpweb.mjs` (Coding Panel), `prepare-docs.mjs` (Doc), `fetch-xrp-firmware.mjs` and `gen-firmware-manifests.mjs` (Robot setup), `gen-service-files.mjs` (XRP local).
- `<ConnectionPanel>`, `<ConnectionTab>`, `<ConnectPrompt>`, `<RobotCard>` from Connection.
- `<CodingPanel robot>` from Coding Panel (`web/src/coding/CodingPanel.tsx`).
- `<ControlPanel robot>` from Control Panel (`web/src/control/ControlPanel.tsx`).
- `<DigitalTwin robot>` and `<TwinThumbnailProvider>` from Digital Twin (`web/src/twin/`).
- `<AgentChat robot>` from Agent (`web/src/agent/AgentChat.tsx`).
- `<ControlBridge robot>` and `useControl()` from Control Panel (`web/src/control/ControlBridge.tsx`).
- `docsPageExists(slug)` from Doc (`web/src/docs/pages.ts`).
- Doc's route modules (`docs.tsx`, `llms*.ts`, `search.ts`) and prerender list (`docsPrerenderPaths()`); App shell's `/download/*` redirect entries in `vercel.json`.
- External: `vite@7` (latest 7.x: fumadocs-mdx needs Vite ≥ 7; XRPWeb's Monaco setup relies on esbuild-based `optimizeDeps`, which Vite 8 replaced), `react-router@8` + `@react-router/dev@8` (framework mode), `react@19`, `@tailwindcss/vite@4`, `i18next@24`, `react-i18next@15`, `i18next-browser-languagedetector@8` (XRPWeb's versions), `path-to-regexp` (dev plugin).

## Implementations

### Workspace skeleton (repo root)

- pnpm workspace: `pnpm-workspace.yaml` lists `core`, `web`, `app`. Node ≥ 22 (`engines`; also the WHATWG `WebSocket` global that `@xrpcode/core` uses in the app and in tests). `web` and `app` depend on `"@xrpcode/core": "workspace:*"`.
- `core/package.json`: `"type": "module"`, `"exports": {".": "./src/index.ts"}` (source TypeScript consumed directly by Vite, Vitest and the app's esbuild bundle; no separate build step). `tsconfig.json` has `lib: ["ES2023"]` and **no** DOM or Node types, so a browser-only or Node-only API in core fails `typecheck`.
- `tsconfig.base.json`: `strict`, `module: "ESNext"`, `moduleResolution: "Bundler"`, `target: "ES2022"`; each package extends it.
- Root `vitest.config.ts` with `test.projects`:
  - `core`: `tests/core/**/*.test.ts`, environment `node`.
  - `web`: `tests/web/**/*.test.ts(x)`, environment `jsdom`, `web/vite.config.ts` aliases (`@` → `web/src`), setup file `tests/web/setup.ts` (`fake-indexeddb/auto`, `@testing-library/jest-dom`).
  - `app`: `tests/app/**/*.test.ts`, environment `node`, `electron` aliased to `tests/app/electron-mock.ts`.
  - `hardware`: `tests/hardware/**/*.test.ts`, environment `node`, only run by `test:hardware` (needs a real XRP).
- Root scripts: `test` (`pnpm --filter ./web prepare-assets && vitest run --project core --project web --project app`), `test:hardware` (`vitest run --project hardware`), `test:py` (`pytest tests/robot tests/docs && python3 scripts/check_docs.py`: XRP local's pure robot modules on CPython and Doc's link checker, the only Python in the repo), `test:e2e` (Playwright, `tests/e2e/`), `lint` (ESLint over all packages), `typecheck` (`tsc --noEmit -p` for each package, plus `react-router typegen` in `web`).
- CI (`.github/workflows/ci.yml`, on push and pull request): `pnpm install --frozen-lockfile`, `typecheck`, `lint`, `test`, `test:py`. App releases have their own workflow (App shell).

### web/ project

- Vite 7 + React Router 8 framework mode, React 19, TypeScript `strict`, Tailwind CSS 4 (`@tailwindcss/vite`). Package manager `pnpm`.
- `package.json` scripts owned by other modules: `"twin-assets": "node scripts/build-twin-assets.mjs"` (Digital Twin; run by hand, not part of `build`) with its dev dependencies `fflate`, `fast-xml-parser`, `@gltf-transform/core`, `@gltf-transform/functions`, `@gltf-transform/extensions`, `meshoptimizer`, `playwright`.
- `react-router.config.ts`: `appDirectory: "src/app"`, `ssr: false` (SPA mode: every route renders in the browser), `prerender: ["/", ...docsPrerenderPaths()]` (Doc: docs pages, `llms*.txt`, raw markdown, the search index). The build writes static files to `web/build/client/`, including `__spa-fallback.html` for all other routes.
- `vite.config.ts`, merging XRPWeb's `vite.config.ts` settings that the reused code needs (copied, with a comment naming the source):
  - `plugins: [fumadocsMdx(), tailwindcss(), reactRouter(), vercelDev()]`.
  - `worker: { format: "es" }`; `optimizeDeps: { include: ["vscode-textmate", "vscode-oniguruma"], esbuildOptions: { plugins: [importMetaUrlPlugin] } }` (`@codingame/esbuild-import-meta-url-plugin`); `esbuild.supported["top-level-await"] = true`; `define: { global: "globalThis", "import.meta.env.VITE_SITE_VERSION": <package.json version> }`.
  - `build.rollupOptions.output.manualChunks`: XRPWeb's `@monaco` chunk rule (ids containing `@codingame`, `monaco-languageclient`, `@typefox/pyright-browser`, `monaco-editor`, `vscode`), plus `blockly`, `three` (Digital Twin) and `fumadocs` chunks, so pages only load what they use.
  - `resolve.alias`: `@` → `web/src`.
  - Not copied: XRPWeb's Google proxy, `rollup-plugin-visualizer`, `vite-plugin-static-copy` for flexlayout/gridstack (unused), `devPublicPrefixPlugin` (only needed for XRPWeb's `/public/` URL quirk).
- Scripts: `prepare-assets` (`node scripts/prepare.mjs`), `predev` / `prebuild` / `pretest` (all `pnpm prepare-assets`), `dev` (`react-router dev`), `build` (`vite build -c vite.robot-page.config.ts && react-router build`), `preview` (`vite preview` of `build/client`), `test` (`vitest run --project web`, from the root config), `typecheck` (`react-router typegen && tsc --noEmit`). Lint uses the root ESLint config (`eslint-plugin-react-hooks`, `typescript-eslint`).
- `web/scripts/prepare.mjs`: runs, in order, `vendor-xrpweb.mjs`, `prepare-docs.mjs`, `fetch-xrp-firmware.mjs`, `gen-firmware-manifests.mjs`, `gen-service-files.mjs` (each as a child `node` process; stops at the first failure with that script's name). Passes `--offline` through to every script (`pnpm prepare-assets -- --offline`: use only cached downloads). Each script skips its work when its output is already current (its own rule), so `predev` and `pretest` stay fast.
- Vercel: project root `web/`, framework preset "Vite", install `pnpm install --frozen-lockfile --ignore-scripts` (the app's native modules `serialport` / `@stoprocent/noble` would not build there), build `pnpm build`, output directory `build/client`, source files outside the root directory included (`core/`, `docs/`, `robot/`). Every package the site imports must be declared in `web/package.json` (Vercel has no stray hoisted packages). No serverless functions.
- No server-side state, accounts or databases: everything robot-related runs in the browser or the local app.

### web/vercel.json and web/vite-plugins/vercel-dev.ts

- `vercel.json` holds every hosting rule; each module specifies its own entries and this file collects them:
  - `redirects`: App shell's `/download/windows` and `/download/macos` (see `specs/app-shell.md`).
  - `rewrites` (Vercel applies them only when no static file matches): Doc's raw-markdown rule (`specs/doc.md`), then the SPA fallback `{ "source": "/(.*)", "destination": "/__spa-fallback.html" }` last.
  - `headers`: `/robot-page/(.*)` and `/xrpweb/(.*)` (Coding Panel) → `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=300`; `/firmware-loader/(.*)` and `/models/(.*)` → `Access-Control-Allow-Origin: *` only (issues #87, #109: the robot page's Coding Panel loads XRPLib stubs and Digital Twin loads `/models/*` cross-origin; existing cache headers unchanged); Doc's markdown headers; `/assets/(.*)` → `Cache-Control: public, max-age=31536000, immutable` (Vite's hashed files).
- `vercelDev()`: a Vite plugin (`configureServer` and `configurePreviewServer`) that reads `vercel.json` and applies `redirects`, `rewrites` (except the SPA fallback, which Vite already does) and `headers` with `path-to-regexp`, so `pnpm dev` and `pnpm preview` behave like Vercel. Exports `matchVercelRule(rules, path)` for tests.

### web/src/site/routes.ts

- `type SubpageId = "code" | "control" | "twin" | "agent" | "connection"`.
- `const SUBPAGES: {id: SubpageId; label: string; icon: string; needsApp: boolean}[]`, in top-bar order:
  1. `code` "Code"
  2. `control` "Control"
  3. `twin` "Robot" (the Digital Twin)
  4. `agent` "Agent" (`needsApp: true`)
  5. `connection` "Connection"
- `DEFAULT_SUBPAGE: SubpageId = "code"`.
- `PHONE_QUERY = "(max-width: 639px), (pointer: coarse) and (max-height: 500px)"`: a phone in portrait (narrow) or landscape (touch screen, short).
- `isPhone(): boolean`: `window.matchMedia?.(PHONE_QUERY).matches`, `false` without `matchMedia`.
- `PHONE_LANDSCAPE_QUERY = "(pointer: coarse) and (max-height: 500px) and (orientation: landscape)"`.
- `useMediaQuery(query): boolean` (in `web/src/site/media.ts`): `matchMedia(query).matches`, updated on its `change` event; `false` without `matchMedia`.
- `defaultSubpage(): SubpageId`: `"control"` on a phone (phones drive and run programs, no coding), otherwise `DEFAULT_SUBPAGE`.
- Robot pages live under the fixed prefix `/robot/` (decision 2026-12-03, issue #67: resource, then view, like GitHub's `/owner/repo/issues`), so no robot name can collide with a site path (`docs`, `download`, `api`, ...).
- `robotHref(slug) -> string`: `"/robot/" + slug` (the robot's default subpage).
- `subpageHref(slug, id) -> string`: `"/robot/" + slug + "/" + id`.
- `SITE_PATHS = ["docs", "download", "robot", "robot-page", "xrpweb", "firmware-loader", "assets", "llms.mdx", "llms.txt", "llms-full.txt", "docs-index.json", "api"]`: first URL segments that belong to the site; used only by the legacy redirect (never redirected as a robot).

### web/src/app/routes.ts

- React Router route config:
  - Doc's routes (`docs/*`, `llms.txt`, `llms-full.txt`, `llms.mdx/*`, `docs-index.json`, `api/search`; see `specs/doc.md`), outside the robot providers.
  - `layout("routes/app-providers.tsx", [index("routes/home.tsx"), route("download", "routes/download.tsx"), route("robot/:slug", "routes/robot.tsx", [index("routes/robot-index.tsx"), route("code", "routes/code.tsx"), route("control", …), route("twin", …), route("agent", …), route("connection", …), route("*", "routes/not-found.tsx")]), route(":slug/*", "routes/legacy-robot.tsx")])`, then the top-level `route("*", "routes/not-found.tsx")`.
  - `route("*", "routes/not-found.tsx")`

### web/src/app/root.tsx

- `Layout`: `<html lang={i18n.language} suppressHydrationWarning>` (updated on language change), `<Meta/>`, `<Links/>`, `<Scripts/>`, `<ScrollRestoration/>`; title "XRPCode", description, icons: `<link rel="icon" type="image/svg+xml" href="/icon.svg">` and `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`.
- Brand icon (`web/public/icon.svg`, 128×128 viewBox): a rounded square (`rx` 28) filled with the brand gradient (linear, top-left `#e8401c` → bottom-right `#f7841a`, the light `--xc-brand` → `--xc-brand-2`), with the XRP "X" cut out of the middle (`fill-rule="evenodd"`, transparent). The X is the outline of the two crossing parallelograms of the XRP logo (`XRPCode/images/XRP_Logo.svg`), centered and scaled 0.56. `web/public/apple-touch-icon.png` (180×180) is the same design without transparency: a full-bleed gradient square with a white X (iOS rounds the corners itself). Both PNGs here and in the app are rendered from the SVG and committed.
- Providers: `<I18nextProvider i18n>` → `<ThemeProvider>` → fumadocs `<RootProvider>` (`fumadocs-ui/provider/react-router`, `theme={{enabled: false}}`, search dialog from Doc) → `<Outlet/>`.
- `ErrorBoundary`: 404 → `not-found.tsx`; other errors → message (stack in dev).
- Prerendered docs pages hydrate with the same root; they never mount the robot providers, so reading the docs makes no local-app probe (no browser local-network prompt).

### web/src/app/routes/app-providers.tsx

- Pathless layout route: `<ConnectionProvider>` → `<TwinThumbnailProvider>` (Digital Twin) → `<Outlet/>`. It stays mounted while navigating between `/` and any robot subpage, so connections survive client-side navigation.

### web/src/app/routes/home.tsx

- Renders the site header and `<ConnectionPanel />`. There is no app gate or "Use the XRPVibe app" link on the page (issue #81): the header's **XRPVibe** link is the only way to the Download page.
- `SiteHeader` (exported from `web/src/site/SiteHeader.tsx`, also used by the Download page): brand mark `<img src="/icon.svg">` (28 px) + "XRPCode" wordmark followed by a smaller muted byline `t("xrpcode.byline")` ("by Cornell Cup Robotics" / "por Cornell Cup Robotics"; `text-xs font-medium text-muted`, baseline-aligned, hidden below 640 px), all one link to `/` (issue #79); right side: **XRPVibe** link to `/download` (`Download` icon + "XRPVibe", label hidden below 640 px; title "Download the XRPVibe app"; issue #81, #123, #138) shown only when `useConnection().mode !== "app" && env.appSupported && !isPhone()`, icon-only **Docs** link to `/docs` (`BookOpen` icon, `aria-label="Docs"`, `icon-btn`, #128), theme toggle, then `<CupLogoLink />` rendered only when `!isPhone()` (shown on laptops/tablets, hidden on phones; #128, #144).

### web/src/app/routes/download.tsx - Download page

- Own page at `/download` (static route), with `SiteHeader`. Content in a centered card:
  - The brand icon (64 px), title "XRPVibe", text "The XRPVibe desktop app connects XRPCode to your robots over USB, Bluetooth and Wi-Fi, runs your coding agent and keeps your project folder in sync."
  - Buttons **Download for Windows** (`/download/windows`) and **Download for macOS** (`/download/macos`); the one matching `useConnection().env.os` is `btn-primary`, the other `btn-secondary` (Windows first when the OS is neither). Below: "All releases" link to `https://github.com/lllx125/XRPCode/releases`.
  - In app mode: a line "XRPVibe v{version} is running." (`useConnection().app?.version`) above the buttons.
  - On a phone (`env.mobile || isPhone()`): a note "XRPVibe runs on Windows and macOS laptops. On this phone you can still drive and run programs on your robot from the website." above the buttons.

### web/src/site/RobotContext.tsx

- `interface CurrentRobot { slug: string; summary: RobotSummary | null; session: RobotSession | null; state: ConnectionState; robotId: string | null }`.
- `RobotContext` + `useCurrentRobot(): CurrentRobot` (throws outside the robot shell). Modules' page components receive the same object as their `robot` prop, so they can also be used outside the Site (robot-page bundle, tests).

### web/src/app/routes/legacy-robot.tsx

- Old robot links (`/<slug>`, `/<slug>/<tab>`, bookmarks and robot pages from before #67). When the first segment is not in `SITE_PATHS`: `<Navigate to={"/robot/" + slug + (rest ? "/" + rest : "") + search + hash} replace />`; otherwise `not-found`.

### web/src/site/agent-sidebar.ts (#195)

Agent sidebar state shared by the robot shell and the docs pages. Storage errors are ignored (the choice then lasts until reload).

- `useAgentSidebarOpen(): { open: boolean; toggle(): void }`: `localStorage["xrpcode.agentSidebar"]` is `"open"` or missing.
- `LastRobot = { slug: string; robotId: string }`. `readLastRobot(): LastRobot | null` / `writeLastRobot(robot)`: `localStorage["xrpcode.lastRobot"]` (JSON; anything malformed is `null`), the robot whose page was open last in app mode.

### web/src/app/routes/robot.tsx

- `const { slug } = useParams()`; `const {robots, robot, session, state} = useRobot(slug)`.
- **Several matches** (`robots.length > 1`): render `<RobotPicker robots>` instead of the `<Outlet/>`. Picking one navigates to the same subpage under that robot's full slug (`navigate(..., { replace: true })`).
- **No match and not connected**: the subpage still renders (Code can work on the local workspace, Twin and Agent need only the robot id when known), and a banner under the top bar shows `<ConnectPrompt slug>` collapsed to one line ("Not connected — Connect"), expandable.
- **Read only (#131)**: when the robot id is known, Connection's `<ReadOnlyBanner robotId>` is rendered under the top bar (with the other banners), so every subpage shows "Read only … Take over" while another device controls the robot.
- **Layout**: the shell fills the viewport and never scrolls as a whole: a column `h-dvh` with the top bar, the banners, and the subpage in a `min-h-0 flex-1 overflow-auto` container (no bottom tab bar spacer on phones, #135).
- **Agent sidebar** (issue #75): in app mode on a laptop (not `useMediaQuery(PHONE_QUERY)`), the subpage area is a row: the subpage (`min-w-0 flex-1`) and, when the sidebar is open and the subpage is not `agent`, Agent's `<AgentSidebar robot onClose>` in an `aside` (`w-96 shrink-0 border-l`). Open/closed is `useAgentSidebarOpen()` (below); the TopBar's agent button toggles it. In app mode the shell also calls `writeLastRobot({ slug, robotId })` when the robot is known, for the docs pages' sidebar (#195). The Agent tab itself is the full-screen agent.
- **Agent page bridge** (#189): in app mode, not on phones, with a known robot id, the shell renders Agent's `<PageBridge>` (lazy, no layout of its own), so agents can read and open the student's page.
- **Immersive Control** (issue #68): when `useMediaQuery(PHONE_LANDSCAPE_QUERY)` and the subpage is `control` and the user has not asked for the navigation, the shell renders only the subpage (no top bar or banners), so the controller fills the screen. `ImmersiveContext` (`web/src/site/immersive.tsx`: `{immersive: boolean; showNavigation(): void}`, `useImmersive()` returns `{immersive: false, showNavigation: () => {}}` outside the shell) tells the Control Panel; `showNavigation()` brings the bars back until the subpage changes or the phone leaves landscape. Subpages that size to their area (Code, Control, Twin) use `h-full`; others scroll inside the container. The Control Panel's own **Full screen** mode (issue #78, `specs/control-panel.md`) is separate from immersive: the panel covers the whole shell with a `fixed inset-0 z-50` overlay, so the shell needs no change for it.
- Provides `RobotContext` with `{slug, summary: robot, session, state, robotId: robot?.id ?? null}` and renders `<ControlBridge robot>` (Control Panel) around `<TopBar>` + `<Outlet/>`, so keyboard/gamepad driving works on every subpage, plus Robot setup's `<UpdatePrompt>` for on-demand prompts (`openUpdatePrompt`, #132).
- When the robot's name changes (rename in the Connection tab), the URL is updated with `navigate(subpageHref(newSlug, subpage) or robotHref(newSlug), { replace: true })`, keeping the subpage. The picker also navigates with `subpageHref`.

### web/src/app/routes/robot-index.tsx

- `<Navigate to={subpageHref(slug, defaultSubpage())} replace />` (Control on a phone, Code otherwise).

### Subpage route modules

- Each default-exports a one-line component, e.g. `code.tsx`: `export default function Code() { return <CodingPanel robot={useCurrentRobot()} /> }`. Heavy modules are code-split by route (React Router lazy-loads each route module), so Monaco only loads on `/code` and three.js only on `/twin`.
- `agent.tsx`: in app mode `<AgentChat>`. Otherwise: on a phone (`env.mobile || isPhone()`) a card "The agent works on a laptop. Open XRPCode on a laptop with the XRPVibe app to chat with your coding agent." (phones only drive and run programs); else `<Navigate to="/download" replace />`.
- `connection.tsx`: `<ConnectionTab robotId>` when `robotId` is known, else `<ConnectPrompt slug>`.
- Unknown subpages (`/robot/:slug/foo`) → `not-found.tsx`.

### web/src/site/TopBar.tsx

- `<TopBar robot: CurrentRobot>`:
  - Subpage links are `subpageHref(robot.slug, id)` (the robot-page bundle passes `basePath=""` for its hash routes).
  - Left: XRPCode logo (link to `homeHref` when passed — an `<a href={homeHref}>` — otherwise `<Link to="/">`; the same smaller byline "by Cornell Cup Robotics" as `SiteHeader` inside the link, shown from 1024 px up since the robot name and status chip need the room on smaller screens, issue #79), robot name and short id, a status chip: transport badge (USB / Wi-Fi / Bluetooth) and state (`connected`, `running`, `switching`, `disconnected`).
  - Center: one `<NavLink>` per entry of `SUBPAGES`, the current one highlighted (`isActive`). Entries with `needsApp` show a small lock icon outside app mode but stay clickable.
  - Right: a **gamepad icon** while `useControl().listening` (XRPWeb shows the same indicator while a program reads the gamepad; tooltip = gamepad name or "Keyboard"); **Stop** button, visible while `session.running`; calls `session.stop()` (always reachable, whatever subpage is open); **XRPVibe** link (`Download` icon; label "XRPVibe" hidden below 640 px; title "Download the XRPVibe app"; linking to `/download` on-origin or `${homeHref}download` when `homeHref` is set, #142) when `showDownload` (prop, default `!appMode && !narrow`; `robot.tsx` passes `mode !== "app" && env?.appSupported !== false && !phone`, and `robot-page/main.tsx` omits `showDownload` so supported desktop views redirect to the main site's download page while phones hide it, #123, #142); icon-only **Docs** link (`BookOpen` icon, `aria-label="Docs"`, `icon-btn`, linking to `/docs` on-origin or `${homeHref}docs` when `homeHref` is set, #128); theme toggle; then `<CupLogoLink />` rendered only when `!narrow` (`useMediaQuery(PHONE_QUERY)` false: shown on laptops/tablets, hidden on phones; #128, #144). No Help or Settings buttons.
- On a phone (`useMediaQuery(PHONE_QUERY)`: narrow portrait, or a landscape touch screen; issue #68, #135) no subpage tab bar is shown (neither in the top bar nor as a bottom tab bar); the robot name, status, Docs, theme toggle, and Stop stay in the top bar.
- Subpages are switched with client navigation, so module state that lives in providers above the page (connections, Coding Panel's open editors, see Coding Panel) is kept.

### web/src/site/RobotPicker.tsx

- `<RobotPicker robots: RobotSummary[]>`: "Several robots match this address" and one `<RobotCard>` per robot (name, model, short id, Identify button), newest first.

### web/src/site/Modal.tsx

- `<Modal title onClose children>`: the shared dialog (`.dialog-backdrop` / `.dialog`, `role="dialog"`, `aria-modal`, `aria-label={title}`), with a title row and an X button that calls `onClose`.
- A click on the dimmed backdrop closes it, but only when the press also **started** on the backdrop (the `pointerdown` target is remembered). A drag that starts inside the dialog, such as selecting text in an input, and ends on the backdrop must not close it (bug #91).

### web/src/site/i18n.ts

- XRPWeb's `utils/i18n/index.ts` setup simplified to English only (#86): `i18next` + `initReactI18next`, `lng: "en"`, `fallbackLng: "en"`, `interpolation.escapeValue: false`. Resources (`en` only): `translation: {...xrpwebEn, ...xrpcodeEn, blockly: blocklyEn}` (our keys never overwrite XRPWeb keys; a test checks there is no overlap). Sets `<html lang="en">`.
- `export default i18n`, `export const LANGUAGES = ["en"] as const`, and re-exports `useTranslation`. Coding Panel's vendored Blockly files import this module (alias rewrite `@/utils/i18n` → `@/site/i18n`).
- New user-visible strings in any module go into `web/src/site/locales/en/xrpcode.json`.
  - Keys are grouped per module: `xrpcode.connection.*` (`web/src/connection/`), `xrpcode.control.*` (`web/src/control/`), `xrpcode.agent.*` (`web/src/agent/`), `xrpcode.coding.*`, `xrpcode.twin.*`, `xrpcode.robotSetup.*` (`web/src/robot-setup/`); site-wide keys (`nav`, `topbar`, `state`, `transport`, `home`, `robot`, `byline`) stay at the top level. Components call `t("xrpcode.<module>.<key>", "<English default>")` so a missing key still shows English. Interpolation uses `{{name}}`.
  - Not translated: robot output, file names, error text coming from the robot or the operating system, and developer-only logs.

### web/src/site/theme.tsx

- `ThemeProvider`: `"light" | "dark" | "system"`, stored in `localStorage["xrpcode.theme"]`, default `system` (follows the OS until the user clicks the toggle). The **theme toggle** (sun/moon icon, top bar and home header) sets the opposite of `resolved` (`"light"` or `"dark"`), so the first click leaves `system` and later clicks switch between dark and light; sets `class="dark"` on `<html>`. `useTheme(): {theme, resolved, setTheme}` (`resolved` is `"light" | "dark"`; editors and the 3D view use it).

### web/src/app.css - design system

All site UI (app pages, dialogs and the robot-page bundle) styles itself with these shared tokens and classes instead of raw palette colors, so light and dark mode stay consistent. Styling only: no component changes its text, behavior, `aria-*` or `data-testid`.

- **Font**: `@fontsource-variable/inter` (imported in `app.css`, bundled, works offline); `--font-sans: "Inter Variable", ui-sans-serif, system-ui, sans-serif`; monospace `ui-monospace, "JetBrains Mono", "Cascadia Code", monospace`.
- **Semantic color tokens** (CSS variables on `:root`, redefined under `.dark`, exposed to Tailwind with `@theme inline` so `bg-surface`, `text-muted`, `border-line` work): `bg` (page), `surface` (cards, dialogs), `surface-2` (insets, hover, inputs), `line` (borders), `fg` (text), `muted` (secondary text), `brand` / `brand-fg` (accent and text on it), `brand-soft` (tinted accent background), `success`, `warning`, `danger` (+ `-soft` variants). Accent is an indigo-violet (`#6366f1` family); neutrals are cool slate. Every element's default border color is `line`.
- **Component classes** (`@layer components`):
  - `.btn` (base: inline-flex, gap, rounded-lg, medium weight, focus ring, disabled opacity) with `.btn-primary` (brand gradient), `.btn-secondary` (surface + border), `.btn-ghost`, `.btn-danger`, size `.btn-sm`; `.icon-btn` (square ghost button for header icons).
  - `.card` (surface, border, rounded-xl, soft shadow), `.card-interactive` (hover lift + brand border).
  - `.input` (also for `select`/`textarea`), `.label` (small, medium, muted).
  - `.chip` with `.chip-brand`, `.chip-success`, `.chip-warning`, `.chip-danger`; `.dot` (8 px status dot, colored by the same modifiers).
  - `.dialog-backdrop` (blurred dim overlay, fade-in) and `.dialog` (card, rounded-2xl, pop-in animation), `.dialog-title`.
  - `.app-header` (sticky, translucent surface with backdrop blur, bottom border), `.logo` (brand gradient wordmark), `.nav-link` / `.nav-link-active` (pill navigation).
  - `.section-title` (small uppercase muted heading), `.kbd`, `.banner` (+ `.banner-warning`, `.banner-danger`, `.banner-brand`).
- Page background: `bg` with a faint brand radial glow at the top on the home page (`.hero-glow`). Motion is short (150–200 ms) and disabled under `prefers-reduced-motion`.

### Robot-page bundle

The robot serves a bootstrap page that loads this bundle from `https://xrpcode.cornellcuprobotics.com/robot-page/v1/robot-page.js` (see XRP local, `page.py`). Phones use it over Wi-Fi without the app, and so do laptops without the app (issue #87).

Decision (2026-12-13, issue #87, #135): share `SUBPAGES` and the same subpage components with the main site instead of hardcoding a separate subset for laptops. On laptops and tablets (`hasFullTabs = !env.mobile && !isPhone()`), the robot page includes all 5 `SUBPAGES` (**Code**, **Control**, **Robot**, **Agent**, **Connection**); phones keep **Control** only (controller-only view with no Connection tab and no bottom tab bar, #135).

- `web/src/robot-page/main.tsx`: mounts into `#root` a reduced shell: `<I18nextProvider><ThemeProvider><TwinThumbnailProvider><ConnectionProvider>` (Connection detects `window.__XRP_ROBOT__` and runs in `robotPage` mode), connects to the robot automatically (`useConnection().connect` for the single robot) while showing a connecting `<Modal>` (`"Connecting to <name>…"`) whenever the robot is not connected, both on first open and after any unintended mid-session drop (surfacing any connection error with **Try again** / **Close**, #140, #143). Rules (#143): the page keeps a `userDisconnected` flag, set when the user disconnects on purpose (the Connection tab's **Disconnect** button, #139; detected through `session.onClose` firing with reason code `"user"`, which `disconnect(robotId)` → `session.close()` produces; a busy rejection is recognised by `error.code === "busy"`) and cleared by **Try again** or a successful connect. While `state !== "connected"` and not `userDisconnected` and the modal was not dismissed with **Close**, the modal is shown and the page retries `connect` (on first open, and each time the state falls from `"connected"` back to `"disconnected"`; at most one attempt in flight). A drop after **Close** re-opens the modal (the dismissal lasts only until the next successful connect). A `RobotBusyError` from `connect` (another device holds the Wi-Fi lease, close code `4001`) does not auto-retry; it is shown in the modal as "<name> is being controlled by another device." with **Take over** (calls `connect(summary, {takeover: true})`) and **Close**, instead of being swallowed (#131, #143). Likewise, when the session closes with reason `taken_over` (close code `4002`, another device took control), the page does not auto-retry (that would fight the other device): the modal shows "<name> was taken over by another device." with **Take over** and **Close**. While `userDisconnected`, no modal is shown and the page shows its normal disconnected UI (the Connection tab can reconnect), mounts `<UpdatePrompt>`, then a `createHashRouter` (React Router library mode) with routes for every included subpage from `SUBPAGES` (`#/control`, and when `hasFullTabs`: `#/code`, `#/twin`, `#/agent`, `#/connection`); the default route is `#/code` when `hasFullTabs`, else `#/control`; rendering the same `<TopBar>` (with `subpageIds` derived from `SUBPAGES`, `homeHref="https://xrpcode.cornellcuprobotics.com/"`, linking **XRPVibe** and **Docs** back to the main site, #128, #142), `<ControlBridge>` and shared subpage components.
  - Once the robot is listed (its `/xrp/status` answered), posts `{type: "xrp-robot-page-loaded", id, name}` to `window.opener` (if any) once, target origin `"*"` (the message only carries the robot's public id and name). The site's "Open over Wi-Fi" uses it to know that the page loaded (Connection, `open-wifi.ts`).
- `hasFullTabs` = `!env.mobile && !isPhone()` (Connection's `Environment`, Site's `isPhone()`), computed once at startup.
- Included subpages: when `hasFullTabs` is true, all `SUBPAGES` (`code`, `control`, `twin`, `agent`, `connection`); on phones, `["control"]` (selected via `SUBPAGES.filter(...)`, rendered with no bottom tab bar). The `<TopBar>` lists only the included subpages on desktop/tablets.
- **Code tab** and **Robot (Twin) tab** (issue #87): `#/code` renders `<CodingPanel robot>` and `#/twin` renders `<DigitalTwin robot>`, both loaded lazily with `React.lazy(...)` inside `<Suspense>` so phones and the Control tab never download Monaco, Pyright, Blockly or Three.js. Both run in browser mode over the Wi-Fi session; `<ControlPanel canEditFiles={hasFullTabs}>`.
- **Agent tab** (`#/agent`, issue #87): renders the shared Agent route/view adapted for `robotPage` mode (since `/download` is on the main site, not on `http://<robot>/`, shows the app-required card with an external link to `https://xrpcode.cornellcuprobotics.com/download`).
- **Asset origin**: `web/src/site/asset-url.ts` exports `setAssetOrigin`, `assetOrigin`, and `siteAssetUrl(path)` (default `window.location.origin`; `xrpweb-url.ts` re-exports `setAssetOrigin`/`assetOrigin`). Before rendering, `main.tsx` calls `setAssetOrigin(new URL(import.meta.url).origin)`, so `/xrpweb/*`, `/firmware-loader/*` (#109), `/models/*` (#87), and workers load from the site, not from the robot.
- i18n and the theme toggle are included (same components).
- `web/vite.robot-page.config.ts`: Vite library build (`build.lib = { entry: "src/robot-page/main.tsx", formats: ["es"], fileName: () => "robot-page.js" }`, `cssFileName: "robot-page"`), `minify: true`, target `es2020`, code-split (issue #87; no `inlineDynamicImports`): the entry `robot-page.js` holds the shell, Control and Connection; the lazily imported Coding Panel, Monaco, Pyright and Blockly go to chunk files under `chunks/` (`chunkFileNames: "chunks/[name]-[hash].js"`, `assetFileNames: "assets/[name]-[hash][extname]"`), loaded relative to `robot-page.js` (cross-origin, allowed by the CORS header below). It reuses the main `vite.config.ts`'s Monaco-related settings (`worker.format: "es"`, the `@codingame/esbuild-import-meta-url-plugin` setup) through a shared helper exported from `web/vite.monaco.ts` (`monacoViteSettings()`), so workers, `.wasm` and CSS assets bundle as in the site. CSS of the entry stays in `robot-page.css`; CSS imported by lazy chunks is emitted with those chunks (`cssCodeSplit: true`) and injected when they load. Output `web/public/robot-page/v1/` (`robot-page.js`, `robot-page.css`), run before `react-router build` so the files are copied into `build/client`. The `v1` path segment changes only when `robotPageVersion` changes in XRP local, so robots with an older service keep loading a compatible bundle.
- `/robot-page/**` is served with `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=300` (`vercel.json` headers, above).

## Tests

### tests/web/site/prepare.test.ts

- `prepare.mjs` with the five generator scripts replaced by stubs (an env variable points it at a fixture folder) runs them in order, passes `--offline`, and stops at the first failing one, naming it.
- The root `vitest.config.ts` defines the projects `core`, `web`, `app`, `hardware`; `core/tsconfig.json` has no `dom` lib and no `@types/node`.

### tests/web/site/routes.test.ts

- `subpageHref("alice-0c85e", "code") === "/robot/alice-0c85e/code"`, `robotHref("alice-0c85e") === "/robot/alice-0c85e"`; `SUBPAGES` order and `DEFAULT_SUBPAGE`.
- `defaultSubpage()` is `"control"` when `matchMedia(PHONE_QUERY)` matches (mocked) and `"code"` otherwise or without `matchMedia`.
- With `createRoutesStub` (React Router testing) and the real route table: `/docs/x` reaches Doc's route; `/robot/alice-0c85e` redirects to `/robot/alice-0c85e/code`; `/robot/docs/control` opens the robot named `docs`; the old `/alice-0c85e/control?x=1` redirects to `/robot/alice-0c85e/control?x=1`; `/robot/alice-0c85e/foo` renders not-found; `/download` is not treated as a robot.

### tests/web/site/vercel-config.test.ts

- `/vercel.json` is valid; with `matchVercelRule`: `/download/windows` redirects (302) to App shell's URL; Doc's raw-markdown rewrite maps `/docs/a/b.md` → Doc's target; the SPA fallback is the last rewrite; `/robot-page/v1/robot-page.js`, `/xrpweb/x`, `/firmware-loader/boards/XRPLib/index.json` and `/models/xrp/board-map.json` get the CORS header.

### tests/web/site/robot-layout.test.tsx (React Testing Library, mocked `useRobot`, `createRoutesStub`)

- One match: renders the top bar and the subpage inside the full-height column (`h-dvh`, subpage container `flex-1 min-h-0`); `useCurrentRobot()` inside it returns the robot.
- Two matches: renders the picker, not the subpage; picking navigates (replace) to the full slug and the same subpage.
- No match: renders the subpage and the "Not connected" banner.
- A rename (summary name changes) navigates (replace) to the new slug.
- App mode on a laptop: the TopBar's **Agent sidebar** button opens the sidebar next to `/code` (mocked `AgentSidebar`) and stores `"open"`; on `/agent` neither the button nor the sidebar is shown; in browser mode there is no button.
- Phone landscape (mocked `matchMedia` matching `PHONE_LANDSCAPE_QUERY` and `PHONE_QUERY`) on `/robot/alice-0c85e/control`: no top bar (`status-chip` absent), `useImmersive().immersive` is true; after `showNavigation()` the top bar is back. On `/code` in landscape the top bar is shown.
- #131: with a read-only `summary.control`, the shell renders `<ReadOnlyBanner>` under the top bar.

### tests/web/site/topbar.test.tsx

- The XRPVibe link to `/download` shows on supported desktop browsers (`env.appSupported && !appMode`) and not in app mode or on mobile phones; the current subpage link is highlighted; Stop is visible only while `session.running` and calls `stop()`; when `PHONE_QUERY` matches (mocked `matchMedia`) neither the desktop nav nor a bottom tab bar (`bottom-bar`) is rendered (#135); the Agent entry shows the lock icon in browser mode; the gamepad icon shows only while `useControl().listening` (mocked); there is no Help or Settings button; the theme toggle with stored `system` and a light OS sets `dark`, a second click sets `light`.
- With `PHONE_QUERY` not matching (desktop), the Cornell Cup Robotics logo link (`CupLogoLink`, `href` = `CUP_HOME_URL`) is present in both `TopBar` and `SiteHeader`; with `PHONE_QUERY` matching (phone) it is absent from both (#144). TopBar includes the icon-only **Docs** link (`aria-label` `"Docs"`, linking to `/docs` or `https://xrpcode.cornellcuprobotics.com/docs` when `homeHref` is set).

### tests/web/site/download.test.tsx

- `/download` renders both download buttons with `/download/windows` and `/download/macos`, the one for `env.os` (mocked `useConnection`, `os: "macos"`) is primary; in app mode it shows the running version; with `env.mobile` the laptop note shows.
- `agent.tsx` in browser mode on a laptop navigates to `/download`; with `env.mobile` it shows the laptop message instead.

### tests/web/site/robot-page.test.tsx

- With `window.__XRP_ROBOT__` set and a mocked `ConnectionProvider` on a phone (`env.mobile` or `PHONE_QUERY` matching): the bundle's shell renders Control without a bottom tab bar or Connection/Code/Twin/Agent links (#135). While waiting for the WebSocket connection (`state !== "connected"`), a `"Connecting to <name>…"` dialog is shown until connected (or an error with Try again, #140). After the mocked state goes `connected` → `disconnected` without a user disconnect, the dialog re-appears and `connect` is called again (#143); after the session closes with reason code `"user"` (a user disconnect), the state going `disconnected` shows no dialog and does not call `connect`. A `busy` error shows the "being controlled by another device" text and **Take over** calls `connect` with `{takeover: true}`. On a laptop (neither): all 5 `SUBPAGES` links (**Code**, **Control**, **Robot**, **Agent**, **Connection**) are present in order, the default route is `#/code` and renders the lazily loaded Coding Panel (mocked module), `#/twin` renders `<DigitalTwin>` (lazy), `#/agent` renders the app-required view with a link to `https://xrpcode.cornellcuprobotics.com/download`, and `setAssetOrigin` was called with the bundle's origin. In both cases the XRPCode top-bar logo links to `https://xrpcode.cornellcuprobotics.com/`. With a fake `window.opener`, it posts `{type: "xrp-robot-page-loaded", id, name}` exactly once after the robot is listed.

### tests/web/site/modal.test.tsx

- A pointerdown + click on the backdrop calls `onClose`; a pointerdown inside the dialog followed by a click on the backdrop does not; the X button calls `onClose`.

### tests/web/site/i18n.test.ts

- XRPWeb keys and `en/xrpcode.json` keys do not overlap; `i18n.language` is `"en"`, `t("newFile")` and `t("xrpcode.nav.agent")` return English strings, and `<html lang>` is `"en"`.
