# Site

The website frame at `xrpcode.cornellcuprobotics.com` (Next.js on Vercel): the project skeleton under `web/`, the root layout, the home page, and the robot page `/(name)-(short id)`, whose **top bar** links to one **subpage per module** (decision 2026-11-20). It also builds the robot-page bundle that robots serve to phones over Wi-Fi.

The Site contains no feature logic: every subpage renders one component exported by its module.

## Relevant code

- `LICENSE` (GPL-3.0, repo root; decision 2026-11-20: the site reuses GPL-3.0 code from the official XRPCode)
- `web/package.json`, `web/next.config.mjs`, `web/tsconfig.json`, `web/vitest.config.ts`, `web/tailwind.config.ts`, `web/postcss.config.mjs`
- `web/src/app/layout.tsx` (root layout)
- `web/src/app/page.tsx` (home page `/`)
- `web/src/app/[slug]/layout.tsx` (robot shell: resolves the robot, top bar)
- `web/src/app/[slug]/page.tsx` (redirect to the default subpage)
- `web/src/app/[slug]/code/page.tsx`, `control/page.tsx`, `twin/page.tsx`, `agent/page.tsx`, `connection/page.tsx` (subpages)
- `web/src/app/not-found.tsx`
- `web/src/site/RobotContext.tsx` (`RobotContext`, `useCurrentRobot()`)
- `web/src/site/TopBar.tsx` (robot top bar / phone bottom bar)
- `web/src/site/RobotPicker.tsx` (several robots match the URL)
- `web/src/site/theme.tsx` (`ThemeProvider`, `useTheme()`)
- `web/src/site/routes.ts` (subpage list, reserved paths)
- `web/src/robot-page/main.tsx` (entry of the robot-page bundle)
- `web/scripts/build-robot-page.mjs` (esbuild build of the robot-page bundle)

Tests: `tests/web/site/*.test.tsx`.

## Imports

- `ConnectionProvider`, `useConnection()`, `useRobot(slug)` from Connection (`web/src/connection/react.tsx`); `formatSlug` from Connection (`identity.ts`); `RobotSummary`, `RobotSession`, `ConnectionState` types.
- `<AppGate>`, `<ConnectionPanel>`, `<ConnectionTab>`, `<ConnectPrompt>`, `<RobotCard>` from Connection.
- `<CodingPanel robot>` from Coding Panel (`web/src/coding/CodingPanel.tsx`).
- `<ControlPanel robot>` from Control Panel (`web/src/control/ControlPanel.tsx`).
- `<DigitalTwin robot>` and `<TwinThumbnailProvider>` from Digital Twin (`web/src/twin/`).
- `<AgentChat robot>` from Agent (`web/src/agent/AgentChat.tsx`).
- `/docs` routes are owned by Doc; `/download/[os]` by App shell.

## Implementations

### web/ project

