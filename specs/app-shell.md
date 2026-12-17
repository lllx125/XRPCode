# App shell

The downloadable desktop app **xrpVibe** (Windows and macOS; renamed from "XRPCode app" in issue #74, the website stays XRPCode): a background **Electron** app (main process only, no windows) that hosts the local HTTP API used by the website, owns robot connections (through Connection), runs the agent bridge (through Agent) and the local workspaces (through Coding Panel). The shell itself has almost no logic: it wires the modules together, secures the local server, and handles installation, single instance, the tray icon, start at login and the `xrpcode://` URL scheme.

Decision (2026-11-20, issue #26): the app is TypeScript on Electron, so it shares the robot connection code (`core/`) with the website and needs no second implementation. Electron gives single-instance locking, URL-scheme registration, start-at-login, the tray and installers out of the box. The website stays the only UI; the app never opens a window.

v1 ships **unsigned** (decision 2026-11-20, issue #4). Windows SmartScreen and macOS Gatekeeper show warnings; the docs explain how to open the app. Signing is a later issue.

## Relevant code

- `app/package.json` (package `@xrpcode/app`, `main: dist/main.js`, `@xrpcode/core` a devDependency only because the bundle inlines it (electron-builder refuses production deps outside `app/`), scripts `build` (esbuild bundle of `src/main.ts`, `@xrpcode/core` included; external: native modules, the ESM-only Claude Agent SDK (#166), and `pino` + `pino-roll` (#168: pino starts its transport worker from files next to its own sources, `__dirname/worker.js` and thread-stream's `lib/worker.js`, which do not exist inside the bundle, so the server's logger never starts and every request hangs)), `dev` (`electron .` after build), `dist` (`electron-builder`); dependencies pinned in the lockfile)
- `app/tsconfig.json`
- `app/electron-builder.yml` (installer config; `icon: assets/icon-512.png` for the Windows/macOS app icon)
- `app/src/main.ts` (Electron entry: single instance, URL scheme, login item, tray, server start/stop)
- `app/src/constants.ts` (the constants below; `server.ts` re-exports them; separate file avoids import cycles)
- `app/src/paths.ts` (data, log and workspace directories)
- `app/src/settings.ts` (`Settings`: app settings file)
- `app/src/json-file.ts` (`readJsonFile`, `writeJsonFile`, `writeFileAtomic`: shared by every module's app files)
- `app/src/errors.ts` (`HttpError`, `errorHandler`: shared error → HTTP mapping)
- `app/src/server.ts` (`createServer()`: Fastify app with all module routes)
- `app/src/security.ts` (Host/Origin checks, CORS, Private Network Access)
- `app/src/tray.ts` (tray / menu-bar icon)
- `app/src/updates.ts` (checks for a newer release)
- `app/assets/icon.png` (256×256 brand icon, see `specs/site.md` -> "Brand icon"), `app/assets/icon-512.png` (512×512, installer / app icon), `app/assets/iconTemplate.png` + `iconTemplate@2x.png` (32/64 px macOS menu-bar template: the same rounded box with the X cut out, black on transparent)
- `.npmrc` (repo root: `node-linker=hoisted`, which electron-builder needs to package native dependencies from a pnpm workspace)
- `.github/workflows/app-release.yml` (builds and publishes releases)
- `web/vercel.json` entries `/download/windows` and `/download/macos` (file owned by Site; entries specified here)

Tests: `tests/app/electron-mock.ts` (the `app` project aliases `electron` to it), `tests/app/shell/*.test.ts` (Vitest `app` project, `electron` mocked), `tests/web/download.test.ts`.

## Imports

- `KnownRobotStore`, `Discovery`, `ConnectionManager`, `connectionRoutes(manager)` from Connection (`app/src/connection/`); `RobotError` and its subclasses from Connection (`@xrpcode/core`).
- `setupRoutes({devMode})` from Robot setup (`app/src/robot-setup/api.ts`).
- `WorkspaceManager`, `workspaceRoutes(manager)` from Coding Panel (`app/src/workspace/`).
- `createAgent(deps) -> {routes: FastifyPluginAsync; mcpHandler: (req: IncomingMessage, res: ServerResponse, parsedBody: unknown) => Promise<void>; close(): Promise<void>}` from Agent (`app/src/agent/index.ts`).
- The "Local app contract" in `specs/connection.md` (port, `/api/health`, Origin rule, URL scheme) is implemented here.
- External: `electron`, `electron-builder`, `fastify@5`, `@fastify/websocket`, `pino` + `pino-roll` (Fastify's logger), `esbuild`.

## Implementations

### Constants (`constants.ts`, re-exported by `server.ts`)

- `HOST = "127.0.0.1"`, `PORT = 27823` (#167: below Linux's default ephemeral range 32768+ and Windows' dynamic range 49152+; the old 47823 fell inside the range WSL's mirrored networking reserves on Windows, so the app could not listen there), `APP_NAME = "xrpcode"`.
- `WEBSITE_ORIGIN = "https://xrpcode.cornellcuprobotics.com"`.
- `DEV_ORIGINS = ["http://localhost:5173", "http://localhost:4173"]` (Vite / React Router dev server and `vite preview`), allowed only when `Settings.devMode` is true or the environment variable `XRPCODE_DEV=1` is set.
- `RELEASES_URL = "https://api.github.com/repos/lllx125/XRPCode/releases/latest"`.

### app/src/paths.ts

- `dataDir()`: Electron `app.getPath("userData")`, pinned by `main.ts` to `<appData>/XRPCode` (`%APPDATA%\XRPCode`, `~/Library/Application Support/XRPCode`) so settings, robots, chats and links survive the rename to xrpVibe; `logDir()`: `app.getPath("logs")`. Created on first use.
- `workspacesDir()`: `Settings.workspacesDir` or `os.homedir() + "/XRPCode"` (visible to the user; the parent of the **default** project folders that the Coding Panel creates for robots with no linked folder; links to other folders are stored in `dataDir()/workspaces.json`).
- `setPathsForTests(root)`: redirects all three to a temp folder (tests do not load Electron).

### app/src/json-file.ts

The one place that reads and writes the app's JSON state files (known robots, settings, workspace sync data, chats).

- `readJsonFile<T>(path, fallback: T): Promise<T>`: missing file → `fallback`; invalid JSON → the file is renamed to `<path>.bad` (replacing an older `.bad`) and `fallback` is returned.
- `writeFileAtomic(path, data: Uint8Array | string)`: creates parent folders, writes `<path>.tmp`, `fsync`s it, renames it over `path`.
- `writeJsonFile(path, value)`: `writeFileAtomic(path, JSON.stringify(value, null, 2))`.

### app/src/errors.ts

- `class HttpError extends Error { status: number; code: string }`: thrown by routes for non-robot errors (e.g. `new HttpError(404, "unknown_robot", ...)`, `409 turn_running`, `400 invalid_path`).
- `errorHandler(err, request, reply)` (registered once with `fastify.setErrorHandler`), body always `{code, message}`:
  - `HttpError` → its status.
  - Connection's `RobotBusyError` → `409`; `RobotError` with code `not_found` → `404`; `RobotTimeoutError` → `504`; any other `RobotError` → `502` (body from `robotErrorToJson`).
  - Fastify validation errors → `400 bad_request`.
  - Anything else → `500 internal` (logged with stack; the message sent is generic).

### app/src/settings.ts

- `interface Settings { clientId: string; autostart: boolean; devMode: boolean; extraOrigins: string[]; workspacesDir: string | null; codexPath: string | null }` (defaults `autostart: true`, `devMode: false`, `[]`, `null`, `null`).
- `loadSettings(path = dataDir() + "/settings.json"): Promise<{settings: Settings; firstRun: boolean}>`: `readJsonFile`; when missing (or corrupt), creates it with a new random 128-bit hex `clientId` (the app's Wi-Fi lease id, shared by all browser windows) and `firstRun: true`. Missing fields get defaults.
- `saveSettings(s, path)`: `writeJsonFile`.

### app/src/security.ts

The local server accepts requests only from the XRPCode website (any local program could otherwise drive the robot).

- `allowedOrigins(settings) -> Set<string>`: `WEBSITE_ORIGIN`, plus `DEV_ORIGINS` in dev mode, plus `settings.extraOrigins`.
- `securityHook(settings)`: a Fastify `onRequest` hook on the root instance (it also runs before WebSocket upgrades):
  - **Host check** (DNS-rebinding protection): `Host` must be `127.0.0.1:27823` or `localhost:27823`; otherwise `421`.
  - **Origin check** for every path under `/api/`: `Origin` must be in `allowedOrigins`; otherwise `403` (also for WebSocket upgrades, which are then refused before the handshake). Requests without `Origin` are refused under `/api/`.
  - `/mcp` (Agent's MCP server) has no token (decision 2026-11-20): MCP clients are local programs, which are trusted (they could already reach the robot through the serial port). Browsers always send `Origin` on cross-origin requests, so **any** request to `/mcp` that carries an `Origin` header, even an allowed one, is refused with `403`; this keeps every web page, including the website, away from it. The Host check above still applies.
  - **CORS**: for allowed origins, responses carry `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`. Preflights (`OPTIONS`) answer `204`.
  - **Private / Local Network Access** (Chrome): if a preflight carries `Access-Control-Request-Private-Network: true`, answer with `Access-Control-Allow-Private-Network: true`. Chrome may additionally show its "local network access" permission prompt the first time; the website does not explain it (the AppGate that did was removed in issue #81).

### app/src/server.ts

- `createServer(settings: Settings, modules?: ServerModules): Promise<{fastify: FastifyInstance; start(): Promise<void>; stop(): Promise<void>; manager: ConnectionManager}>`:
  - `ServerModules` is a set of factories (`createStore`, `createDiscovery`, `createManager`, `createWorkspaces`, `createAgent`, `connectionRoutes`, `setupRoutes`, `workspaceRoutes`); when omitted, the real modules are imported lazily. Tests inject fakes.
  - Fastify with `@fastify/websocket`, `securityHook`, `errorHandler`, a raw-body parser for `application/octet-stream` (limit 2 MB), and the logger below.
  - Builds, in this order: `KnownRobotStore()`, `Discovery(store, onChange)`, `ConnectionManager(store, discovery, settings.clientId)`, `WorkspaceManager(manager, workspacesDir(), dataDir())`, `createAgent({manager, workspaces, settings})`.
  - Registers: `connectionRoutes` at `/api/connection`, `setupRoutes({devMode: () => devEnabled(settings)})` at `/api/setup` (`devEnabled(settings)`, exported by `security.ts`: `settings.devMode || XRPCODE_DEV === "1"`, the same rule as the dev origins), `workspaceRoutes(workspaces, {openPath, pickFolder})` at `/api/workspace` (`pickFolder` = Electron `dialog.showOpenDialog({properties: ["openDirectory", "createDirectory"]})` → first path or `null`; after `app.focus({steal: true})`; passed by the real `ServerModules` in `server.ts`, absent with injected test modules), `agent.routes` at `/api/agent`, and `/mcp` (all methods) handed to `agent.mcpHandler(request.raw, reply.raw, request.body)` with `reply.hijack()` (Fastify has already parsed the JSON body).
  - `GET /api/health` → `{"app": "xrpcode", "version": <package version>, "client_id": settings.clientId, "update": updates.latest() ?? null}`.
  - `GET /` → a small HTML page "xrpVibe is running. Open xrpcode.cornellcuprobotics.com" with a link (for users who open the port by hand).
  - `start()`: `discovery.start()`, `updates.startCheck()`, `fastify.listen({host: HOST, port: PORT})` (rejects with `EADDRINUSE` if the port is taken).
  - `stop()`: in this order, each with a 5 s timeout: `agent.close()`, `workspaces.close()`, `manager.disconnect` for each connected robot, `discovery.stop()`, `fastify.close()`.
- Logging: pino through `pino-roll` to `logDir()/xrpcode.<n>.log` (pino-roll adds the file number; 1 MB × 3 files), level `info` (`debug` when `XRPCODE_DEBUG=1`). Request bodies are never logged (they can hold Wi-Fi passwords inside `exec` code, file contents or API keys); a test checks the log after such calls.

### app/src/main.ts

The Electron main process; there are no `BrowserWindow`s.

0. `app.setPath("userData", join(app.getPath("appData"), "XRPCode"))` (keeps the pre-rename data folder; must run before anything reads `userData`, including the single-instance lock).
1. `app.requestSingleInstanceLock()`; if it fails, another xrpVibe is running: `app.quit()` (the running one receives `second-instance`).
2. `second-instance` (with its `argv`) and macOS `open-url`: if the start came from the URL scheme (an argument starting with `xrpcode://`), do nothing (the website is already open and polling); otherwise open the website (`shell.openExternal(WEBSITE_ORIGIN)`). The URL content is ignored in v1 (`xrpcode://open` only starts the app).
3. `app.setAsDefaultProtocolClient("xrpcode")` (Windows: per-user registry entry; macOS: declared in `Info.plist` by electron-builder, see packaging).
4. `const {settings, firstRun} = await loadSettings()`. When packaged: `app.setLoginItemSettings({openAtLogin: settings.autostart})`.
5. `createServer(settings)` and `start()`. On `EADDRINUSE`: `dialog.showErrorBox("xrpVibe", "Port 27823 is used by another program.")` (other start errors: `"xrpVibe could not start: <message>"`) and `app.exit(1)`.
6. `createTray(...)`.
7. On first run: open the website. Otherwise the app starts silently (also at login), so no start option is needed.
8. `window-all-closed` does nothing (there are no windows); `before-quit` waits for `server.stop()`.

### app/src/tray.ts

- `createTray(deps: {manager; settings; saveSettings; onQuit})` with Electron `Tray` and `Menu`:
  - Tooltip "xrpVibe".
  - Icon `assets/icon.png` (macOS: `assets/iconTemplate.png`, a template image for the menu bar).
  - Menu: **Open XRPCode** (opens the website), **Robots** submenu (read-only list from `manager.summaries()`: name, transport, state; rebuilt on manager events, at most every 2 s), **Open projects folder** (`shell.openPath(workspacesDir())`), **Start at login** (checkbox → `settings.autostart`, `setLoginItemSettings`), **Update available: vX** (only when `updates.latest()` is newer; opens the release page), **Open log folder**, **Quit**.

### app/src/updates.ts

- `startCheck()`: one background `GET RELEASES_URL` 30 s after start and then every 24 h (timeout 5 s, failures ignored). Compares `tag_name` (`app-vX.Y.Z`) with the package version.
- `latest() -> {version, url} | null`: the newer release, if any. The app never downloads or installs updates itself.

### Packaging (`app/electron-builder.yml`)

- `appId: edu.cornell.cuprobotics.xrpcode`, `productName: xrpVibe`, `electronVersion: "33.4.11"` (matches `pnpm-lock.yaml`, since `node-linker=hoisted` places `electron` at the workspace root rather than `app/node_modules`), `protocols: [{name: xrpVibe, schemes: [xrpcode]}]` (the `appId` and the `xrpcode://` scheme are unchanged so installs upgrade in place), `asarUnpack: ["**/*.node"]` (native modules of `serialport` and `@stoprocent/noble`). `files` excludes `node_modules/@anthropic-ai/claude-agent-sdk-*/**` (#173): those are the SDK's per-platform Claude Code binaries (~400 MB); no agent is bundled, Agent runs the user's installed Claude Code. The SDK's own JavaScript stays inside the asar.
- Windows: target `nsis` with `oneClick: true`, `perMachine: false` (per-user, no admin), `runAfterFinish: true`, Start-menu entry; `artifactName: xrpVibe-Setup-${version}.exe`.
- macOS: target `dmg`, arch `universal` (if merging the native modules fails, build `arm64` only and record an issue for Intel Macs); `artifactName: xrpVibe-${version}.dmg`; `extendInfo`: `LSUIElement: true` (menu-bar app, no Dock icon), `NSBluetoothAlwaysUsageDescription: "xrpVibe uses Bluetooth to connect to your XRP robots."`, `NSLocalNetworkUsageDescription: "xrpVibe connects to XRP robots on your local network."`.
- `.github/workflows/app-release.yml`: on a tag `app-v*`, builds on `windows-latest` and `macos-latest`: Python 3.11 (`actions/setup-python`; native modules' node-gyp needs distutils, gone in 3.12), `pnpm install`, `pnpm exec vitest run --project app`, `pnpm --filter @xrpcode/app dist --publish never` (`electron-builder.yml` sets `npmRebuild: false`: serialport and noble load their bundled N-API prebuilds, so nothing is compiled); uploads the installer and dmg to the GitHub release for that tag, plus copies under fixed names `xrpVibe-Setup.exe` and `xrpVibe.dmg` (so the website can link to the latest release without an API call). Only app releases are published as GitHub releases, so "latest" is always the newest app.

### Download links (`web/vercel.json` redirects)

- `{ "source": "/download/windows", "destination": "https://github.com/lllx125/XRPCode/releases/latest/download/xrpVibe-Setup.exe", "permanent": false }` and `{ "source": "/download/macos", "destination": "https://github.com/lllx125/XRPCode/releases/latest/download/xrpVibe.dmg", "permanent": false }` (`302`; GitHub redirects to the newest release's asset). Before the first release, GitHub answers 404; the Download page also links to the releases page as a fallback ("All releases").
- Any other `/download/<x>` reaches the SPA fallback → not-found.

## Tests

### tests/app/shell/security.test.ts

- With `fastify.inject` and a dummy route under `/api/`: an allowed `Origin` gets `200` and the CORS headers; a foreign `Origin` → `403`; no `Origin` → `403`; `Host: evil.com:27823` → `421`. A WebSocket upgrade from a foreign origin is refused with `403`.
- A preflight with `Access-Control-Request-Private-Network: true` gets `Access-Control-Allow-Private-Network: true`.
- `/mcp` without `Origin` passes the hook; `/mcp` with any `Origin` (foreign or `WEBSITE_ORIGIN`) → `403`; `/mcp` with `Host: evil.com:27823` → `421`.
- Dev origins are refused unless dev mode is on.

### tests/app/shell/errors.test.ts and json-file.test.ts

- `RobotBusyError` → `409`, `RobotError("not_found")` → `404`, `RobotTimeoutError` → `504`, other `RobotError` → `502`, `HttpError(412, ...)` → `412`, an unknown error → `500` with a generic message; every body is `{code, message}`.
- `readJsonFile`: missing → fallback; corrupt → `.bad` file and fallback. `writeFileAtomic` never leaves a partial file at the target (the write is interrupted by a mocked failure before the rename).

### tests/app/shell/server.test.ts

- `createServer` with module factories mocked: `GET /api/health` returns `app`, `version`, `client_id`; every module's routes are reachable at their prefix; `stop()` calls `agent.close()`, `workspaces.close()`, `disconnect` for each connected robot and `discovery.stop()`, in order.
- After a Connection `exec` call and a workspace file `PUT` (FakeRobot), the log file contains neither the code nor the file content.

### tests/app/shell/settings.test.ts

- First load creates a `clientId` of 32 hex characters and `firstRun: true`, and keeps the id on the next load (`firstRun: false`); a corrupt file is renamed to `.bad` and recreated.

### tests/app/shell/main.test.ts (`electron` mocked)

- `userData` is pinned to `<appData>/XRPCode` (`app.setPath`) before anything else, so data from before the xrpVibe rename is kept.
- When the single-instance lock fails, the app quits without starting the server. `second-instance` without a URL opens the website; with `xrpcode://open` it does not. `EADDRINUSE` shows the error box and exits with 1. First run opens the website; a later run does not. `setLoginItemSettings` follows `settings.autostart` when packaged.

### tests/web/download.test.ts

- With Site's `matchVercelRule`: `/download/windows` and `/download/macos` redirect (302) to the fixed-name latest-release URLs; `/download/linux` matches no redirect.
- `app-release.yml` (parsed as YAML) uploads both versioned and fixed-name assets; `electron-builder.yml` registers the `xrpcode` scheme and is per-user on Windows.

### Manual checks (before each release)

- Fresh install on Windows 11 and macOS 14+: the website detects the app (Chrome, Edge, Safari); the Chrome local network prompt appears once; `xrpcode://open` starts the app; Bluetooth works on macOS after the permission prompt; USB and Bluetooth robots appear in the Connection Panel.
- Safari on macOS: confirm whether `https://xrpcode.cornellcuprobotics.com` may fetch `http://127.0.0.1:27823`. If Safari blocks it, record a `Bug` issue (the app is then unusable from Safari; the Download page would direct Safari users to Chrome).
