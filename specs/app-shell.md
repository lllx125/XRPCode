# App shell

The downloadable XRPCode desktop app (Windows and macOS): a background Python process that hosts the local HTTP API used by the website, owns robot connections (through Connection), runs the agent bridge (through Agent) and the local workspaces (through Coding Panel). The shell itself has almost no logic: it wires the modules together, secures the local server, and handles installation, startup, the tray icon and the `xrpcode://` URL scheme.

v1 ships **unsigned** (decision 2026-11-20, issue #4). Windows SmartScreen and macOS Gatekeeper show warnings; the docs explain how to open the app. Signing is a later issue.

## Relevant code

- `app/pyproject.toml` (package `xrpcode_app`, Python 3.12, dependencies, entry point `xrpcode-app`)
- `app/xrpcode_app/__main__.py` (entry point: argument parsing, single instance, start)
- `app/xrpcode_app/settings.py` (`Settings`: app settings file)
- `app/xrpcode_app/paths.py` (data, config, log directories)
- `app/xrpcode_app/server.py` (`create_app()`: FastAPI app with all module routers)
- `app/xrpcode_app/security.py` (Origin/Host checks, CORS, Private Network Access)
- `app/xrpcode_app/single_instance.py` (detects an already running app)
- `app/xrpcode_app/tray.py` (tray / menu-bar icon)
- `app/xrpcode_app/urlscheme.py` (registers `xrpcode://` on Windows)
- `app/xrpcode_app/autostart.py` (start at login)
- `app/xrpcode_app/updates.py` (checks for a newer release)
- `app/packaging/xrpcode.spec` (PyInstaller spec; macOS `Info.plist` with the URL scheme)
- `app/packaging/build_windows.ps1`, `app/packaging/build_macos.sh`, `app/packaging/installer.iss` (Inno Setup script for Windows)
- `.github/workflows/app-release.yml` (builds and publishes releases)
- `web/vercel.json` entries `/download/windows` and `/download/macos` (file owned by Site; entries specified here)

Tests: `tests/app/shell/test_*.py`, `tests/web/download.test.ts`.

## Imports

- `KnownRobotStore`, `Discovery`, `ConnectionManager`, `build_router(manager)` from Connection (`app/xrpcode_app/connection/`).
- `build_router(...)` from Coding Panel (`app/xrpcode_app/workspace/api.py`) → `WorkspaceManager`.
- `build_router(...)`, `build_mcp_app(...)` from Agent (`app/xrpcode_app/agent/`).
- `build_router(...)` from Digital Twin (`app/xrpcode_app/twin/api.py`).
- The "Local app contract" in `specs/connection.md` (port, `/api/health`, Origin rule, URL scheme) is implemented here.

## Implementations

### Constants (`server.py`)

- `HOST = "127.0.0.1"`, `PORT = 47823`, `APP_NAME = "xrpcode"`.
- `WEBSITE_ORIGIN = "https://xrpcode.cornellcuprobotics.com"`.
- `DEV_ORIGINS = ["http://localhost:3000"]`, allowed only when `Settings.dev_mode` is true or the environment variable `XRPCODE_DEV=1` is set.
- `RELEASES_URL = "https://api.github.com/repos/lllx125/XRPCode/releases/latest"`.

### app/xrpcode_app/paths.py

- `data_dir() -> Path`: `platformdirs.user_data_dir("XRPCode", appauthor=False)`; `config_dir()`, `log_dir()` likewise. Created on first use.
- `workspaces_dir() -> Path`: `Path.home() / "XRPCode"` (visible to the user and to agents; Coding Panel puts one folder per robot here).

### app/xrpcode_app/settings.py

- `@dataclass Settings(client_id: str, autostart: bool = True, dev_mode: bool = False, extra_origins: list[str] = [], workspaces_dir: str | None = None)`.
- `load_settings(path: Path = config_dir() / "settings.json") -> Settings`: creates the file on first run with a new random 128-bit hex `client_id` (the app's Wi-Fi lease id, shared by all browser windows). A corrupt file is renamed to `settings.json.bad` and recreated, keeping no values.
- `save_settings(s, path)`: atomic write (temp file + `os.replace`).

### app/xrpcode_app/security.py

The local server accepts requests only from the XRPCode website (any local program could otherwise drive the robot).

- `allowed_origins(settings) -> set[str]`: `WEBSITE_ORIGIN`, plus `DEV_ORIGINS` in dev mode, plus `settings.extra_origins`.
- `class LocalOnlyMiddleware` (pure ASGI middleware, so it also covers WebSockets):
  - **Host check** (DNS-rebinding protection): `Host` must be `127.0.0.1:47823` or `localhost:47823`; otherwise `421`.
  - **Origin check** for every path under `/api/`: `Origin` must be in `allowed_origins`; otherwise `403` (HTTP) or a close with code `1008` before accept (WebSocket). Requests without `Origin` are refused under `/api/`.
  - `/mcp` (Agent's MCP server) has no token (decision 2026-11-20): MCP clients are local programs, which are trusted (they could already reach the robot through the serial port). Browsers always send `Origin` on cross-origin requests, so **any** request to `/mcp` that carries an `Origin` header, even an allowed one, is refused with `403`; this keeps every web page, including the website, away from it. The Host check above still applies.
  - **CORS**: for allowed origins, responses carry `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`. Preflights (`OPTIONS`) answer `204`.
  - **Private / Local Network Access** (Chrome): if a preflight carries `Access-Control-Request-Private-Network: true`, answer with `Access-Control-Allow-Private-Network: true`. Chrome may additionally show its "local network access" permission prompt the first time; the website explains it (Connection's `AppGate`).

### app/xrpcode_app/server.py

- `create_app(settings: Settings) -> fastapi.FastAPI`:
  - Builds, in this order: `KnownRobotStore()`, `Discovery(store, on_change)`, `ConnectionManager(store, discovery, settings.client_id)`, `WorkspaceManager(connection_manager, workspaces_dir)`, `TwinStore(data_dir() / "twin")`, the Agent bridge.
  - Mounts: `/api/connection` (Connection), `/api/workspace` (Coding Panel), `/api/twin` (Digital Twin), `/api/agent` (Agent), `/mcp` (Agent's MCP app, streamable HTTP).
  - `GET /api/health` → `{"app": "xrpcode", "version": <package version>, "client_id": settings.client_id, "update": <updates.latest() or null>}`.
  - `GET /` → a small HTML page "XRPCode is running. Open xrpcode.cornellcuprobotics.com" with a link (for users who open the port by hand).
  - Lifespan: starts `discovery.start()` on startup; on shutdown closes all robot sessions (`manager.disconnect` for each), stops discovery and the agent bridge, in reverse order, each with a 5 s timeout.
  - Wraps everything in `LocalOnlyMiddleware`.
- `run(settings) -> None`: `uvicorn.Server(Config(app, host=HOST, port=PORT, log_config=<file logging>, ws="websockets"))` on the main asyncio loop. Binding fails if the port is taken; see `__main__.py`.
- Logging: rotating file `log_dir() / "xrpcode.log"` (1 MB × 3), level INFO; `--debug` sets DEBUG. Logs never contain Wi-Fi passwords or API keys (Agent and Connection must pass them as values that are not logged; a test checks the log after a Wi-Fi setup).

### app/xrpcode_app/single_instance.py

- `running_instance(timeout_s: float = 0.5) -> dict | None`: `GET http://127.0.0.1:47823/api/health` with `Origin: WEBSITE_ORIGIN`; returns the JSON when `app == "xrpcode"`, else `None`.
- `port_in_use() -> bool`: tries to bind `HOST:PORT`.

### app/xrpcode_app/__main__.py

- `main(argv)`: options `--debug`, `--no-tray`, `--background` (no browser opening; used by autostart), and an optional positional URL (`xrpcode://open...`, passed by the OS when the scheme is used).
  1. If `running_instance()` returns a result: the app is already running. If started without `--background`, open the website in the default browser (`webbrowser.open(WEBSITE_ORIGIN)`) unless the start came from the URL scheme (then the website is already open and is polling). Exit 0.
  2. If `port_in_use()` (another program owns the port): show a native error dialog ("Port 47823 is used by another program") and exit 1.
  3. `settings = load_settings()`. On Windows, `urlscheme.register()` (idempotent, per user). `autostart.apply(settings.autostart)`.
  4. Start the server on the main thread's asyncio loop and the tray icon on its own thread (`pystray` requires the main thread on macOS: there, the tray runs on the main thread and the server runs in a background thread with its own loop).
  5. On first run (settings file was just created) and not `--background`: open the website.
- Exit from the tray menu stops the server (lifespan shutdown) and exits.

### app/xrpcode_app/tray.py

- `run_tray(state: TrayState, on_quit: Callable[[], None])` with `pystray`:
  - Icon `app/xrpcode_app/assets/icon.png` (and `icon-template.png` on macOS).
  - Menu: **Open XRPCode** (opens the website), **Robots** submenu (read-only list from `ConnectionManager.summaries()`: name, transport, state; refreshed every 5 s), **Open workspaces folder**, **Start at login** (checkbox → `Settings.autostart`, `autostart.apply`), **Update available: vX** (only when `updates.latest()` is newer; opens the release page), **Open log folder**, **Quit**.

### app/xrpcode_app/urlscheme.py

- Windows: `register()` writes `HKCU\Software\Classes\xrpcode` (`URL Protocol` = `""`, `DefaultIcon`, `shell\open\command` = `"<exe>" "%1"`) with `winreg`. Only when the stored command differs from the current executable path.
- macOS: the scheme is declared in the bundle's `Info.plist` (`CFBundleURLTypes`, scheme `xrpcode`), set in `xrpcode.spec`; `register()` is a no-op. URL open events arrive as `argv` (PyInstaller `argv_emulation=True`).
- The URL content is ignored in v1 (`xrpcode://open` only starts the app).

### app/xrpcode_app/autostart.py

- `apply(enabled: bool)`:
  - Windows: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\XRPCode` = `"<exe>" --background`, or delete it.
  - macOS: `~/Library/LaunchAgents/edu.cornell.cuprobotics.xrpcode.plist` with `ProgramArguments` = `[<exe>, "--background"]`, `RunAtLoad` true, or delete it.
  - Not frozen (running from source): does nothing.

### app/xrpcode_app/updates.py

- `start_check()`: one background `GET RELEASES_URL` 30 s after start and then every 24 h (timeout 5 s, failures ignored). Compares `tag_name` (`vX.Y.Z`) with the package version.
- `latest() -> {"version", "url"} | None`: the newer release, if any. The app never downloads or installs updates itself.

### app/packaging

- `xrpcode.spec`: one-folder build (`onedir`, faster start than one-file), windowed (no console), name `XRPCode`, icon, `argv_emulation=True` on macOS, bundle id `edu.cornell.cuprobotics.xrpcode`, `NSBluetoothAlwaysUsageDescription` = "XRPCode uses Bluetooth to connect to your XRP robots.", `NSLocalNetworkUsageDescription` = "XRPCode connects to XRP robots on your local network." Includes package data of Connection, XRP local (`xrp_local/service/`) and Agent.
- `build_windows.ps1`: runs `scripts/sync_service_files.py`, PyInstaller, then Inno Setup (`installer.iss`) → `XRPCode-Setup-<version>.exe`. The installer is per-user (no admin), creates a Start-menu entry, registers the URL scheme, and offers "Start XRPCode".
- `build_macos.sh`: PyInstaller → `XRPCode.app`, then `hdiutil create` → `XRPCode-<version>.dmg` (universal2 Python build when available, else arm64 and x86_64 separately).
- `.github/workflows/app-release.yml`: on a tag `app-v*`, builds on `windows-latest` and `macos-latest`, runs `pytest tests/app -m "not hardware"`, uploads the installer and dmg to the GitHub release for that tag, plus copies under fixed names `XRPCode-Setup.exe` and `XRPCode.dmg` (so the website can link to the latest release without an API call). Only app releases are published as GitHub releases, so "latest" is always the newest app.

### Download links (`web/vercel.json` redirects)

- `{ "source": "/download/windows", "destination": "https://github.com/lllx125/XRPCode/releases/latest/download/XRPCode-Setup.exe", "permanent": false }` and `{ "source": "/download/macos", "destination": "https://github.com/lllx125/XRPCode/releases/latest/download/XRPCode.dmg", "permanent": false }` (`302`; GitHub redirects to the newest release's asset). Before the first release, GitHub answers 404; the AppGate's download buttons also link to the releases page as a fallback ("All releases").
- Any other `/download/<x>` reaches the SPA fallback → not-found.

## Tests

### tests/app/shell/test_security.py

- With `TestClient` and a dummy route under `/api/`: an allowed `Origin` gets `200` and the CORS headers; a foreign `Origin` → `403`; no `Origin` → `403`; `Host: evil.com:47823` → `421`. A WebSocket from a foreign origin is closed with `1008`.
- A preflight with `Access-Control-Request-Private-Network: true` gets `Access-Control-Allow-Private-Network: true`.
- `/mcp` without `Origin` passes the middleware; `/mcp` with any `Origin` (foreign or `WEBSITE_ORIGIN`) → `403`; `/mcp` with `Host: evil.com:47823` → `421`.
- Dev origins are refused unless dev mode is on.

### tests/app/shell/test_server.py

- `create_app` with fake module routers (monkeypatched builders): `GET /api/health` returns `app`, `version`, `client_id`; every module router is mounted at its prefix; shutdown calls `disconnect` for each connected robot and `discovery.stop()`.
- After a Wi-Fi setup call through the Connection router (FakeRobot), the log file does not contain the password.

### tests/app/shell/test_settings.py

- First load creates a `client_id` of 32 hex characters and keeps it on the next load; a corrupt file is renamed to `.bad`.

### tests/app/shell/test_main.py

- When `running_instance` returns a result, `main([])` opens the website and returns 0 without starting the server; with an `xrpcode://open` argument it does not open the browser.
- When the port is taken by another program, `main([])` shows the error (dialog function mocked) and returns 1.

### tests/app/shell/test_urlscheme.py and test_autostart.py

- With `winreg` mocked: the expected keys and values are written; a second call with the same executable writes nothing. Autostart removes its key/plist when disabled. Not frozen → no writes.

### tests/web/download.test.ts

- With Site's `matchVercelRule`: `/download/windows` and `/download/macos` redirect (302) to the fixed-name latest-release URLs; `/download/linux` matches no redirect.
- `app-release.yml` (parsed as YAML) uploads both versioned and fixed-name assets.

### Manual checks (before each release)

- Fresh install on Windows 11 and macOS 14+: the website detects the app (Chrome, Edge, Safari); the Chrome local network prompt appears once; `xrpcode://open` starts the app from the AppGate's **Launch** button; Bluetooth works on macOS after the permission prompt.
- Safari on macOS: confirm whether `https://xrpcode.cornellcuprobotics.com` may fetch `http://127.0.0.1:47823`. If Safari blocks it, record a `Bug` issue (the app is then unusable from Safari; the AppGate would direct Safari users to Chrome).