- Next.js (App Router, latest 15.x), React 19, TypeScript `strict`, Tailwind CSS 4. Package manager `pnpm`.
- Scripts: `dev`, `build` (runs `gen-service-files.mjs` from XRP local, the Blockly vendoring script from Coding Panel, `build-robot-page.mjs`, then `next build`), `test` (Vitest, jsdom), `lint` (ESLint `next/core-web-vitals`), `typecheck`.
- Vitest projects: `unit` (default) and `hardware` (Connection's hardware tests).
- Vercel project root: `web/`. `next.config.mjs`: `output` default (server), `reactStrictMode: true`, and `outputFileTracingIncludes` for `docs/**` (Doc reads markdown at request time). Its `rewrites()` contain the raw-markdown rule specified by Doc (`specs/doc.md`, "Raw markdown"); its `headers()` contain the robot-page rule below.
- No server-side state, accounts or databases: everything robot-related runs in the browser or the local app.

### web/src/site/routes.ts

- `type SubpageId = "code" | "control" | "twin" | "agent" | "connection"`.
- `const SUBPAGES: {id: SubpageId; label: string; icon: string; needsApp: boolean}[]`, in top-bar order:
  1. `code` "Code"
  2. `control` "Control"
  3. `twin` "Robot" (the Digital Twin)
  4. `agent` "Agent" (`needsApp: true`)
  5. `connection` "Connection"
- `DEFAULT_SUBPAGE: SubpageId = "code"`.
- `RESERVED_PATHS = ["docs", "download", "robot-page", "api", "_next"]`. A robot whose bare name equals one of these is still reachable by its full slug (static routes win over `[slug]` in Next.js). `ConnectionPanel` always links to the full slug.
- `subpageHref(slug, id) -> string`: `"/" + slug + "/" + id`.

### web/src/app/layout.tsx

- `<html lang="en">` with `<ThemeProvider>` → `<ConnectionProvider>` → `<TwinThumbnailProvider>` (Digital Twin) → `children`. Connection's provider sits here so connections survive client-side navigation between subpages.
- Metadata: title "XRPCode", description, icons.

### web/src/app/page.tsx

- `"use client"`. Renders the site header (logo, **Docs** link to `/docs`, theme toggle) and `<AppGate><ConnectionPanel /></AppGate>`.

### web/src/site/RobotContext.tsx

- `interface CurrentRobot { slug: string; summary: RobotSummary | null; session: RobotSession | null; state: ConnectionState; robotId: string | null }`.
- `RobotContext` + `useCurrentRobot(): CurrentRobot` (throws outside the robot shell). Modules' page components receive the same object as their `robot` prop, so they can also be used outside the Site (robot-page bundle, tests).

### web/src/app/[slug]/layout.tsx

- `"use client"`. `const {robots, robot, session, state} = useRobot(params.slug)`.
- **Several matches** (`robots.length > 1`): render `<RobotPicker robots>` instead of the subpage. Picking one navigates to the same subpage under that robot's full slug (`router.replace`).
- **No match and not connected**: the subpage still renders (Code can work on the local workspace, Twin and Agent need only the robot id when known), and a banner under the top bar shows `<ConnectPrompt slug>` collapsed to one line ("Not connected — Connect"), expandable.
- Provides `RobotContext` with `{slug, summary: robot, session, state, robotId: robot?.id ?? null}` and renders `<TopBar>` + `children`.
- When the robot's name changes (rename in the Connection tab), the URL is updated with `router.replace` to the new slug, keeping the subpage.

### web/src/app/[slug]/page.tsx

- Server component: `redirect(subpageHref(params.slug, DEFAULT_SUBPAGE))`.

### Subpage files

- Each is a client component of one line, e.g. `code/page.tsx`: `export default function Page() { return <CodingPanel robot={useCurrentRobot()} /> }`.
- `agent/page.tsx`: when `useConnection().mode !== "app"`, shows "The agent needs the XRPCode app" with the AppGate actions instead of `<AgentChat>`.
- `connection/page.tsx`: `<ConnectionTab robotId>` when `robotId` is known, else `<ConnectPrompt slug>`.
- Unknown subpages (`/[slug]/foo`) → `not-found.tsx`.

### web/src/site/TopBar.tsx

- `<TopBar robot: CurrentRobot>`:
  - Left: XRPCode logo (link to `/`), robot name and short id, a status chip: transport badge (USB / Wi-Fi / Bluetooth) and state (`connected`, `running`, `switching`, `disconnected`).
  - Center: one link per entry of `SUBPAGES`, the current one highlighted (`usePathname`). Entries with `needsApp` show a small lock icon outside app mode but stay clickable.
  - Right: **Stop** button, visible while `session.running`; calls `session.stop()` (always reachable, whatever subpage is open). **Docs** link (opens `/docs` in a new tab), theme toggle.
- Below 640 px width the subpage links move to a fixed bottom tab bar (icons + labels); the robot name and Stop stay in the top bar.
- Subpages are switched with `<Link>` (client navigation), so module state that lives in providers above the page (connections, Coding Panel's open editors, see Coding Panel) is kept.

### web/src/site/RobotPicker.tsx

- `<RobotPicker robots: RobotSummary[]>`: "Several robots match this address" and one `<RobotCard>` per robot (name, model, short id, Identify button), newest first.

### web/src/site/theme.tsx

- `ThemeProvider`: `"light" | "dark" | "system"`, stored in `localStorage["xrpcode.theme"]`, default `system`; sets `class="dark"` on `<html>`. `useTheme(): {theme, resolved, setTheme}` (`resolved` is `"light" | "dark"`; editors and the 3D view use it).

### Robot-page bundle

The robot serves a bootstrap page that loads this bundle from `https://xrpcode.cornellcuprobotics.com/robot-page/v1/robot-page.js` (see XRP local, `page.py`). Phones use it over Wi-Fi without the app.

- `web/src/robot-page/main.tsx`: mounts into `#root` a reduced shell: `<ThemeProvider><ConnectionProvider>` (Connection detects `window.__XRP_ROBOT__` and runs in `robotPage` mode), connects to the robot automatically (`useConnection().connect` for the single robot), then shows the same `<TopBar>` with hash routing (`#/control`, `#/code`, `#/connection`) instead of Next.js routes.
- Included subpages (default until issue #5 decides): **Control** (default), **Code**, **Connection**. Twin and Agent are not included (Agent needs the app; Twin's 3D libraries are large).
- `web/scripts/build-robot-page.mjs`: esbuild, `bundle`, `minify`, target `es2020`, output `web/public/robot-page/v1/robot-page.js` and `.css` (Tailwind build). The `v1` path segment changes only when `robotPageVersion` changes in XRP local, so robots with an older service keep loading a compatible bundle.
- `public/robot-page/**` is served with `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=300` (set in `next.config.mjs` `headers()`).

## Tests

### tests/web/site/routes.test.ts

- `subpageHref("alice-0c85e", "code") === "/alice-0c85e/code"`; `SUBPAGES` order and `DEFAULT_SUBPAGE`.

### tests/web/site/robot-layout.test.tsx (React Testing Library, mocked `useRobot` and `next/navigation`)

- One match: renders the top bar and the subpage; `useCurrentRobot()` inside it returns the robot.
- Two matches: renders the picker, not the subpage; picking calls `router.replace` with the full slug and the same subpage.
- No match: renders the subpage and the "Not connected" banner.
- A rename (summary name changes) calls `router.replace` with the new slug.

### tests/web/site/topbar.test.tsx

- The current subpage link is highlighted; Stop is visible only while `session.running` and calls `stop()`; at 375 px width (mocked `matchMedia`) the bottom tab bar is used; the Agent entry shows the lock icon in browser mode.

### tests/web/site/robot-page.test.tsx

- With `window.__XRP_ROBOT__` set and a mocked `ConnectionProvider`: the bundle's shell renders Control first, `#/code` shows the Coding Panel, and Twin/Agent links are absent.
