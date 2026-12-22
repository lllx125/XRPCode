# Connection

Connect the website and the local app to XRP robots over USB, Bluetooth and Wi-Fi, and give every other module one transport-independent way to talk to a robot (`RobotSession`).

The module covers:

- **Transports**: byte streams to the robot's MicroPython REPL over USB serial, Bluetooth LE (Nordic UART, the official XRP protocol) and Wi-Fi (WebSocket to our robot service).
- **Robot session**: raw-REPL command layer on top of any transport: execute code, run/stop programs, file operations, console, robot info, XPP data.
- **Discovery and connection management**: finding robots, merging the same robot seen over several transports, the transport priority `usb > wifi > bluetooth`, automatic upgrade (app only), manual switching, and the one-active-link rule.
- **Connection Panel UI**: the home-page robot selection panel, the app gate (download / launch / skip), the Wi-Fi setup dialog, and the Connection subpage of a robot.

All code is TypeScript (decision 2026-11-20, issue #26). The robot protocol code is written **once** in the shared package `core/` and used by both the website and the local app:

| Host | Code | What it does |
|---|---|---|
| Shared (`core/`, package `@xrpcode/core`) | Pure TypeScript: no DOM, no React, no Node built-ins; only `fetch`, `WebSocket`, `TextEncoder`, timers | Types, identity rules, transport interface, Wi-Fi WebSocket transport, raw REPL, `ReplRobotSession`, snippets, XPP |
| Website (`xrpcode.cornellcuprobotics.com`, Vercel) | `web/src/connection/`, React | UI; talks to the local app if present, otherwise opens USB/Bluetooth directly with Web Serial / Web Bluetooth |
| Robot-hosted page (`http://<robot>/`) | Same website code, loaded by the robot's bootstrap page | Wi-Fi console to the robot it was served from (phones, browsers without the app) |
| Local app (Windows/macOS, Electron main process) | `app/src/connection/`, Node | Owns all connections when installed; USB through `serialport`, Bluetooth through `@stoprocent/noble`; serves the browser over `http://127.0.0.1:27823` |

Out of scope (other modules or open issues): the robot-side Wi-Fi service, its config file and Wi-Fi setup helpers (XRP local), library/firmware updates and power checks (Robot setup), the local app process/installer/tray/URL scheme/HTTP server (App shell), the robot page layout at `/(name)-(short id)` (Site), the file manager UI and editor (Coding Panel), agents.

Background measurements and official-code bugs this design works around are in `docs/xrpcode-official-issues/`.

## Relevant code

Shared (`core/src/connection/`):

- `core/src/connection/types.ts` (shared types, constants, errors)
- `core/src/connection/identity.ts` (robot names, short ids, URL slugs)
- `core/src/connection/transport.ts` (`Transport` interface)
- `core/src/connection/transports/websocket.ts` (`WebSocketTransport`: Wi-Fi console, used by the robot page and the app)
- `core/src/connection/robot-http.ts` (`fetchRobotStatus`, `postIdentify`)
- `core/src/connection/raw-repl.ts` (raw REPL protocol over a `Transport`)
- `core/src/connection/session.ts` (`RobotSession` interface, `ReplRobotSession`)
- `core/src/connection/snippets.ts` (MicroPython code strings sent to the robot)
- `core/src/connection/xpp.ts` (XPP frame codec, ported from the official `XRPLib/puppet.py` and XRPWeb `connections/connection.ts`)
- `core/src/connection/console-filter.ts` (`XppFilter`: separates XPP frames from console output)
- `core/src/connection/platform.ts` (typed access to `setTimeout`, `TextEncoder`/`TextDecoder`, `fetch`, `AbortController`, `WebSocket` through `globalThis`, because `core/` compiles without DOM/Node types and global declarations would clash with the website's DOM types; plus byte and base64 helpers)
- `core/src/index.ts` (package entry; re-exports everything under `core/src/connection/`, Coding Panel's `core/src/workspace/types.ts` and Agent's `core/src/agent/types.ts`)

Website (`web/src/connection/`):

- `web/src/connection/environment.ts` (device/browser capability detection)
- `web/src/connection/transports/webserial.ts` (USB via Web Serial)
- `web/src/connection/transports/webbluetooth.ts` (Bluetooth via Web Bluetooth)
- `web/src/connection/app-client.ts` (`appRequest`, `appSocket`, `AppClient`, `AppRobotSession`)
- `web/src/connection/manager.ts` (`BrowserConnectionManager`, `getBrowserClientId`)
- `web/src/connection/open-wifi.ts` (`openRobotPageOverWifi`: opens a remembered robot's own page over Wi-Fi and reports whether it loaded)
- `web/src/connection/react.tsx` (`ConnectionProvider`, hooks)
- `web/src/components/connection/ConnectionPanel.tsx` (home-page robot selection)
- `web/src/components/connection/RobotCard.tsx` (one robot widget)
- `web/src/components/connection/OpenWifiDialog.tsx` (progress / result popup of "Open over Wi-Fi")
- `web/src/components/connection/ConnectionTab.tsx` (Connection subpage content)
- `web/src/components/connection/WifiSetupDialog.tsx` (Wi-Fi setup popup)
- `web/src/components/connection/saved-networks.ts` (Wi-Fi networks remembered in this browser, issue #158)
- `web/src/components/connection/WirelessModeCard.tsx` (`<WirelessModeCard>`: Wi-Fi vs Bluetooth mode on the Connection subpage, issue #89)
- `web/src/components/connection/FirstConnectDialogs.tsx` (`<RenameDialog>`, `<WifiRecommendDialog>`: first-connection prompts, issue #89)
- `web/src/components/connection/ConnectPrompt.tsx` (shown on a robot page that is not connected)
- `web/src/components/connection/AppUpdateBanner.tsx` (prompts to update the local app, issue #49)

Local app (`app/src/connection/`):

- `app/src/connection/websocket-polyfill.ts` (`WebSocket` for the Electron main process)
- `app/src/connection/transports/serial.ts` (USB via `serialport`)
- `app/src/connection/transports/ble.ts` (Bluetooth via `@stoprocent/noble`)
- `app/src/connection/store.ts` (known-robots file)
- `app/src/connection/discovery.ts` (USB, Bluetooth and Wi-Fi discovery)
- `app/src/connection/manager.ts` (`ConnectionManager`, `ManagedSession`: merging, priority, auto-upgrade, one link)
- `app/src/connection/api.ts` (Fastify plugin mounted by the app shell)
- `app/src/connection/index.ts` (re-exports `KnownRobotStore`, `Discovery`, `ConnectionManager`, `ManagedSession` and their types; the App shell imports it)

Tests:

- `tests/core/connection/*.test.ts` (Vitest, `core` project)
- `tests/core/connection/fake-robot.ts` (`FakeRobot`: simulated MicroPython REPL; shared by every test that needs a robot, in all projects)
- `tests/web/connection/*.test.ts(x)` (Vitest, jsdom)
- `tests/app/connection/*.test.ts` (Vitest, node)
- `tests/hardware/connection.test.ts` (Vitest `hardware` project)

## Imports

- The **robot Wi-Fi service protocol** (section below) is defined here and implemented by XRP local. The config file format (`/lib/xrpcode/config.json`) is defined by XRP local.
- `setupWifi(session, opts)`, `scanWifi(session)`, `setName(session, name)`, `readConfig(session)`, `wirelessMode(cfg)`, `setWifiEnabled(session, enabled)` from XRP local (`web/src/xrp-local/`), used by `WifiSetupDialog`, `ConnectionTab`, `WirelessModeCard` and `FirstConnectDialogs`.
- `restart(session, reconnect)` and `<RobotSetupCard>` from Robot setup (`web/src/robot-setup/`), used by `WifiSetupDialog` and `ConnectionTab`.
- `readJsonFile`, `writeJsonFile`, `HttpError` and the error handler from App shell (`app/src/json-file.ts`, `app/src/errors.ts`). The App shell registers `connectionRoutes(manager)` and provides `GET /api/health` (see "Local app contract").

## Implementations

### Concepts and rules (apply to every file)

- **Robot id**: `machine.unique_id()` as lowercase hex (16 characters on RP2350/RP2040). It never changes and is the only key used for identity.
- **Short id**: `id[11:16]`, the last 5 hex characters. This is exactly the suffix of the official Bluetooth name (`XRP-<short id>`, built in the official `ble/blerepl.py` as `x[11:]`). Shown to users and used in URLs. Two robots may share a short id; then the full id decides (see `resolveSlug`).
- **Name**: user-editable, stored on the robot in the config file (XRP local). Rules: 1–24 characters, lowercase `a–z`, digits and `-`, must start and end with a letter or digit (`^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$`). Default `xrp-<short id>`. Names need not be unique.
- **Slug**: `<name>-<short id>`, used in `xrpcode.cornellcuprobotics.com/robot/<slug>`. The short id is always the last 5 characters, so names may contain `-`. A bare `/robot/<name>` also works (see `resolveSlug`).
- **Transport kinds and priority**: `"usb" > "wifi" > "bluetooth"` (constant `TRANSPORT_PRIORITY = ["usb", "wifi", "bluetooth"]`).
- **One active link per robot**: a client uses at most one transport to a robot at a time. Opening a new transport to the same robot closes the old one after the new one is verified (same robot id).
- **Controller lease (#131, decided 2026-12-16)**: at most one client id controls a robot at a time, over **any** transport (USB, Bluetooth, Wi-Fi). A client id belongs to a device: the local app uses one id for all its windows; a browser uses one id per origin (`getBrowserClientId`, stored in `localStorage`), so all tabs of one browser share it.
  - The lease lives in the robot service (XRP local `console.py` + `lease.py`) and records the holder's transport. Wi-Fi claims it when the console socket opens (protocol below); USB and Bluetooth claim it with `claimControl` (session.ts) before their first command.
  - A different client is refused (`busy`) unless it explicitly takes over. Takeover is allowed from any transport to any transport (a cable does not win).
  - The robot cannot block USB REPL input, so clients cooperate: a session that does not hold the lease is **read-only** (`ControlInfo.state === "read_only"`) and sends nothing to the robot (no commands, console input, XPP or stop) except **Take over** (`claimControl(true)`). The UI greys out every control and shows `<ReadOnlyBanner>`.
  - **Lease notice**: on every takeover the robot writes `"\x1b]xrp;lease;<transport>;<client id>\x07"` (ESC `]` … BEL) to its console output, which reaches USB and the attached wireless console. Every session strips notices from its byte stream (`LeaseNoticeFilter`); a notice naming another client id makes the session read-only with reason `taken_over`. A Wi-Fi holder is also closed with `4002`, as before.
  - **Release**: Wi-Fi on socket close; USB/Bluetooth on a user `close()` (`SNIPPET_LEASE_RELEASE`, best effort). There is no expiry and no keepalive (minimal robot rule); a lease left behind by a vanished USB/Bluetooth client is cleared with **Take over**. (This replaces the 30 s expiry proposed in #131.)
  - A robot without XRP local answers the claim with `none`: the session counts as controller (nothing to enforce).
- **Running programs**: entering the raw REPL sends Ctrl-C, which interrupts a running program. Connecting therefore does not enter the raw REPL. The first command that needs it does (the official IDE behaves the same on connect).
- **Stop**:
  - USB: send `"\r\x03"` into the console. While a program uses XPP (see "XPP data channel"), the official `puppet.py` turns Ctrl-C off (`kbd_intr(-1)`) and only turns it back on when it reads a `0x03` outside a frame, so the first Ctrl-C may only end XPP polling. Therefore: wait up to 300 ms for `run()` to end, and repeat, at most 3 times (the official XRPWeb also retries).
  - Wi-Fi: send the **interrupt text frame** `"I"` on the console socket (not a `0x03` byte: console bytes may be XPP binary data, which can contain `0x03`). The robot service raises `KeyboardInterrupt` in the running program and stops XPP polling (XRP local, `runstate.py`). Tested over Wi-Fi to interrupt busy loops, sleeps, blocking sockets and XRPLib motor loops in 15–150 ms (with the earlier `0x03` design; the interrupt path on the robot is the same). Repeat like USB if `run()` has not ended.
  - `RawRepl.enter()` after a stop retries `"\r\x03\x03\x01"` up to 3 times, 100 ms apart, because XPP polling may consume the first bytes.
  - Bluetooth: the official robot code cannot interrupt a running program from Bluetooth input. The transport's `stopByReset()` sends the official stop message instead (see `webbluetooth.ts`), which sets `/lib/ble/isrunning` and resets the robot, then reconnects.
  - In every case, after the program has stopped, run the motor reset snippet (`SNIPPET_RESET_BOT`). Ctrl-C alone leaves motors at their last effort.
- **Bluetooth output limit**: the official robot code sends Bluetooth output in fixed 200-byte packets and silently drops whatever exceeds the negotiated MTU − 3 (bug B1). Every snippet run over Bluetooth (by any module) must keep its output small (target < 160 bytes per line, results printed as compact JSON). Programs that print a lot may lose output on clients with MTU < 203 (macOS/iOS). This is a known limitation, not fixed here.
- **Errors** are `RobotError` subclasses everywhere (website, app, API bodies), so the app can return them as JSON and the website rethrows the same class.

### Robot Wi-Fi service protocol (implemented by XRP local)

This is the contract between the clients (this module) and the robot service (XRP local). All paths are on the robot's IP, port 80.

- `GET /xrp/status` → `200 application/json`, answers even while a user program runs:
  ```json
  {"id": "<16 hex>", "short_id": "<5 hex>", "name": "xrp-0c85e", "model": "SparkFun XRP Controller with RP2350",
   "firmware": "1.25.0-preview", "xrplib": "2.1.3", "service": "<SERVICE_VERSION>",
   "wifi": {"ssid": "RedRover", "ip": "10.49.242.25", "rssi": -70},
   "controller": {"client_id": "<id>", "since_ms": 1234} ,
   "running": false, "uptime_ms": 64800}
  ```
  `controller` is `{"client_id", "since_ms", "transport": "wifi" | "usb" | "bluetooth"}` for the lease holder on any transport (#131), `null` when nobody holds the lease. `running` is `true` while code started from any console is executing (`null` when the console is on Bluetooth).
- `POST /xrp/identify` → `204`; blinks the on-board LED for 3 s. Works while a program runs.
- `GET /` → the robot-hosted bootstrap page (HTML). It sets `window.__XRP_ROBOT__ = {"robotPageVersion": 1}` and loads the website's robot-page bundle. The paths in this section are fixed; the bundle uses `location.host` as the robot address.
- `WS /xrp/console?client=<client id>&takeover=<0|1>` → WebSocket. Binary frames carry raw console bytes in both directions, exactly like a serial port: the robot attaches the socket to the REPL (`os.dupterm` slot 0, taking it from the Bluetooth console).
  - If another client id holds the lease (over any transport, #131) and `takeover=0`: the robot accepts, then immediately closes with code `4001` (reason `busy`).
  - With `takeover=1`, the robot closes the previous controller's socket with code `4002` (reason `taken_over`) when the previous holder is on Wi-Fi, attaches the new one, and writes the lease notice (so a USB/Bluetooth holder becomes read-only).
  - A second socket from the **same** client id replaces the first one without `4002`. The client must keep one console socket per robot and per client id.
  - When the robot's console is on Bluetooth (`bluetooth_when_wifi`), the socket is closed with `4003` (reason `bluetooth_console`).
  - Client → robot **text** frame `"I"`: interrupt the running program (see Stop). Binary bytes, including `0x03`, are always passed to the console unchanged; when no program runs, the REPL itself handles a `0x03` byte (e.g. when entering the raw REPL). Other text frames are ignored.
- **Local name**: the service sets the network hostname to the robot name, so `http://<name>.local/` works where the network passes mDNS. Best effort; campus networks may block it.

### XPP data channel (official XRP Puppet Protocol)

Carries Control Panel input to the official `XRPLib.gamepad.Gamepad` (and, later, Dashboard data, issue #21) on every transport. The robot side is the unchanged official `XRPLib/puppet.py` (XRPLib ≥ 2.2.1); XRP local adds no code for it (minimal robot rule). With an older XRPLib the channel never becomes active and the Control Panel shows the library update prompt (Robot setup).

- **Frame**: `AA 55 <type> <len> <payload: len bytes> 55 AA`, `len ≤ 251`. All multi-byte values little-endian.
  - `1` VAR_DEF: `name_len, name (UTF-8), var_type, permissions, var_id`.
  - `2` VAR_UPDATE: `count (1–50)`, then `count` × `var_id, var_type, value` (int: int32, float: float32, bool: 1 byte).
  - `3` SUBSCRIBE: `var_id, rate_hz` (0 = on demand). `4` UNSUBSCRIBE: `var_id`.
  - `5` PROGRAM_START, `6` PROGRAM_END (empty payload). `7` HEARTBEAT.
  - `var_type`: `1` int, `2` float, `3` bool. `permissions`: `1` read-only, `2` write-only, `3` read-write (from the robot's point of view).
  - Standard variable ids 1–37 are fixed (`_STANDARD_VAR_IDS` in `puppet.py`): gamepad `$gamepad.x1, y1, x2, y2` = 1–4 (float), buttons `button_a … dpad_r` = 5–18 (int 0/1), `$gamepad.enabled` = 19 (bool), then IMU, encoders, currents, rangefinder, reflectance, `$voltage` (20–37). Custom variables start at 38 and are announced with VAR_DEF.
- **Paths**:
  - USB and Wi-Fi: frames travel **inside the console byte stream** in both directions (the robot's `USB_STDIO` mode writes frames to stdout and polls stdin every 20 ms). Verified on the robot (2026-11-20, RP2350, MicroPython 1.25 preview): a stream on `os.dupterm` slot 0, which is what our Wi-Fi console is, is read by `select.poll(sys.stdin.buffer)` and receives binary `sys.stdout.buffer.write` output, so Wi-Fi works exactly like USB.
  - Bluetooth: robot → client as notifications on `XPP.tx`; client → robot with a write-with-response on `XPP.rx`.
  - Robot → client frames on the console stream are removed by `XppFilter` (`console-filter.ts`) and delivered as events.
- **Active window**: the session is `xppActive` from a received PROGRAM_START until a PROGRAM_END, the end of `run()`, or the close of the transport. Client → robot frames are sent only while active: before that the robot does not read stdin for XPP, so the bytes would reach the program or the REPL as input.
- **Rate**: the session sends at most one frame per 50 ms per variable set; newer values replace queued ones (the robot subscribes to gamepad variables at 50 Hz).

### Local app contract

- The app shell serves this module's routes at `http://127.0.0.1:27823/api/connection` and `GET http://127.0.0.1:27823/api/health` → `{"app": "xrpcode", "version": "<semver>", "client_id": "<app client id>"}`.
- The app shell only accepts requests whose `Origin` is the website origin (or a configured development origin).
- The URL scheme `xrpcode://open` starts the app (registered by the app shell).
- `APP_BASE_URL = "http://127.0.0.1:27823"` is a constant in `types.ts`.

### core/src/connection/types.ts

- `type TransportKind = "usb" | "wifi" | "bluetooth"`.
- `const TRANSPORT_PRIORITY: TransportKind[] = ["usb", "wifi", "bluetooth"]`.
- `const APP_BASE_URL = "http://127.0.0.1:27823"`.
- `const XRP_USB_IDS: {vendorId: number; productId: number}[]`: `[{vendorId: 0x1b4f, productId: 0x0046}` (SparkFun XRP Controller, RP2350), `{vendorId: 0x2e8a, productId: 0x0005}` (MicroPython on Pico W, beta XRP)`]`.
- `const NUS = {service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e"}` (rx = client → robot write, tx = robot → client indicate).
- `const XPP = {rx: "92ae6088-f24d-4360-b1b1-a432a8ed36ff", tx: "92ae6088-f24d-4360-b1b1-a432a8ed36fe"}` (the official binary data characteristics in the NUS service, used for XPP: rx = client → robot write, tx = robot → client notify).
- `const SYSTEM_PATHS: string[] = ["/lib/XRPLib", "/lib/ble", "/lib/phew", "/lib/AgXRPLib", "/lib/xrpcode", "/boot.py", "/main.py"]` and `isSystemPath(path: string): boolean` (equal to an entry or below a folder entry). Files owned by the official library update and by XRP local (`/main.py` is XRP local's fixed boot launcher, issue #156); the single list used by Coding Panel (read-only, not synced, not backed up), Robot setup (library install) and Agent (instructions).
- `type CloseCode = "user" | "device_lost" | "busy" | "taken_over" | "reset" | "error"`.
- `interface CloseReason { code: CloseCode; message: string }`.
- `interface RobotInfo { id: string; shortId: string; name: string; model: string; firmware: string; xrplib: string | null; service: string | null; wifi: { configured: boolean; ssid: string | null; connected: boolean; ip: string | null } }`.
- `interface RobotStatus`: the JSON of `GET /xrp/status` in camelCase (`shortId`, `wifi`, `controller: {clientId, sinceMs, transport} | null`, `running`, `uptimeMs`, …).
- `interface DirEntry { name: string; type: "file" | "dir"; size: number }`.
- `interface ExecResult { stdout: string; stderr: string }`. A non-empty `stderr` means the code raised; the text is the MicroPython traceback.
- `type ConnectionState = "connecting" | "connected" | "switching" | "disconnected"`.
- `type ControlState = "pending" | "controller" | "read_only"` and `interface ControlInfo { state: ControlState; holder: TransportKind | null; reason: "busy" | "taken_over" | "running" | null }` (#131). `holder` is the lease holder's transport when known (`read_only` only); `reason`: `busy` = another client holds the lease (the REPL is idle), `taken_over` = another client took over this session, `running` = a program is running and this session cannot tell who started it. `pending` = not claimed yet (USB/Bluetooth before the first command).
- `interface RobotSummary { id: string | null; shortId: string | null; name: string | null; model: string | null; transports: Partial<Record<TransportKind, { available: boolean; detail: string }>>; best: TransportKind | null; connection: { transport: TransportKind; pinned: boolean; state: ConnectionState } | null; running: boolean | null; portBusy?: boolean; checking?: boolean; lastSeen: number | null }`.
  - `control: ControlInfo | null` (#131): the connected session's `control` (`null` when not connected). Both managers keep it in sync through `onControl`.
  - `id` is `null` for a USB port or Bluetooth device whose robot has not been identified yet. `detail` is the port name, Bluetooth device name, or IP.
  - For list keys use `summaryKey(s)` (`id`, or `"usb:" + detail` / `"ble:" + detail` while unidentified).
- Errors: `class RobotError extends Error { code: string }` (named so it never shadows a platform error class), and:
  - `RobotBusyError` (`"busy"`): a program is running, or another client holds the lease. A read-only session rejects with `new RobotBusyError("Controlled by another device")`.
  - `TransportClosedError` (`"closed"`, carries the `CloseReason`).
  - `ReplProtocolError` (`"protocol"`): unexpected bytes from the raw REPL.
  - `RobotTimeoutError` (`"timeout"`).
  - `RobotMismatchError` (`"mismatch"`): a transport reached a different robot than expected.
  - `robotErrorFromJson({code, message}): RobotError` (the matching subclass; unknown codes → `RobotError`) and `robotErrorToJson(e)`, used across the app's HTTP API.

### core/src/connection/identity.ts

- `shortIdFromId(id: string): string`: returns `id.toLowerCase().slice(11, 16)`. Throws if `id` is not 16 hex characters.
- `defaultName(shortId: string): string`: `"xrp-" + shortId`.
- `isValidName(name: string): boolean`: the name regex from "Concepts and rules".
- `normalizeName(input: string): string`: lowercases, replaces runs of characters outside `[a-z0-9]` with one `-`, trims `-` from both ends, cuts to 24 characters (trimming a trailing `-` again). Returns `""` if nothing is left.
- `formatSlug(name: string, shortId: string): string`: `name + "-" + shortId`.
- `parseSlug(slug: string): { name: string; shortId: string } | null`: the last 5 characters must be hex and preceded by `-`; the rest must be a valid name. Otherwise `null`.
- `resolveSlug(slug: string, robots: RobotSummary[]): RobotSummary[]`: supports both `/robot/<name>-<short id>` and the name-only `/robot/<name>` URL. Used by the website and by Agent's `resolveRobot`.
  1. If `parseSlug(slug)` succeeds and some robots have that `shortId`, return those, with name matches first, then by `lastSeen` (newest first).
  2. Otherwise, if `slug` is a valid name, return the robots whose `name === slug`, newest first. A name that happens to end in `-<5 hex>` also reaches this step when no short id matches.
  3. Otherwise return `[]`.
  - The caller shows a picker (name, model, short id, Identify button) when more than one robot is returned.
- `shortIdFromBleName(deviceName: string): string | null`: `"XRP-0c85e"` → `"0c85e"`; `null` if the name does not start with `XRP-` followed by 5 hex characters.

### core/src/connection/transport.ts

- `interface Transport`:
  - `readonly kind: TransportKind`
  - `readonly isOpen: boolean`
  - `readonly maxWriteChunk: number` (largest single `write` the transport sends in one piece; callers may pass larger buffers, the transport splits them)
  - `readonly interruptStopsProgram: boolean` (`true` for USB and Wi-Fi: `interrupt()` stops running code)
  - `open(): Promise<void>`
  - `close(): Promise<void>` (idempotent; fires `onClose` with `{code: "user"}`)
  - `write(data: Uint8Array): Promise<void>` (resolves when the bytes were handed to the OS/browser in order; rejects with `TransportClosedError` when closed)
  - `onData(cb: (data: Uint8Array) => void): () => void` (returns an unsubscribe function; chunks arrive in order)
  - `onClose(cb: (reason: CloseReason) => void): () => void`
  - `interrupt(): Promise<void>`: USB writes `"\r\x03"`; Wi-Fi sends the text frame `"I"`; Bluetooth throws (use `stopByReset`).
  - `stopByReset?(): Promise<void>`: Bluetooth only: sends the official stop message, waits for the `reset` close, then reconnects (see `webbluetooth.ts`). Resolves when the transport is open again.
  - `writeXpp(frame: Uint8Array): Promise<void>`: sends one encoded XPP frame. USB and Wi-Fi: same as `write(frame)`. Bluetooth: `XPP.rx`. Called only by the session.
  - `onXppData(cb: (data: Uint8Array) => void): () => void`: XPP bytes that arrive outside the console stream (Bluetooth `XPP.tx` notifications only; never fires on USB/Wi-Fi).
- `abstract class BaseTransport implements Transport`: the listener lists, `isOpen`, `onClose` firing once, and `write` splitting into `maxWriteChunk` pieces through a promise queue (one piece at a time, in order). Every transport below extends it and implements `openImpl`, `closeImpl`, `writeChunk(piece)` and `interrupt()`; it reports bytes with the protected `emitData(bytes)` / `emitXppData(bytes)` and an unexpected close with the protected `handleClose(reason)` (ignored until the next `open()` once fired). `open()` may be called again after a close (Bluetooth reconnect).

### core/src/connection/transports/websocket.ts

The Wi-Fi console. Uses the standard `WebSocket` class from `globalThis`, so the robot page and the app share this file. Browsers have it; the app's Electron main process (Node 20) does not, so the app installs one at startup (`app/src/connection/websocket-polyfill.ts`, #170).

- `class WebSocketTransport extends BaseTransport`
  - `constructor(opts: { host: string; clientId: string; takeover?: boolean })`. `host` is an IP or hostname (the robot page passes `location.host`).
  - `kind = "wifi"`, `maxWriteChunk = 1024`, `interruptStopsProgram = true`, `readonly host`.
  - `open()`: `new WebSocket("ws://" + host + "/xrp/console?client=" + encodeURIComponent(clientId) + "&takeover=" + (takeover ? 1 : 0))`, `binaryType = "arraybuffer"`.
    - Resolves 1 s after `open` (`busyWindowMs` constructor option, default 1000), because the robot first accepts a refused socket. If the socket closes within that window with code `4001`, rejects with `RobotBusyError`; any other early close rejects with `TransportClosedError`.
    - Close codes map to `CloseReason`: `4001` → `busy`, `4002` → `taken_over`, `4003` → `error` with message "The robot's console is on Bluetooth (bluetooth_when_wifi)", `1000` → `user`, anything else → `device_lost`.
  - `write()`: binary frames of at most `maxWriteChunk` bytes. `interrupt()`: the text frame `"I"`.
  - `markLost()`: closes with `device_lost`. The standard `WebSocket` has no ping API, so a silent network drop is detected by status polling: the app's discovery calls it after 2 failed status probes of a connected robot; the robot page does the same with its own 5 s status poll.

### core/src/connection/robot-http.ts

- `fetchRobotStatus(host: string, timeoutMs = 2000): Promise<RobotStatus | null>`: `GET http://<host>/xrp/status`; `null` on any error, timeout or invalid JSON.
- `postIdentify(host: string): Promise<void>`: `POST http://<host>/xrp/identify`. A network error or non-2xx status throws `RobotError("identify_failed")`.

### core/src/connection/raw-repl.ts

Implements the standard MicroPython raw REPL (same as `mpremote`) over any `Transport`.

- `class RawRepl`
  - `constructor(transport: Transport, opts?: { filter?: ByteFilter })`. `ByteFilter = {push(data): Uint8Array; flush(): Uint8Array; readonly holding: boolean}`; the session passes an `XppFilter` adapter. It is applied to **every received byte**, both console bytes and command output (stdout and stderr of `exec` and `execFollow`), before any marker is searched: XPP frames may contain `0x04`, and frames still in flight when a program is stopped must not end up in a traceback (#198). While it holds bytes, an empty push is repeated every ~220 ms so stale bytes are released. A filter that still holds part of a frame when a command's code is sent is flushed and the bytes dropped. Subscribes to `transport.onData` and keeps an internal byte buffer with `readUntil(marker: Uint8Array, timeoutMs: number): Promise<Uint8Array>` (returns the bytes before the marker and consumes the marker).
  - `onConsole(cb: (data: Uint8Array) => void): () => void`: every byte received while **not** inside `enter()`/`exec()`/`exit()` is forwarded here (friendly REPL output and program output).
  - `enter(): Promise<void>`: writes `\r\x03\x03`, waits 100 ms, discards the buffer, writes `\x01`, waits for `raw REPL; CTRL-B to exit\r\n>` (2 s, retry with a fresh `\r\x03\x03\x01`, see the Stop rule). Throws `ReplProtocolError` if the banner never appears.
  - `exec(code: string, timeoutMs = 10000): Promise<ExecResult>`:
    1. Writes the UTF-8 code and `\x04`.
    2. Expects `OK` (2 s). Other bytes → `ReplProtocolError` with the received bytes as `printable()` text.
    3. Reads stdout until `\x04`, then stderr until `\x04`, then the `>` prompt (each within `timeoutMs`).
    - Must already be in raw mode.
  - `execFollow(code: string, onOutput: (data: Uint8Array) => void, timeoutMs = Infinity): Promise<ExecResult>`: like `exec`, but streams stdout bytes to `onOutput` as they arrive. Used for running programs.
  - `exit(): Promise<void>`: writes `\x02` (back to the friendly REPL so `onConsole` works for typing), then swallows the friendly banner up to `>>> ` (at most 1 s) so it does not reach the console after every command.
  - `abort(error)`: pending and further reads of the current command fail with `error`. A transport close does the same with `TransportClosedError(reason)`.
  - Measured on an XRP (MicroPython 1.25): `\x01` → `\r\nraw REPL; CTRL-B to exit\r\n>`; code + `\x04` → `OK<stdout>\x04<stderr>\x04>`; `\x02` → `\r\nMicroPython v1.25.0-preview… \r\nType "help()" for more information.\r\n>>> `.
- Writes are split by the transport. No raw-paste mode (`\x05A\x01`) in this version.

### core/src/connection/snippets.ts

MicroPython source strings used by the session. Each prints compact lines (one JSON line, tab-separated lines, or nothing) and must stay small for Bluetooth (see the output limit rule). String arguments are embedded with `JSON.stringify`, which yields valid Python string literals. Other modules keep their own snippets next to their code and follow the same rules.

- Snippets with arguments are a function `def _x(...)` followed by one call line `_x(*<JSON array of args>)`, built by `snippetCall(body, args)`; `parseSnippetCall(code) -> {template, args} | null` splits them again (used by `FakeRobot` to recognise snippets by template). Indentation is one space (smaller uploads).
- `SNIPPET_INFO`: prints **two** compact JSON lines, `{"id","name","model","fw"}` and `{"lib","svc","cfg","ssid","conn","ip"}` (one line would exceed 160 characters with a 24-character name, the 35-character model and a 32-character SSID). `parseInfoOutput(stdout)` merges them into `RobotInfo` (`name` null → `defaultName`).
  - `id`: `ubinascii.hexlify(machine.unique_id())`. `model`: `sys.implementation._machine`. `fw`: `".".join(map(str, sys.implementation.version[:3]))` plus `-preview` if the version has a 4th part.
  - `lib`: the text between the first pair of quotes in `/lib/XRPLib/version.py` (official location, `__version__ = '2.1.4'`; read as a file, not imported, so the library is not loaded) or `null` if the file is missing. `svc`: the service version read from `/lib/xrpcode/VERSION` or `null`.
  - `name`: from `/lib/xrpcode/config.json`, or `null`.
  - `wifi`: from the config and `network.WLAN(network.STA_IF)`. Must not activate Wi-Fi if it is off.
  - Each line must stay under 160 characters.
- `snippetListDir(path)`: prints one line per entry `name\ttype\tsize` (type `f`/`d`) using `os.ilistdir`.
- `snippetStat(path)`: prints the size, or `-1` if missing.
- `snippetReadFileChunk(path, offset, size)`: prints base64 of `size` bytes from `offset`.
- `snippetWriteFileChunk(path, offset, b64)`: opens `path` with mode `"wb"` when `offset == 0`, else `"ab"`, and writes the decoded bytes.
- `snippetRename(src, dst)`, `snippetRemove(path)` (file, or empty directory), `snippetMkdir(path)` (no error if it exists).
- `SNIPPET_RESET_BOT`: `import sys` / delete `XRPLib.resetbot` from `sys.modules` if present / `import XRPLib.resetbot` (same as the official `main.py` `finally` block). No output. Ignore `ImportError` if XRPLib is missing.
- `snippetRun(path)`: first the official memory clean-up from XRPWeb `executeLines` (delete every module from `sys.modules` except `ble`, `ble.*`, `XRPLib*` **and `xrpcode*`** (our robot service), delete user globals, `gc.collect()`), so a second run does not run out of memory and edited imported files are reloaded; then `exec(compile(open(path).read(), path, "exec"))` wrapped in `try`/`finally` that runs the reset-bot code.
- `SNIPPET_IDENTIFY`: blinks `Pin("LED")` 6 times over 3 s.

- `SNIPPET_LEASE_CLAIM(clientId: string, transport: "usb" | "bluetooth", takeover: boolean)` (#131): `try: from xrpcode import console as _c` / `print(_c.claim(<id>, <transport>, <0|1>))` / `except (ImportError, AttributeError): print('{"r":"none","t":null}')` (an older XRP local has `console` but no `claim`, #153). Written in the `snippetCall` form like the other snippets. Prints one JSON line `{"r": "granted" | "replaced_same" | "taken_over" | "busy" | "none", "t": <holder transport> | null}`. `parseLeaseClaim(stdout)` returns it (anything else → `RobotError("protocol")`).
- `SNIPPET_LEASE_RELEASE(clientId: string)`: `console.release(<id>)` inside the same `try/except (ImportError, AttributeError): pass`; prints nothing.

### core/src/connection/xpp.ts

Port of the frame format in "XPP data channel"; constants and the standard id table copied from the official `XRPLib/puppet.py` (GPL-3.0) and kept in sync by a test.

- `const XPP_TYPE = {VAR_DEF: 1, VAR_UPDATE: 2, SUBSCRIBE: 3, UNSUBSCRIBE: 4, PROGRAM_START: 5, PROGRAM_END: 6, HEARTBEAT: 7}`, `const XPP_VAR = {INT: 1, FLOAT: 2, BOOL: 3}`, `const XPP_STANDARD_IDS: Record<string, number>` (the 37 standard names).
- `type XppValue = {id: number; type: 1 | 2 | 3; value: number | boolean}`.
- `type XppMessage = {type: "var_def"; name: string; varType; permissions; id} | {type: "var_update"; values: XppValue[]} | {type: "subscribe"; id; rateHz} | {type: "unsubscribe"; id} | {type: "program_start"} | {type: "program_end"} | {type: "heartbeat"; payload: Uint8Array}`.
- `encodeXpp(msg: XppMessage): Uint8Array`: builds one frame; a `var_update` with more than 50 values or a payload over 251 bytes is split into several frames (returns them concatenated).
- `decodeXppPayload(type: number, payload: Uint8Array): XppMessage | null` (malformed → `null`).

### core/src/connection/console-filter.ts

- `class XppFilter` (logic ported from XRPWeb `extractCompleteXPPPackets`)
  - `push(data: Uint8Array): {console: Uint8Array; frames: XppMessage[]}`: splits a console chunk into plain console bytes and complete XPP frames. Keeps state across chunks: a trailing `AA`, or `AA 55` with an incomplete frame, is held back. A held-back candidate that turns out invalid (bad end bytes, `len > 251`) is released as console bytes unchanged. A candidate held for more than 300 bytes or 200 ms is released as console bytes.
  - `flush(): Uint8Array` (releases held bytes; called when `run()` ends).
  - `pushXppOnly(data: Uint8Array): XppMessage[]` (for Bluetooth `XPP.tx` data, which contains only frames).
- `class LeaseNoticeFilter` (#131): `push(data: Uint8Array): {bytes: Uint8Array; notices: {transport: TransportKind; clientId: string}[]}` removes complete lease notices (`ESC ] xrp;lease;<transport>;<client id> BEL`) from a chunk. A trailing partial notice (a prefix of `ESC ]xrp;lease;`, or a started notice without its `BEL`) is held back for the next chunk; once held bytes reach 96 without a `BEL`, stop matching the notice pattern, or have been held for more than 200 ms (checked on the next `push`), they are released unchanged. `flush(): Uint8Array` releases held bytes.

### core/src/connection/session.ts

- `interface RobotSession` (implemented by `ReplRobotSession`, the app's `ManagedSession` and the website's `AppRobotSession`; other modules use only this interface). It holds only robot primitives; features built from them (Wi-Fi setup, rename, service install, updates, power check) are functions in their own modules that take a `RobotSession`.
  - `readonly transportKind: TransportKind`
  - `readonly running: boolean`
  - `info(): Promise<RobotInfo>` (cached after the first call; `refreshInfo()` re-reads)
  - `refreshInfo(): Promise<RobotInfo>`
  - `exec(code: string, timeoutMs?: number): Promise<ExecResult>`
  - `run(path: string, onOutput: (data: Uint8Array) => void, source?: string): Promise<ExecResult>` (resolves when the program ends or is stopped; with `source` that code runs instead of the file and nothing is written to the robot, #186; the website's `AppRobotSession` rejects `source` with `not_supported`)
  - `stop(): Promise<void>`
  - `listDir(path: string): Promise<DirEntry[]>`
  - `readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>` (`RobotError("not_found")` if missing)
  - `writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>`
  - `rename(src: string, dst: string): Promise<void>`
  - `remove(path: string): Promise<void>`
  - `mkdir(path: string): Promise<void>`
  - `consoleWrite(data: Uint8Array): Promise<void>` (keystrokes for the interactive console)
  - `onConsole(cb: (data: Uint8Array) => void): () => void` (any number of listeners; all receive the same bytes)
  - `identify(): Promise<void>`
  - `onClose(cb: (reason: CloseReason) => void): () => void`
  - `close(): Promise<void>`
  - `readonly control: ControlInfo` and `onControl(cb: (c: ControlInfo) => void): () => void` (#131; fires on every change).
  - `claimControl(takeover?: boolean): Promise<ControlInfo>` (#131): claims the controller lease (see below); **Take over** calls it with `true`.
  - `readonly xppActive: boolean` (see "XPP data channel": PROGRAM_START seen, program not ended)
  - `onXpp(cb: (msg: XppMessage) => void): () => void`: every decoded robot → client XPP message, from the console stream (USB/Wi-Fi) or `XPP.tx` (Bluetooth).
  - `onXppActive(cb: (active: boolean) => void): () => void`: fires on PROGRAM_START (`true`) and on PROGRAM_END / end of `run()` / close (`false`).
  - `sendXpp(msg: XppMessage): Promise<void>`: sends one message with `transport.writeXpp(encodeXpp(msg))`; a no-op while `!xppActive`. Not queued behind commands (like `consoleWrite`). `var_update` messages sent less than 50 ms after the previous one are merged (per id, latest value wins) and sent when the 50 ms pass.
- `class ReplRobotSession implements RobotSession`
  - `constructor(transport: Transport, opts?: { expectedId?: string; clientId?: string })`. Owns a `RawRepl`. `clientId` is the device's lease id (the browser's `getBrowserClientId()`, the app's id); without it `claimControl` treats the robot as unleased (`controller`).
  - **Controller lease (#131)**:
    - Every byte from the transport first passes through a `LeaseNoticeFilter`, before the `RawRepl` and the `XppFilter`, so notices never reach command parsing, `onConsole` or `run()` output. A notice whose client id is not this session's `clientId` sets `control = {state: "read_only", holder: notice.transport, reason: "taken_over"}`; if `run()` is active it resolves with `stderr = "taken over by another device"` and `running` is cleared (nothing is sent to the robot). Notices with its own id are ignored.
    - Wi-Fi sessions start as `{state: "controller", holder: null, reason: null}` (the open socket is the lease) and never become read-only: losing the lease closes the socket (`taken_over`).
    - USB/Bluetooth sessions start `pending`. `claimControl(takeover = false)`:
      1. Unless `takeover` or this session's own `run()` is active: idle check: write `"\r"` and wait up to 500 ms for the filtered output to end with `">>> "` (the same rule as `identifyPorts`). No prompt → `{state: "read_only", holder: null, reason: "running"}`; nothing else is sent.
      2. With `takeover` and the last result `reason === "running"` (a program is running): the interrupt sequence of `stop()` (USB `interrupt()` with retries; Bluetooth `stopByReset()`), even when this session did not start the program.
      3. Runs `SNIPPET_LEASE_CLAIM(clientId, transportKind, takeover)` as a command (it bypasses the read-only check). `granted`, `replaced_same`, `taken_over`, `none` → `controller`; `busy` → `{state: "read_only", holder: t, reason: "busy"}`.
    - While `pending`, the first queued command runs `claimControl(false)` first. `claimControl` on a session that is already `controller` (or running its own program) returns `control` unchanged without robot traffic. Notices are ignored on Wi-Fi sessions, without a `clientId`, and while `pending`; without a `clientId` the first claim makes the session `controller` without robot traffic.
    - While `read_only`: every queued command, `run`, `stop`, `consoleWrite`, `sendXpp` and USB/Bluetooth `identify` reject with `RobotBusyError("Controlled by another device")` without sending anything. Exception: `info()` / `refreshInfo()` are allowed when `reason === "busy"` (the REPL was just seen idle; needed to identify the robot).
    - `close()`: when `controller`, USB/Bluetooth and not running, runs `SNIPPET_LEASE_RELEASE(clientId)` with a 1 s timeout first (errors ignored).
  - `adoptXpp(active: boolean): void` (not in `RobotSession`; used by the app's `ManagedSession`, bug in issue #44): sets the XPP active window as if PROGRAM_START (`true`) or the end of the program (`false`) had been seen on this session, emitting `onXppActive` when it changes. Needed when a running program is adopted by this session after a USB ↔ Wi-Fi switch: its PROGRAM_START arrived on the previous link.
  - All console bytes pass through an `XppFilter` before reaching `onConsole` and `run()`'s `onOutput`; its frames go to `onXpp`. `transport.onXppData` bytes go through `pushXppOnly`.
  - **Command queue**: all methods except `stop`, `consoleWrite`, `sendXpp`, `identify` over Wi-Fi, the `on*` subscriptions and `close` run one at a time in call order. Each command does `enter()` → snippet(s) → `exit()`, so between commands the robot is in the friendly REPL and the console works.
  - While `running` is `true`, queued commands are rejected with `RobotBusyError`.
  - `info()`: runs `SNIPPET_INFO`, parses JSON, fills `shortId`. If `expectedId` is set and differs, closes the transport and throws `RobotMismatchError`.
  - `run(path, onOutput)`: sets `running`, `enter()`, `execFollow(snippetRun(path), onOutput)`, `exit()`, clears `running`. A traceback in stderr is also passed to `onOutput` so the console shows it.
    - With `source`: `exec(SNIPPET_PREPARE_RUN)` (the clean-up of `snippetRun` alone), `execFollow(source)`, `exec(SNIPPET_RESET_BOT)`. The code is not wrapped in a snippet, which would hold it in memory twice. `ManagedSession.run` passes `source` on and, if the run was adopted by another link, sends `SNIPPET_RESET_BOT` itself after it ends.
  - `stop()`:
    - If `transport.interruptStopsProgram`: `transport.interrupt()`, waits up to 300 ms for `run()` to finish, repeats up to 3 times (see the Stop rule); if it still runs after 3 s, throws `RobotTimeoutError`. Then runs `SNIPPET_RESET_BOT` as a normal command (the official `resetbot` also stops the gamepad and dashboard, which turns Ctrl-C back on).
    - Otherwise (Bluetooth): `transport.stopByReset()`. The robot reboots and the official `main.py` skips the last program because `isrunning` is set, so the motors stop on reboot. `running` is cleared and `run()` resolves with `stderr = "stopped (robot reset)"`.
  - `identify()`: Wi-Fi → `postIdentify(transport.host)` (works while running); USB/Bluetooth → `SNIPPET_IDENTIFY` as a command (rejected while running).
  - Snippet tracebacks become errors: `RobotError("not_found")` when the traceback contains `ENOENT`, otherwise `RobotError("robot_exception", <last traceback line>)`. Text taken from the robot into an error message goes through `printable(text)` (`raw-repl.ts`: drops control characters and U+FFFD, trims), so binary data never reaches a message (#198).
  - `readFile`: `snippetStat` for the size, then `snippetReadFileChunk` in chunks of 3072 bytes over USB/Wi-Fi and 96 bytes over Bluetooth (base64 output ≤ 128 characters).
  - `writeFile`: writes to `path + ".tmp"` with `snippetWriteFileChunk` (chunks of 1536 bytes over USB/Wi-Fi, 768 over Bluetooth), then `snippetRename(path + ".tmp", path)`, so an interrupted upload never leaves a half-written file at `path`.
  - `close()`: exits raw mode if inside it, closes the transport.

### web/src/connection/environment.ts

- `interface Environment { os: "windows" | "macos" | "linux" | "android" | "ios" | "chromeos" | "other"; mobile: boolean; webSerial: boolean; webBluetooth: boolean; onRobotPage: boolean; appSupported: boolean }`.
- `detectEnvironment(nav: Navigator = navigator, win: Window = window): Environment`.
  - `os`: from `nav.userAgentData.platform` when available, else the user-agent string. iPadOS reporting "Macintosh" with `nav.maxTouchPoints > 1` counts as `ios`.
  - `mobile`: `nav.userAgentData.mobile` when available, else `os` is `android` or `ios`.
  - `webSerial`: `"serial" in nav`. `webBluetooth`: `"bluetooth" in nav` (availability checked lazily by `checkBluetoothAvailable()`).
  - `onRobotPage`: `win.__XRP_ROBOT__` is defined.
  - `appSupported`: `os` is `windows` or `macos`, `!mobile`, and `!onRobotPage`.
- `checkBluetoothAvailable(nav: Navigator = navigator): Promise<boolean>`: `await nav.bluetooth.getAvailability?.()` is not `false`.
- `availableDirectTransports(env: Environment): TransportKind[]`: transports the browser can open without the app.
  - `usb` if `webSerial`, `bluetooth` if `webBluetooth`, and `wifi` only if `onRobotPage`, in priority order.
  - On the main website without the app, Wi-Fi is offered only as "open the robot's page" (see `ConnectionPanel`), not as a transport.

### web/src/connection/transports/webserial.ts

- `class WebSerialTransport extends BaseTransport`
  - `constructor(port: SerialPort)`.
  - `kind = "usb"`, `maxWriteChunk = 256`, `interruptStopsProgram = true`.
  - `open()`: `port.open({baudRate: 115200})` (baud is ignored by USB CDC but required by the API). When `port.open` rejects with a busy/in-use error (`NetworkError`, or a message matching `failed to open serial port` / `already open` / `access denied` / `resource busy`), throws `RobotError("port_busy", "This USB port is in use by another tab or program. Close it, or unplug and replug the robot, then try again.")`; other open failures throw `RobotError("port_open_failed", <message>)`. Starts a read loop on `port.readable` that forwards chunks to `onData`. Listens to `navigator.serial` `"disconnect"` for this port → closes with `device_lost`.
  - `close()`: cancels the reader, releases locks, closes the port.
  - `writeChunk()`: through a single `WritableStreamDefaultWriter`.
- `requestXrpPort(): Promise<SerialPort>`: `navigator.serial.requestPort({filters: XRP_USB_IDS.map(id => ({usbVendorId: id.vendorId, usbProductId: id.productId}))})`. Rejects with `RobotError("cancelled")` if the user closes the chooser.
- `grantedXrpPorts(): Promise<SerialPort[]>`: `navigator.serial.getPorts()` filtered by `getInfo()` against `XRP_USB_IDS`.

### web/src/connection/transports/webbluetooth.ts

- `class WebBluetoothTransport extends BaseTransport`
  - `constructor(device: BluetoothDevice)`.
  - `kind = "bluetooth"`, `maxWriteChunk = 200`, `interruptStopsProgram = false`.
  - `open()`: connects GATT (10 s timeout), gets `NUS.service`, writes to `NUS.rx`, starts notifications on `NUS.tx`.
    - Each `characteristicvaluechanged` event's bytes are copied (`new Uint8Array(value.buffer.slice(...))`) and passed to `onData` immediately, in order. No string concatenation (legacy bug B6).
    - `gattserverdisconnected` → close with `device_lost`, unless a stop is in progress (then `reset`).
  - `writeChunk()`: `writeValueWithResponse`. The base class queue keeps pieces strictly one at a time: the robot's receive buffer is 250 bytes, so pieces must never be sent concurrently.
  - XPP: in `open()` also fetches `XPP.rx` and `XPP.tx` from the same service and starts notifications on `XPP.tx` (→ `onXppData`). `writeXpp(f)`: `writeValueWithResponse(f)` on `XPP.rx`, with its own queue so frames do not wait behind console writes. If the robot lacks the characteristics, `writeXpp` is a no-op.
  - `stopByReset()`:
    1. Writes the 11 bytes `"##XRPSTOP##"` with `writeValueWithResponse`, ignoring a rejection caused by the disconnect. The robot then writes `0x01` to `/lib/ble/isrunning` and resets 50 ms later; the transport closes with code `reset`.
       - Build the string from two parts in source (`"##XRPSTOP#" + "#"`) so that uploading this file over Bluetooth cannot trigger the reset.
    2. Reconnects: retries `device.gatt.connect()` every 400 ms until it succeeds or 10 s pass (the official IDE needs ≥ 400 ms after a disconnect before reconnecting), then repeats the `open()` setup.
- `requestXrpDevice(): Promise<BluetoothDevice>`: `navigator.bluetooth.requestDevice({filters: [{namePrefix: "XRP-"}], optionalServices: [NUS.service]})`. Rejects with `RobotError("cancelled")` on cancel.
- `grantedXrpDevices(): Promise<BluetoothDevice[]>`: `navigator.bluetooth.getDevices?.()` filtered by `name?.startsWith("XRP-")`; `[]` if the API is missing.

### web/src/connection/app-client.ts

Every browser call to the local app goes through the two helpers below (Coding Panel's `WorkspaceClient` and Agent's `AgentClient` use them too), so errors and reconnects behave the same everywhere.

- `appRequest<T>(path: string, init?: {method?; json?: unknown; body?: BodyInit; timeoutMs?: number}): Promise<T>`: `fetch(APP_BASE_URL + path)` with JSON encoding of `json`; parses a JSON response (raw `Uint8Array` when the response is `application/octet-stream`; `undefined` for `204` or any 2xx response with an empty body, e.g. `202` with no body (#176)). A non-2xx response with a `{code, message}` body throws `robotErrorFromJson(body)`; a network failure throws `RobotError("app_unreachable")`.
- `appSocket(path: string, handlers: {onMessage(data: string | ArrayBuffer): void; onOpen?(): void}): {send(data: string | Uint8Array): void; close(): void}`: a WebSocket to `ws://127.0.0.1:27823<path>` that reconnects every 2 s until `close()` is called.
- `probeApp(timeoutMs = 800): Promise<AppInfo | null>`: `GET /api/health`. `null` on any failure (app not running, blocked by the browser, or a wrong `app` field). `AppInfo = { version: string; clientId: string; update: {version: string; url: string} | null }` (`update` = App shell's `updates.latest()`: a newer release on GitHub; anything malformed → `null`).
- `MIN_APP_VERSION` (string constant): the oldest app version whose local API this website supports; raised whenever the site starts using a new app route. `isOlderVersion(a, b): boolean` compares dotted numeric versions (`"0.9.1" < "0.10.0"`; a leading `v` and missing parts count as 0).
- `launchApp(): void`: sets `location.href = "xrpcode://open"`. Must be called from a click handler.
- `waitForApp(timeoutMs = 15000): Promise<AppInfo | null>`: calls `probeApp` every 1 s until it succeeds or the time is up.
- `class AppClient`
  - `robots(): Promise<RobotSummary[]>` (`GET /api/connection/robots`).
  - `subscribe(cb: (event: AppEvent) => void): () => void`: `appSocket("/api/connection/events")`. `AppEvent = {type: "robots", robots: RobotSummary[]} | {type: "state", robotId: string, connection: RobotSummary["connection"]} | {type: "closed", robotId: string, reason: CloseReason}`.
  - `connect(robotKey: string, opts?: {transport?: TransportKind; takeover?: boolean}): Promise<void>`.
  - `disconnect(robotId: string): Promise<void>`.
  - `switchTransport(robotId: string, transport: TransportKind | null): Promise<void>`: `null` unpins and returns to automatic.
  - `takeOver(robotId: string): Promise<ControlInfo>` (#131): `POST /api/connection/robots/{id}/take-over`.
  - `session(robotId: string): AppRobotSession`.
- `class AppRobotSession implements RobotSession`: each method maps to one route of `api.ts`. `onConsole` and `consoleWrite` use `appSocket("/api/connection/robots/{id}/console")` (binary frames); `sendXpp`, `onXpp` and `onXppActive` use JSON text frames on the same socket. `run` sends the request and streams output from the same console socket until the response arrives. `running` and `xppActive` follow the `state` events and the socket's `xpp_active` frames.
  - `control` comes from the robot's `RobotSummary.control` in the latest `robots`/`state` event (`pending` until one arrives); `onControl` fires when it changes; `claimControl(takeover)` → `POST /robots/{id}/take-over` when `takeover`, else returns the current `control` (the app claims by itself).

### web/src/connection/manager.ts

Browser-only connection management, used when the app is not available.

- `getBrowserClientId(storage: Storage = localStorage): string`: returns `storage["xrpcode.clientId"]`, creating a random 128-bit hex id the first time.
- `class BrowserConnectionManager`
  - `constructor(env: Environment, storage: Storage = localStorage, deps: {createTransport?(summary, kind, opts): Promise<Transport>; navigate?(url): void; openUsbPort?(port): Promise<Transport>} = {})`. `deps` is for tests: `createTransport` must return an already open transport; `navigate` replaces `location.assign`; `openUsbPort` opens a granted port for `identifyPorts()` (default: `new WebSerialTransport(port)` + `open()`) and must return an already open transport.
  - `type KnownRobot = {id, shortId, name, model, lastTransport, lastIp, lastSeen}` is exported.
  - `list(): Promise<RobotSummary[]>`:
    - Granted USB ports (`grantedXrpPorts`). A port is matched to a robot by its live link (`link.hardware === port`), else by the id `identifyPorts()` found for that port object (`portIds: WeakMap<port, robotId>`). A matched port is listed under its robot (`transports.usb = {available: true, detail: "USB port N"}`). An unmatched port is an unidentified item (`id`, `name` and `shortId` null) with `checking: true` while queued, being probed (including when `list()` is about to start a probe), or waiting in the initial silent boot window (`bootingPorts`); otherwise `running` is `true` when the last probe of that port found a running program, else `null`, and `portBusy` is `true` when the last probe failed to open the port (`failedPorts`). The old "one unowned port + one remembered USB robot" guess (bug #55) is removed: it showed an unnamed duplicate as soon as two remembered robots were last used over USB (bug #85).
      - When `list()` finds an unmatched port that is not being probed, it starts `identifyPorts()` in the background (not awaited), so `list()` stays fast.
    - Bluetooth: only robots with a live Bluetooth link. Granted devices (`grantedXrpDevices`) are **not** listed: being granted does not mean the robot is in range (user decision, #88). They are still used by `restore()`.
    - On the robot page: the robot from `fetchRobotStatus(location.host)`.
    - Remembered robots from `storage["xrpcode.knownRobots"]` (`{id, shortId, name, model, lastTransport, lastIp, lastSeen}[]`) are merged in by `shortId`.
  - `identifyPorts(): Promise<void>`: identifies granted USB ports without interrupting a running program (#85). One run at a time (a second call while one runs returns the running one's promise). Collects granted ports that have no link, no entry in `portIds`, and are not within an active retry cooldown (`bootingPorts` 2 s, `busyPorts` / `failedPorts` 10 s); marks them as `probing` and emits `changed`, then for each port (clearing its `probing` mark and emitting `changed` in `finally` when done):
    1. `deps.openUsbPort(port)`. If that throws (e.g. another tab holds the port), record `failedPorts.set(port, Date.now())`: it stays unidentified with `running: null` and `portBusy: true`. Otherwise clear `failedPorts.delete(port)`.
    2. Write `"\r"` and collect console bytes for up to 300 ms (resolving early once the decoded text ends with `">>> "`). If it does not end with `">>> "`, write `"\r"` once more and wait up to another 300 ms.
    3. If the decoded text ends with `">>> "`, the REPL is idle: build a `ReplRobotSession` on the transport, `info()` with a 5 s timeout, store `portIds.set(port, info.id)` and `remember(info, "usb", null)`. Otherwise, if `text === ""` and this port has fewer than 5 failed boot attempts (`BOOT_PROBE_MAX_ATTEMPTS`), record it in `bootingPorts` with a 2 s retry (`PROBE_FAST_RETRY_MS`) so a freshly plugged-in board running `/boot.py` stays `"checking robot…"` and resolves as soon as `/boot.py` finishes (#108). Otherwise a program is running: clear `bootingPorts` and remember the port as busy (`busyPorts: WeakMap<port, timestamp>`), so it is listed with `running: true`, and do not send Ctrl-C.
    4. Always close the transport afterwards (`finally`), so clicking the card can open the port again.
    - While subscribers exist, schedules a retry timer for the active cooldown (`2 s` during the boot window, `10 s` for busy/failed ports; cleared on `closeAll()` or when the last subscriber leaves). Errors never throw.
    - `connect()` over USB waits for a running `identifyPorts()` to finish before opening the port.
    - A rebooted or re-plugged robot comes back as a new port object with no `portIds` entry, so it is probed again.
  - `forget(robotId: string): void`: removes the robot from `storage["xrpcode.knownRobots"]` and emits `changed`. A robot with a live link is still listed while the link lasts.
  - `rememberedRobot(robotId: string): KnownRobot | null`: the stored entry (the panel needs `name` and `lastIp` for "Open over Wi-Fi").
  - `rememberWifiRobot(info: {id: string; name?: string; model?: string; lastIp: string | null}): void`: stores or updates a Wi-Fi-opened robot in `storage["xrpcode.knownRobots"]` with `lastTransport: "wifi"` and emits `changed` (#130). Ignored if `id` is not a valid 16-hex robot id.
  - `searchUsb(): Promise<RobotSession>` (chooser → open → `info()` → remember).
  - `searchBluetooth(): Promise<RobotSession>`.
  - `connect(summary: RobotSummary, transport: TransportKind, opts?: {takeover?: boolean}): Promise<RobotSession>`: opens the transport (`WebSocketTransport` with `location.host` and `getBrowserClientId()` on the robot page), creates a `ReplRobotSession`, and on USB/Bluetooth calls `info()`. Then remembers the robot.
    - If this browser already has a live link to `summary.id` over the same `transport`, it returns that session without opening anything (going back to the selection page and clicking the connected robot again must not reopen the port: Web Serial throws "port is already open", bug #61).
  - A later `refreshInfo()` on an adopted session (e.g. after a rename) updates the link's info, re-remembers the robot and emits `changed`, so `list()` shows the new name and Site moves the URL to the new slug (bug #60, 2026-12-03). The manager wraps the session's `refreshInfo` for this when it adopts it.
    - If this browser already has a session to the same robot id, it closes the old one after the new `info()` matches (one active link).
    - On the robot page, polls `fetchRobotStatus` every 5 s while connected; 2 failures in a row → `transport.markLost()`.
  - `session(robotId: string): RobotSession | null`.
  - `subscribe(cb): () => void` (events `{type: "changed"}` and `{type: "usbAvailable", robotId}`), `closeAll()`, `reconnect(robotId, timeoutMs, transport?)` (`transport` overrides the last link's kind, #119), and `restore(match)` (reopens a granted USB port / Bluetooth device after a page reload without a chooser; a granted Bluetooth device is matched by the short id in its name, since `list()` no longer lists granted devices).
  - On the robot page, `connect` over Wi-Fi takes the robot's identity from `/xrp/status` instead of the REPL, so a running program is not interrupted.
  - `openRobotPage(input: string): void`: if `input` is an IPv4 address, navigates to `http://<input>/`; otherwise normalizes it as a name, checks remembered `knownRobots` for a matching name with `lastIp` (case-insensitive / normalized) and navigates to `http://<lastIp>/` when found, else `http://<name>.local/` (#124). Stores the address in `storage["xrpcode.recentRobotPages"]` (most recent first, max 10).
  - `recentRobotPages(): string[]`.
  - No automatic transport upgrade in the browser. When a granted USB port for a connected robot is plugged in (`navigator.serial` `connect` event), it only emits a `"usbAvailable"` event so the UI can offer a switch.

- **Controller lease (#131)** in `BrowserConnectionManager`: sessions are created with `clientId: getBrowserClientId(storage)`.
  - `connect` over USB/Bluetooth calls `session.claimControl(opts.takeover === true)` right after the transport opens and **before** `info()`. When the result is `read_only` with reason `running`: if the robot id is already known (identified port, remembered device, or `expectedId`), the session is kept read-only, `info()` is skipped and the remembered robot data is used; otherwise the session is closed and `connect` throws `RobotBusyError("A program is running on the robot")` (ConnectionPanel then offers **Take over**).
  - `connect(summary, {takeover: true})` on a robot that is already connected with a read-only session calls `session.claimControl(true)` instead of reopening the link.
  - `takeOver(robotId): Promise<ControlInfo>`: `sessionFor(robotId).claimControl(true)`; the robot page's Wi-Fi session reconnects with `takeover: true` instead (a Wi-Fi session is never read-only).
  - The session's `onControl` updates the robot's `summary.control` and notifies subscribers.

### web/src/connection/open-wifi.ts

Opens a remembered robot's own page (served by the robot over Wi-Fi, XRP local) from the HTTPS site, and finds out whether it loaded. The site cannot probe `http://<robot>` itself (mixed content, Private Network Access), so the robot page reports back: the robot-page bundle posts a message to its opener once it reaches the robot (see `specs/site.md` -> robot-page bundle).

- `const ROBOT_PAGE_LOADED = "xrp-robot-page-loaded"` (message `type`).
- `type WifiOpenResult = {ok: true; url: string; id?: string; name?: string; model?: string} | {ok: false; reason: "popup_blocked" | "closed" | "timeout" | "other_robot"; tried: string[]; otherName?: string}`.
- `openRobotPageOverWifi(target: {id: string | null; name: string; lastIp: string | null}, opts: {onTry?(url: string): void; timeoutMs?: number; win?: Window; checkHost?(host: string): Promise<{id: string; name?: string; model?: string} | null>}): {result: Promise<WifiOpenResult>; cancel(): void}`:
  - Must be called synchronously from a click or form-submit handler (pop-up blockers allow `window.open` only there).
  - Candidates, in order: `http://<lastIp>/` (when `lastIp` is set), then `http://<name>.local/` (when `name` is not already an IPv4 address; if `name` is an IPv4 address, `http://<name>/` only).
  - **With the app (`checkHost` provided)**: checks each candidate host via `checkHost(host)` (`onTry(url)` before each check) without opening a tab first. First match where `target.id === null || status.id === target.id` opens `win.open(url, "_blank")` (`null` → `popup_blocked`) and returns `{ok: true, url, id: status.id, name: status.name, model: status.model}`. A mismatch (`target.id !== null && status.id !== target.id`) returns `{ok: false, reason: "other_robot", otherName: status.name}` without opening. If no candidate answers → `{ok: false, reason: "timeout"}`.
  - **Without the app (default browser mode)**: opens an empty placeholder tab `win.open("", "_blank")` (no `noopener`, the robot page needs `window.opener`), writes an `"XRP: connecting…"` placeholder into its document, calls `win.focus?.()` so the opener tab (with `<OpenWifiDialog>`) stays in front while connecting, and navigates `opened.location.href` to `candidates[0]`. A `null` `win.open` result → `{ok: false, reason: "popup_blocked"}`.
  - Listens to `message` events on `win`. A message whose `source` is the opened window and whose `data.type === ROBOT_PAGE_LOADED`:
    - `target.id === null || data.id === target.id` → calls `opened.focus?.()` to bring the loaded robot tab forward, then resolves `{ok: true, url, id: data.id, name: data.name, model: data.model}` (only including optional string fields when present).
    - another id → closes `opened` and resolves `{ok: false, reason: "other_robot", otherName: data.name}` (the address now belongs to a different robot).
  - After `timeoutMs` (default 8000) with no such message, if another candidate is left, navigates the opened window to it (`opened.location.href = next`, allowed cross-origin), calls `onTry(next)`, and waits again. When none is left → closes `opened` and resolves `{ok: false, reason: "timeout"}`. `tried` lists every URL tried.
  - The opened window being closed (checked every 500 ms) → `{ok: false, reason: "closed"}`.
  - `onTry(candidates[0])` is called right after opening. `cancel()` removes the listener and timers, closes the placeholder tab if still pending, and resolves nothing further; the result promise settles once. Listeners and timers are removed when it settles.

### web/src/connection/react.tsx

- `<ConnectionProvider>`: created once above all robot routes (Site), so connections survive client-side navigation.
  - On mount: `detectEnvironment()`, then `probeApp()`. Exposes `mode: "app" | "browser" | "robotPage"` and either an `AppClient` or a `BrowserConnectionManager`, plus `app: AppInfo | null` (the last successful probe; `null` outside app mode).
  - Re-probes the app every 5 s while in `browser` mode on an `appSupported` device, so launching the app later switches to `app` mode.
- `useConnection(): { mode; env; robots: RobotSummary[]; connect(summary, opts?: {transport?; takeover?}): Promise<RobotSession>; disconnect(robotId): Promise<void>; switchTransport(robotId, transport | null): Promise<void> ; reconnect(robotId, timeoutMs = 20000, opts?: {transport?: TransportKind}): Promise<RobotSession> }` plus helpers used by the components: `ready: boolean` (first app probe finished), `recheckApp()`, `sessionFor(robotId): RobotSession | null`, `refresh()` (re-read the list now) and `browser: BrowserConnectionManager | null` (`null` in app mode).
  - `reconnect` is used after the robot resets on purpose (Robot setup's `restart`, BOOTSEL, Wi-Fi setup): app mode waits until the robot is available in `robots` again, then `connect`s it; browser mode re-opens the last transport (granted USB port, Bluetooth device, or the robot page's socket) every 1 s until it works. Throws `RobotTimeoutError` after `timeoutMs`. With `opts.transport` (#119): app mode waits until `summary.transports[transport]?.available` and `summary.connection === null`, then `connect(summary, {transport})` (it never falls back to another transport, e.g. Wi-Fi coming up before USB re-enumerates); browser mode passes it through to `BrowserConnectionManager.reconnect(robotId, timeoutMs, transport)`, which uses that kind instead of the last link's kind.
- `useConnection()` also returns `takeOver(robotId): Promise<ControlInfo>` (#131; browser manager or `AppClient`).
- `useLease(robotId: string | null): { control: ControlInfo | null; readOnly: boolean; takeOver(): Promise<void> }` (#131): `control` is the robot's `summary.control`; `readOnly` is `control?.state === "read_only"`. Used by every robot subpage to grey out its controls.
- `useRobot(slug: string): { robots: RobotSummary[]; robot: RobotSummary | null; session: RobotSession | null; state: ConnectionState }`: `robots` is `resolveSlug(slug, all)`. `robot` is the single match, or `null` when there are 0 or several. Used by Site's robot shell.
- `ThumbnailContext: React.Context<(robotId: string) => string | null>`, default `() => null`. Provided by Digital Twin's `<TwinThumbnailProvider>` (mounted by Site); read by `RobotCard`.
- After a full page reload in `browser` mode, the provider tries to reopen the last USB port / Bluetooth device of the robot in the URL without a chooser (`grantedXrpPorts`, `grantedXrpDevices`). If that fails, the robot page shows `<ConnectPrompt>`.

### web/src/components/connection/ConnectionPanel.tsx

- `<ConnectionPanel>` on `/` (redesigned in #88). Up to four sections, in this order: **USB**, **Bluetooth**, **Wi-Fi**, **My robots**.
  - **Found** robots (some transport `available`) appear in exactly one of the first three sections: their `best` transport. **My robots** lists the remembered robots that are not found right now (no available transport). A remembered robot that is found moves out of My robots into its section.
- App mode (the app discovers all three transports): USB, Bluetooth and Wi-Fi sections with the found robots, updated live; My robots with the offline robots, shown dimmed, not clickable and with no actions (the app finds them again by itself).
- Browser mode:
  - **USB** (only if `!env.mobile && env.webSerial`): robots found over USB (identified ports and unidentified ports), with a **Search USB** button in the section header (`browser.searchUsb()`). Hidden on mobile phones (#122).
  - **Bluetooth** (if `env.webBluetooth || env.mobile`): robots connected over Bluetooth now, with a **Search Bluetooth** button in the section header (`browser.searchBluetooth()`). On a mobile browser without Web Bluetooth (e.g. iOS Safari), the button is disabled with a tooltip `"Bluetooth isn't supported in this browser"` and the empty hint notes that Bluetooth isn't supported in that browser (#122).
  - **Wi-Fi** (shown in browser mode too, #116, #122): shows the **Search by name** button (`Search` icon) in the section header and `"Connect your XRP to Wi-Fi, then click Search by name."` when empty (#126). Clicking **Search by name** opens a modal dialog asking for a robot name or IP address (`"xrp-0c85e / 10.0.0.12"`); the input converts uppercase letters to lowercase and deletes illegal characters outside `[a-z0-9.-]` as the user types (#133); submitting looks up any matching remembered robot (`lastIp`, `id`) and opens it via `openRobotPageOverWifi` + `<OpenWifiDialog>` (if IPv4, opens that IP directly; otherwise strips trailing `.local` and normalizes via `normalizeName` → `<name>.local` fallback; `id: matched?.id ?? null`, #116, #124, #133). When `openRobotPageOverWifi` succeeds with an `id`, `browser?.rememberWifiRobot(...)` records the robot so it shows up in **My robots** (#130).
  - **My robots**: always shown (including on mobile phones and when empty, #130). When empty, shows `"Robots you connect to will appear here."`. For each remembered robot not found right now, shows two actions:
    - **Open over Wi-Fi**: calls `openRobotPageOverWifi({id, name, lastIp}, …)` synchronously in the click handler (`browser.rememberedRobot(id)` gives `name` and `lastIp`) and shows `<OpenWifiDialog>` with the handle.
    - **Forget** (icon button, `aria-label` "Forget <name>"): `browser.forget(id)`, no confirmation.
  - The separate "Open a robot by address" fallback section is removed (#122): mobile phones use the same desktop section layout (Bluetooth, Wi-Fi with **Search by name**, My robots; without USB).
  - If `rememberedRobot(id)` returns null for an offline robot, Open over Wi-Fi uses the summary's name (or `xrp-<short id>`) and `lastIp: null`. A summary with `id === null` gets no actions.
  - A found robot whose best transport is Wi-Fi cannot occur in browser mode outside the robot page (the manager lists no Wi-Fi robots there); if it did, it is not shown.
- Robot-page mode: shows only this robot (Wi-Fi section) and connects to it immediately on click.
- Layout and look:
  - Each section is a panel (`card`): a header row with the transport icon in a small tinted tile, the title, a one-line description (USB "Robots plugged in with a cable", Bluetooth "Wireless, up to a few meters", Wi-Fi "Robots on the same network", My robots "Robots this browser has connected to before"), a count chip when non-empty, and the section's action button on the right (`btn btn-secondary btn-sm` with an icon: `Search`). Below 640 px the button wraps under the title.
  - The body is a grid of `RobotCard`s (two columns from 640 px). Empty sections show a short muted hint inside the panel instead of a blank area: USB "Plug in your XRP, then click Search USB." (app mode: "Plug in your XRP with a USB cable."); Bluetooth "Turn on your XRP, then click Search Bluetooth." (app mode: "Turn on your XRP nearby."); Wi-Fi "Connect your XRP to Wi-Fi, then click Search by name." (app mode: "Turn on your XRP on the same Wi-Fi network.", #126); My robots "Robots you connect to will appear here.".
  - Sections are separated by `gap-5`; the panel column is `max-w-3xl`, centered. Uses the existing design tokens and component classes in `web/src/app.css` (no new colors), and works in light and dark themes.
- Clicking a found card:
  - Calls `connect(summary)` (app mode lets the app choose the best transport; browser mode uses the card's section).
  - Then `navigate(robotHref(formatSlug(name, shortId)))` (React Router; `robotHref` from `web/src/site/routes.ts`).
  - If the connection is refused with `RobotBusyError`, shows "Controlled by another device" with **Take over**, which retries with `takeover: true` (any transport, #131). If `connect` or `Search USB` rejects with `RobotError("port_busy")`, shows the localized friendly message `"This USB port is in use by another tab or program. Close it, or unplug and replug the robot, then try again."`.
- **First-connection prompts** (issue #89, decision 2026-12-13), shown after `connect` resolves and **before** navigating (the panel navigates when the last prompt closes), in this order:
  1. **Rename**: if `info().name` is still the default name (`defaultName(info().shortId)`) and the robot id is not in `localStorage["xrpcode.namePrompted"]` (JSON array of ids), opens `<RenameDialog>`. Closing it in any way adds the id to that list (asked once per robot per browser).
  2. **Wi-Fi recommendation**: if the link is not Wi-Fi, `info().service` is null or `info().wifi.configured` is false, and Wi-Fi setup was not dismissed for this robot id (`isWifiSetupDismissed`), opens `<WifiRecommendDialog>` (it replaces opening `<WifiSetupDialog>` directly). **Connect with Wi-Fi** navigates to `robotHref(slug) + "/connection?setup=wifi"` (the Connection subpage opens the Wi-Fi setup there); **Not now** calls `dismissWifiSetup(id)` and navigates as usual.
  - The slug used for navigation is computed after the rename (from `info()` after `refreshInfo`).
  - Robot-page mode shows neither prompt (the robot is already on Wi-Fi there).

### web/src/components/connection/RobotCard.tsx

- `<RobotCard summary onClick? controlledElsewhere? actions?>` (`controlledElsewhere` is set by the panel after a `RobotBusyError`; `actions: ReactNode` is rendered at the right end, used by My robots; without `onClick` the card is not clickable): shows the robot's picture (`useContext(ThumbnailContext)(summary.id)`, when it returns a URL; otherwise a generic XRP icon), the name (or "XRP on USB" for an unidentified USB port, "XRP" otherwise when unknown), the transport badge, and state (`connected`/`running`/`controlled elsewhere`; an unidentified port shows "checking robot…" with a pulsing dot when `checking` is true, else "in use by another tab or program" with a warning dot when `portBusy` is true, else "running a program" when `running` is true, else "click to connect"), plus an **Identify** button (calls `session.identify()` when connected, hidden otherwise; shows a hover and keyboard-focus `role="tooltip"` hint linked via `aria-describedby`, `"Blinks the robot's LED for 3 seconds so you can find it."`). Live cards (USB, Wi-Fi, Bluetooth) also show `model` and `shortId`. Remembered offline cards in **My robots** (`best === null && connection === null`) omit the `model · shortId` line and omit `"offline"` from the state line, showing `"last connected <relative time> via <method>"` when `lastTransport` is known (`USB` / `Bluetooth` / `Wi-Fi`), else `"last connected <relative time>"` from `lastSeen` (`Intl.RelativeTimeFormat` in the current language; issue #117). (`RobotSummary` carries `lastTransport?: TransportKind | null` populated by both browser and app managers.)

### web/src/components/connection/OpenWifiDialog.tsx

- `<OpenWifiDialog name handle onRetry onClose>`: `handle` is the `{result, cancel}` from `openRobotPageOverWifi`; `onRetry` is called from the Try again button's click handler (the panel opens a new attempt there, inside the click); uses `Modal` from `@/site/Modal`.
  - Dialog title "Open over Wi-Fi" while pending and on success.
  - While pending: spinner, "Connecting to <name>…", and the URL being tried (from `onTry`; the panel passes it in as `trying: string | null`).
  - `ok`: "Opened <name> in a new tab." and closes itself after 1.5 s.
  - Failure, title "Couldn't reach <name>", body by reason:
    - `popup_blocked`: "Your browser blocked the new tab. Allow pop-ups for this site, then try again."
    - `closed`: "The robot's tab was closed before it loaded."
    - `other_robot`: "That address now belongs to another robot (<otherName>). <name>'s address has changed: connect it once by USB or Bluetooth to update it."
    - `timeout`: "Tried: <urls>." followed by "Likely causes:" and a list: the robot is off or not on Wi-Fi; this computer and the robot are on different networks; the robot's address changed (connect it once by USB or Bluetooth to update it); the network blocks local names (`.local`), common on campus Wi-Fi; Wi-Fi setup was never done on this robot.
  - Buttons: **Try again** (failure only) and **Close** (calls `handle.cancel()` then `onClose`).

### web/src/components/connection/FirstConnectDialogs.tsx

- `<RenameDialog session onDone(renamed: boolean)>` (`Modal`): title "Name your robot", text "Give this robot a name so you can find it later. You can change it on the Connection page.", a name `<form>` prefilled with `info().name` and validated with `isValidName` (same warning text as `ConnectionTab`), **Save** (Enter submits; `setName(session, name)`, which already refreshes info; errors shown inline) and **Skip**. Both call `onDone`.
- `<WifiRecommendDialog name onConnectWifi() onNotNow()>` (`Modal`): title "Connection with Wi-Fi is recommended", text "Over Wi-Fi, <name> can be reached without a cable, and from phones on the same network. While the robot is on Wi-Fi, its Bluetooth is turned off.", buttons **Not now** (`btn-secondary`) and **Connect with Wi-Fi** (`btn-primary`, autofocus).

### web/src/components/connection/WirelessModeCard.tsx

- `<WirelessModeCard robotId session transportKind running onSetupWifi() onConfig?(state: WirelessState | null)>` (issue #89, decisions 2026-12-12 and 2026-12-13; `onConfig` #120): the robot's **wireless mode**, Wi-Fi or Bluetooth. The radio cannot do both well (B3), so with Wi-Fi on, Bluetooth is off (unless the advanced `bluetooth_when_wifi` is set; not offered in the UI).
  - On mount and after each change (and when `running` becomes false), reads `readConfig(session)` (skipped while `running`: commands are refused; then the card shows the last value read, or "Unknown while a program runs"). `mode = wirelessMode(cfg)`. After each read it calls `onConfig?.({mode, bluetoothWhenWifi: !!cfg.bluetooth_when_wifi, wifiSaved: !!cfg.wifi})` (exported `type WirelessState = {mode: "wifi" | "bluetooth"; bluetoothWhenWifi: boolean; wifiSaved: boolean}`), or `onConfig?.(null)` when unknown (no session, or read skipped/failed), so `ConnectionTab` can grey out transports (#120).
  - Shows a segmented control with two options, **Bluetooth** and **Wi-Fi** (`role="radiogroup"`, `aria-label="Wireless mode"`), the current mode selected, Styling (#120): the selected option is filled with the site's brand gradient (the `btn-primary` class, same as primary buttons elsewhere; #149); the unselected option is greyed (muted text, transparent background) but stays clickable (clicking it starts the switch below); the **Wi-Fi** option, when no network is saved (`!cfg.wifi`), is greyed and labelled "Wi-Fi (not set up)", and clicking it opens `onSetupWifi()` directly; plus a state line: Wi-Fi mode: "Wi-Fi: <ssid>. Bluetooth: off while on Wi-Fi" (or "Bluetooth: on" when `bluetooth_when_wifi`); Bluetooth mode: "Bluetooth: on" plus, when a network is saved but disabled, "Wi-Fi off (saved network: <ssid>)".
  - When the current link is USB, the card says "Connected over USB" in its header; on other links it names that link.
  - The control is disabled while `running` or without a session (title: "Stop the program first").
  - **Switch to Bluetooth** (from Wi-Fi): a confirm dialog "Turn off Wi-Fi?" with "The robot will turn Wi-Fi off and restart, so Bluetooth starts again. The saved network (<ssid>) is kept, so you can turn Wi-Fi back on without the password." If the current link is Wi-Fi, also (warning style) "This connection will drop. Reconnect with Search Bluetooth on the home page." Buttons **Cancel** / **Turn off Wi-Fi**. Confirm → `setWifiEnabled(session, false)`, then close the confirm dialog (`setConfirming(null)`) and restart (see **Restart and reconnect** below).
  - **Restart and reconnect** (both switches; #118, #119): `dropsLink` is true when the switch turns off the current link: to Bluetooth while connected over Wi-Fi, or to Wi-Fi while connected over Bluetooth. Call Robot setup's `restart(session, async () => { if (!dropsLink) await reconnect(robotId, timeout, {transport: transportKind}); })` with `timeout = 45000` when the robot restarts into Wi-Fi (boot joins the network for up to ~8 s before the REPL and USB come up, #108) and `20000` otherwise; `{transport: transportKind}` keeps a USB link on USB instead of letting the robot come back over Wi-Fi. While restarting, the card shows "Restarting the robot…" (Wi-Fi: "Restarting the robot and joining Wi-Fi (up to 30 s)…") and the control is disabled. When `dropsLink` is true, do **not** call `load()` afterwards on the dropped session (#118). If the reconnect fails (`RobotTimeoutError` or any error), the card shows (inline, error style) "The robot did not come back over <USB|Bluetooth|Wi-Fi>. Check it is plugged in and on, then click Reconnect." with a **Reconnect** button that calls `reconnect(robotId, timeout, {transport: transportKind})` (the same `timeout` as the restart) and then `load()`; the page never silently ends up disconnected.
  - **Switch to Wi-Fi** (from Bluetooth): a confirm dialog "Turn on Wi-Fi?" with "While the robot is on Wi-Fi, its Bluetooth is turned off." If the current link is Bluetooth, also "This Bluetooth connection will drop when the robot restarts." Buttons **Cancel** / **Continue**. Continue → if `cfg.wifi` (a saved network) exists: `setWifiEnabled(session, true)` then `restart(...)` (see **Restart and reconnect** below); otherwise calls `onSetupWifi()` (the tab opens `<WifiSetupDialog>`).
  - When a network is saved, a small **Change network** link opens `onSetupWifi()`.
  - Errors (e.g. `RobotBusyError`) are shown inline in the card; the selected option reverts.

### web/src/components/connection/ConnectionTab.tsx

- `<ConnectionTab robotId>`: the content of Site's Connection subpage. Cards from top to bottom (issue #89, 2026-12-13): **Robot name** (Rename), **Connected over** (current transport and method buttons), `<WirelessModeCard>` (always stacked below Connected over, one column at every width, #120), then Robot setup's `<RobotSetupCard>`.
  - **Read only (#131)**: when `useLease(robotId).readOnly`, the Robot name card, the transport buttons, `<WirelessModeCard>` and `<RobotSetupCard>` are greyed out and disabled (wrapper `opacity-50 pointer-events-none select-none` with `aria-disabled="true"`, title "Read only: take over to change settings"); only **Disconnect** stays enabled.
  - Query `?setup=wifi` (from the first-connection prompt): opens `<WifiSetupDialog>` once on mount, then removes the parameter (`setSearchParams` with `{replace: true}`).
  - **Connected over** card (#120, #139): a header row with the title "Connected over" (`text-sm font-medium text-muted`) and, on the right, the **Disconnect** button when connected (`session` or `robot.connection.transport` is present; `btn btn-ghost` with an `Unplug` icon, danger text colour, label "Disconnect"; calls `disconnect(robotId)`), so it is clearly separate from the transport buttons. Below it, a segmented row of three equal-width transport buttons, **USB** (`Usb` icon), **Wi-Fi** (`Wifi` icon), **Bluetooth** (`Bluetooth` icon), each with icon + label; the current transport's button is filled with the brand gradient (`btn-primary`, `aria-pressed="true"`; no status dot, #149), the others are outlined (`btn-secondary`). Hover hints (#152, the button's `title`, shown on its wrapper as today): a disabled button shows its reason (as before); the current transport's button says "Connected over <X>"; any other enabled button says "Switch the connection to <X>" (`xrpcode.connection.switchTo`), except the browser-mode Wi-Fi button (see below). When not connected, a muted line "Not connected" replaces the selection (no button is pressed). The raw `"Connected over: usb"` heading text is gone. (In app mode the **Automatic** button stays, as a small link-style button under the row: "Automatic (best available)".)
  - Clicking a method connects (or reconnects) over it right away (bug #59):
  - **App mode**: Wi-Fi and Bluetooth are enabled when that transport is `available` in the robot's summary (and not greyed by the wireless rules below); **USB** is always enabled (#120). Clicking a button calls `switchTransport(robotId, kind)`, which pins that transport (and reconnects over it). If it rejects (e.g. USB when no cable is detected), an error `<Modal>` opens (see **Switch errors**). The **Automatic** button calls `switchTransport(robotId, null)`.
  - **Browser mode**:
    - **USB** / **Bluetooth**: when the robot's summary has that transport `available` (a granted port / device), `connect(robot, {transport: kind})` without a chooser; otherwise the chooser (`searchUsb()` / `searchBluetooth()`) opens and connects (the old link closes after `info()` matches). So USB → Bluetooth and Bluetooth/Wi-Fi → USB each transfer the connection in one click (#120). Disabled only when the browser lacks the API (and Bluetooth by the wireless rules below). A rejection other than the user cancelling the chooser (`NotFoundError` / `RobotError("cancelled")`, which does nothing) opens the error `<Modal>` (see **Switch errors**).
    - **Wi-Fi**: enabled when the robot's `info().wifi.ip` is known; labelled "Wi-Fi" like the other buttons (#152) and calls `openRobotPage(ip)`; its hover hint says "Open the robot's page (connects over Wi-Fi in a new tab)".
  - **Switch errors** (#120): a failed switch opens a `<Modal>` titled "Couldn't connect over <USB|Wi-Fi|Bluetooth>" with the error message (for USB also "Plug the robot in with a USB cable and make sure no other program is using it, then try again.") and buttons **Try again** (repeats the same click action) and **Close**. It replaces the old bottom banner for switch errors.
  - **Wireless grey-out rules** (#120): `ConnectionTab` keeps `wireless: WirelessState | null` from `<WirelessModeCard onConfig>`. When known: **Bluetooth** is disabled when `wireless.mode === "wifi" && !wireless.bluetoothWhenWifi` (reason "Bluetooth is off while the robot is on Wi-Fi"), unless the current link is Bluetooth; **Wi-Fi** is disabled when `!wireless.wifiSaved` ("Wi-Fi is not set up") or `wireless.mode === "bluetooth"` ("Wi-Fi is off (wireless mode is Bluetooth)"), unless the current link is Wi-Fi. These apply in both modes, on top of the availability rules. When `wireless` is `null` (unknown), only the availability rules apply.
  - Unavailable methods are greyed out with a hover tooltip saying why. The tooltip is on a wrapper `<span title>` and the disabled button has `pointer-events-none` (browsers do not show a disabled button's own `title`). Reasons:
    - USB: browser "USB isn't supported in this browser" (app mode never disables USB, #120).
    - Wi-Fi: "Wi-Fi is not set up" when no IP is known (neither `info().wifi.ip` nor the summary's Wi-Fi detail), else (app mode) "Not reachable over Wi-Fi right now".
    - Bluetooth: app mode "Not in Bluetooth range"; browser "Bluetooth isn't supported in this browser".
  - A pin lasts until the robot disconnects; after a reconnect, the automatic order applies again.
  - **Robot name** card (top): **Rename** (a `<form>`: pressing Enter in the name field or clicking Rename submits; XRP local's `setName(session, name)`, then `session.refreshInfo()`; the robot list then has the new name and Site redirects to `/<new-name>-<shortId>/connection`; when `isValidName(name)` is false, disables Rename and shows `"1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit."` below the name box, matching `RenameDialog`). The separate **Set up Wi-Fi** button is removed: Wi-Fi setup opens from `<WirelessModeCard>` (Switch to Wi-Fi without a saved network, or **Change network**). Robot setup's `<RobotSetupCard>` (versions, updates, restart, firmware loader) stays last.

### web/src/components/connection/WifiSetupDialog.tsx

- `<WifiSetupDialog session onClose>`:
  1. Calls XRP local's `scanWifi(session)` and lists networks with signal strength; also allows typing an SSID.
  2. Takes the password (empty for open networks; the input has `autocomplete="new-password"` so the browser does not fill in a saved password; it is cleared when the user picks a network the scan reported as open). There is **no name field** (issue #89: renaming lives in the Connection tab's top card and the first-connection prompt).
  3. Shows the note: "2.4 GHz networks with a password or open networks only. eduroam and networks with a login page are not supported." and, above **Save**, a warning (warning style, `role="note"`): "While the robot is on Wi-Fi, its Bluetooth is turned off. You can turn Wi-Fi off again from the Connection tab."
  - **Saved on this browser** (issue #158): above the scan list, when `loadSavedNetworks()` is not empty, a section "Saved on this browser" lists the remembered networks (most recently used first), each as a button with the SSID, a small "in range" tag when the scan reported that SSID, and a **Forget** icon button (`aria-label="Forget <ssid>"`, calls `forgetNetwork(ssid)` and removes the row); a **Forget all** link under the list calls `forgetAllNetworks()`. Clicking a remembered network fills the SSID and its password (so the next step is just **Save**). The password input keeps `autocomplete="new-password"`: XRPCode fills it, not the browser's password manager.
  - Above **Save**: a checkbox **Remember this network on this browser** (checked by default; the choice is kept in `localStorage["xrpcode.wifi.remember"]` as `"0"`/`"1"`), with the hint "Saved only in this browser, so setting up the next robot takes one click. Untick on shared computers."
  4. **Save** calls XRP local's `setupWifi(session, {ssid, password})` (no `name`: the robot keeps its name), then shows the IP and asks to restart the robot (Robot setup's `restart(session, () => reconnect(robotId))`). When `setupWifi` resolves and the checkbox is ticked, `rememberNetwork(ssid, password)`; a failed `setupWifi` remembers nothing.
  - **Progress view** (issue #62): while Save or Restart runs, the form is replaced by `<WifiProgress>` so the dialog never looks stuck:
    - An animated Wi-Fi icon: three arcs and a dot in the brand color, the arcs lighting up one after another in a loop (CSS keyframes `xc-wifi-wave`, 1.4 s; respects `prefers-reduced-motion` by showing a slow pulse instead), over a soft brand-colored glow that pulses.
    - Title "Setting up Wi-Fi on the robot..." (Restart: "Restarting the robot...") and the network name below it.
    - A step list for Save: "Installing the XRPCode service" (only shown once reported), "Joining <ssid>", "Saving settings". Done steps show a check, the current one a small spinner, later ones are dimmed. The current step comes from `setupWifi`'s `onStep`.
    - An elapsed-seconds counter ("12 s") and, while joining, the hint "This can take up to 20 seconds."
    - An indeterminate progress bar (a brand gradient segment sliding across, `xc-indeterminate`, 1.2 s).
    - The Modal's close button stays available; closing does not cancel the robot call.
  - A `wifi_failed` error shows the reason from XRP local's `wifiFailureReason(err.status)`, followed by `(status <n>)`:
    - `wrong_password`: "Wrong password."
    - `not_found`: "Network not found. The robot only sees 2.4 GHz networks; check the name and move closer."
    - `no_ip`: "The robot reached the network but got no address. Networks with a login page or device registration (such as RedRover for unregistered devices) may block it; try again."
    - `failed`: "The robot could not join the network. Enterprise networks such as eduroam are not supported."
  - **Not now** sets the per-robot dismiss flag (exported helpers `isWifiSetupDismissed(robotId)` and `dismissWifiSetup(robotId)`).

### web/src/components/connection/saved-networks.ts

Wi-Fi networks remembered in this browser (issue #158), so many robots can be set up quickly. Stored only in `localStorage` on the site's origin; never sent anywhere except to a robot by `setupWifi`. Passwords are stored in plain text (the robot itself also keeps its password in plain text in `/lib/xrpcode/config.json`).

- `interface SavedNetwork { ssid: string; password: string; lastUsed: number }` (`lastUsed` = `Date.now()` ms).
- Storage key `localStorage["xrpcode.wifi.networks"]` = JSON array of `SavedNetwork`. Invalid JSON or a non-array reads as `[]`; entries without a string `ssid` / `password` are dropped.
- `loadSavedNetworks(): SavedNetwork[]`: sorted by `lastUsed`, newest first.
- `rememberNetwork(ssid: string, password: string): void`: replaces any entry with the same `ssid` (case-sensitive), sets `lastUsed`, keeps at most 20 entries (drops the oldest).
- `forgetNetwork(ssid: string): void`, `forgetAllNetworks(): void` (removes the key).
- `rememberChoice(): boolean` (default `true`; `localStorage["xrpcode.wifi.remember"] !== "0"`) and `setRememberChoice(on: boolean)`.
- Every function catches storage errors (private mode, quota) and behaves as if nothing is saved.

### web/src/components/connection/ReadOnlyBanner.tsx

- `<ReadOnlyBanner robotId>` (#131): renders nothing unless `useLease(robotId).readOnly`. A `banner banner-warning` row: a `Lock` icon, the text, and a **Take over** button (`btn btn-primary btn-sm`) that calls `takeOver()` (busy spinner while pending; an error is shown inline after the text).
  - Text by reason: `busy` / `taken_over`: "Read only: this robot is controlled by another device{ over USB | over Wi-Fi | over Bluetooth}." (the transport part only when `holder` is known); `running`: "Read only: a program is running on this robot, maybe started by another device. Take over to stop it."
  - Rendered by Site's robot shell under the top bar.

### web/src/components/connection/AppUpdateBanner.tsx

- `<AppUpdateBanner>`: rendered by Site on the home page (under the header) and in the robot shell (under the top bar). Renders nothing unless `mode === "app"` and `app` is known.
  - `isOlderVersion(app.version, MIN_APP_VERSION)`: a `banner banner-warning`, not dismissible: "This website needs XRPVibe app v{min} or newer (you have v{version}). Update the app to keep using it." with a **Download** link (`app.update?.url`, else the GitHub releases page `https://github.com/lllx125/XRPCode/releases`, new tab).
  - Else, when `app.update` is set and `localStorage["xrpcode.appUpdateDismissed"] !== app.update.version`: a `banner banner-brand`: "XRPVibe app v{update} is available (you have v{version})." with **Download** (`app.update.url`, new tab) and a close button that stores the version in that key (storage errors ignored), so the banner returns only for a newer release.

### web/src/components/connection/ConnectPrompt.tsx

- `<ConnectPrompt slug>`: shown by the robot page when `useRobot(slug).session` is null. It offers the transports `availableDirectTransports(env)` allows (USB/Bluetooth choosers), the app launch in app-capable environments, and a picker when `robots.length > 1`.

### app/src/connection/transports/serial.ts

- `class SerialTransport extends BaseTransport`
  - `constructor(path: string)`. `kind = "usb"`, `maxWriteChunk = 256`, `interruptStopsProgram = true`.
  - `open()`: `new SerialPort({path, baudRate: 115200, autoOpen: false})`, then `open`; `data` events → `onData`; `close` / `error` events → close with `device_lost`.
  - On Windows, opening fails with "Access denied" when another program holds the port. Throw `RobotError("port_busy")` with the message "Port in use by another program (another IDE window or mpremote?)". The same applies on macOS/Linux when the port lock fails ("Cannot lock port", `EBUSY`, "Resource busy"). Other open errors throw `RobotError("port_open_failed", <message>)`.
  - `readonly path`. `writeChunk()`: `port.write(piece)` then `drain`. `interrupt()`: `write("\r\x03")`. `closeImpl()`: removes the listeners and closes the port (errors ignored).
- `listXrpPorts(): Promise<UsbPortInfo[]>`: `SerialPort.list()` filtered by `XRP_USB_IDS` (its `vendorId` / `productId` are hex strings). `UsbPortInfo = {path: string; serialNumber: string | null}`.
  - `serialNumber` is lowercased. On MicroPython rp2 builds the USB serial number equals the hex `unique_id()` in uppercase (verified on 2026-11-20: SparkFun XRP RP2350 reports `BD545C596A4D500A`, `unique_id()` is `bd545c596a4d500a`). The hardware test keeps checking it. A port whose serial is not 16 hex characters is treated as unidentified.

  - Windows (#169): `serialport` may report something else than the USB serial number for a port of a composite device. For a port whose serial is not 16 hex characters, the id is looked up in the registry: `HKLM\SYSTEM\CurrentControlSet\Enum\USB\VID_xxxx&PID_xxxx\<serial>` (the USB device) and `...&MI_00\<instance>` (its serial interface, with `Device Parameters\PortName` = the COM port) carry the same `ContainerID`. The result (also "not found") is remembered per port until the port disappears, so the registry is read once per plug-in.
- `robotIdsByPort(regOutput: string): Map<string, string>` (pure, exported for tests): COM port → lowercased 16-hex serial, from the text of `reg query <key> /s` of both keys.

### app/src/connection/websocket-polyfill.ts

- `installWebSocket(): void`: if `globalThis.WebSocket` is missing, sets it to a subclass of `ws`'s `WebSocket` that turns off `perMessageDeflate` (the robot does not support it). Called first by `main.ts` (#170).

### app/src/connection/transports/ble.ts

- `class BleTransport extends BaseTransport` (`@stoprocent/noble`, which has native Windows and macOS support; the first hardware check of this module is that it connects and streams on both, see Tests)
  - `constructor(peripheral: Peripheral)`. `kind = "bluetooth"`, `interruptStopsProgram = false`.
  - `maxWriteChunk = min(200, peripheral.mtu - 3)` after connecting; 200 before that. `mtu` is exposed so the UI can warn when `mtu < 203` (output may be lost, bug B1).
  - `open()`: `connectAsync()` (10 s timeout), `discoverSomeServicesAndCharacteristicsAsync([NUS.service], [NUS.rx, NUS.tx, XPP.rx, XPP.tx])`, subscribe to `NUS.tx` and `XPP.tx`. `disconnect` event → close with `device_lost` (or `reset` during a stop).
  - `writeChunk()`: `NUS.rx` `writeAsync(piece, false)` (with response). `writeXpp`: `XPP.rx`, own queue.
  - `stopByReset()`: same steps and timings as `webbluetooth.ts` (stop message from two string parts, reconnect every 400 ms for up to 10 s). Waits at most 5 s for the `reset` close (`RobotTimeoutError` otherwise); a failed reconnect throws `RobotError("reconnect_failed")`. The `reset` close fires once per open period (BaseTransport rule); the session ignores it while it is stopping.
  - noble UUIDs are compared lowercase without dashes. `characteristic` `data` and `peripheral` `disconnect` listeners are removed on every close, so a reconnect never doubles them. Data buffers are copied into new `Uint8Array`s. `interrupt()` throws `RobotError("unsupported")`. If the robot lacks `XPP.rx`/`XPP.tx`, `writeXpp` is a no-op.
  - `readonly address` (`peripheral.address`, or `peripheral.id` when the address is empty, as on macOS) and `readonly mtu: number | null`.
- `scanXrpDevices(onDevice: (d: {peripheral; name: string; shortId: string; rssi: number}) => void): {stop(): Promise<void>}`: `startScanningAsync([], true)`; devices whose local name matches `shortIdFromBleName`. noble is imported lazily on the first scan or connect (it prints a warning and reports `unsupported` on machines without an adapter); an adapter that is not powered on within 3 s, or any scan error, means "no devices" and is not thrown.

### app/src/connection/store.ts

- `class KnownRobotStore`
  - `constructor(path = paths.dataDir() + "/robots.json")`.
  - `load(): Promise<Map<string, KnownRobot>>` (keyed by id) through App shell's `readJsonFile` (missing → empty; corrupt → renamed to `.bad`, empty).
  - `load()` reads the file once and caches the map; later calls return the cache. `get`, `byShortId` and `all(): KnownRobot[]` are synchronous on the cache (empty until `load()` resolved); `Discovery.start()` and every `ConnectionManager` method that needs the store await `load()` first.
  - `upsert(robot)`, `remove(id)`, `get(id)`, `byShortId(shortId): KnownRobot[]`. Writes with `writeJsonFile` (atomic), one write at a time (later writes queue behind earlier ones). The file is a JSON array of `KnownRobot` objects.
- `interface KnownRobot { id; shortId; name; model; lastIp: string | null; lastTransport: TransportKind | null; lastSeen: number; bleAddress: string | null }`.

### app/src/connection/discovery.ts

- `class Discovery`: produces availability per transport, without opening robot consoles (discovery must never interrupt a running program).
  - `constructor(store: KnownRobotStore, onChange: () => void)`.
  - `subscribe(cb: () => void): () => void`: more change listeners, called after `onChange`. The `ConnectionManager` constructor subscribes itself, so the App shell can pass a no-op `onChange`.
  - `start()` / `stop()`: run the three loops below. Each loop schedules its next run only after the previous one finished (no overlapping probes). `stop()` also stops a running Bluetooth scan.
  - `setActive(active: boolean)`: continuous Bluetooth scanning while `true` (the API calls it while `/events` has subscribers).
  - `pauseBle(paused: boolean)`: counted (nested calls allowed); while paused, no Bluetooth scan runs. The manager pauses it while opening a Bluetooth connection.
  - **USB loop** (every 1 s): `listXrpPorts()`. Each port becomes `UsbSeen {path, robotId | null}`, with `robotId` = `serialNumber` when it is 16 hex characters.
  - **Bluetooth loop**: `scanXrpDevices` for 5 s every 15 s, plus continuously while the Connection Panel has subscribers (`setActive(true)`). Devices become `BleSeen {address, name, shortId, rssi, peripheral}` (keyed by address; `name` is the device name `XRP-<short id>`). An entry is dropped 20 s after its last advertisement (a connected robot stops advertising; the manager counts the connected transport as available itself). The scanner is paused while a Bluetooth connection is being opened.
  - **Wi-Fi loop** (every 5 s): for each known robot with `lastIp`, `fetchRobotStatus(lastIp)`.
    - If the reply's `id` equals the robot's id → `WifiSeen {ip, status}`.
    - No answer (#203): a robot that is currently listed gets one immediate second try in the same round. It stays listed (last status) after one failed round and is dropped after 2 failed rounds in a row, so one lost request does not make it flicker. If another robot answers at that IP, it is dropped at once.
    - If it fails 3 times in a row, try `<name>.local` once per minute; on success, update `lastIp`.
    - Consecutive failed probes per robot id are counted in the snapshot (`wifiFailures`); a success resets the count to 0 (entry removed). A robot connected over Wi-Fi whose probe fails 2 times in a row: the manager calls `transport.markLost()`.
    - The `.local` fallback uses the known robot's `name`; on success `WifiSeen.ip` (and the stored `lastIp`) is `status.wifi.ip`, or the `.local` hostname if the status has no IP.
    - A robot connected over USB/Bluetooth reports its IP in `info()`; the manager stores it, so the loop can find it once it joins Wi-Fi.
  - `snapshot(): {usb: UsbSeen[]; ble: BleSeen[]; wifi: Map<string, WifiSeen>; wifiFailures: Map<string, number>}`.
  - `onChange` is called whenever the snapshot changes. Compared fields: USB paths and ids; Bluetooth addresses, names and short ids (not `rssi`, which changes with every advertisement); Wi-Fi id, IP, `running`, `name` and controller client id (not `uptimeMs`); `wifiFailures`.
  - Errors of `listXrpPorts` / `fetchRobotStatus` / scanning are treated as "nothing seen" and never thrown.

### app/src/connection/manager.ts

- `class ConnectionManager`
  - `constructor(store: KnownRobotStore, discovery: Discovery, clientId: string)`. `clientId` is the app's id, used for the Wi-Fi lease.
  - `summaries(): RobotSummary[]`: merges the discovery snapshot and the store.
    - Every known robot of the store is listed (all transports unavailable when nothing sees it). USB entries with an id merge by id. Bluetooth entries merge into a known robot whose `bleAddress` equals the device address, else by short id when exactly one known robot has that short id; otherwise they stay separate entries keyed `ble:<device name>` (`summaryKey`; `detail` is the device name). Wi-Fi entries merge by id (the status `name` and `running` win).
    - An unidentified USB port whose robot was learned by connecting (`info()`) merges into that robot until the port disappears or another robot answers on it (#169), so one robot is never listed twice.
    - A robot's current connection transport is always listed as available (a connected Bluetooth robot does not advertise).
    - `running` is the session's `running` while connected, else the Wi-Fi status `running`, else `null`.
    - `best` is the first available transport in `TRANSPORT_PRIORITY`.
  - `connect(key: string, opts?: {transport?: TransportKind; takeover?: boolean}): Promise<ManagedSession>`:
    - `key` is a robot id or an unidentified `usb:<port>` / `ble:<device name>` key; an unknown key throws App shell's `HttpError(404, "unknown_robot")`, an unavailable transport `HttpError(409, "transport_unavailable")`. Operations on one robot run one at a time.
    - No `transport` picks `best`. Opens the transport (`SerialTransport`, `BleTransport`, or core's `WebSocketTransport` with the robot's IP and `clientId`), then a `ReplRobotSession` (with `expectedId` when the id is known). Connecting over the transport already in use returns the existing session.
    - For USB/Bluetooth it calls `info()` (this enters the raw REPL, like the official IDE). For Wi-Fi it uses the status reply as the identity and does not call `info()` until needed. A Wi-Fi open that ends early with `TransportClosedError` (the robot often resets a quick reopen) is tried once more after 300 ms.
    - Stores and updates the known robot (`lastIp` from `info().wifi.ip` when connected, `lastTransport`, `bleAddress`, `lastSeen`).
    - If a session to the same robot already exists on another transport, the new transport is verified first, then the old one is closed (one active link). The session object given to callers stays the same: a `ManagedSession` whose inner session is replaced.
  - `disconnect(robotId)`: closes the session and clears any pin.
  - `switch(robotId, transport: TransportKind | null)`: `null` clears the pin. Otherwise it pins that transport and switches if it differs from the current one.
  - `session(robotId): ManagedSession | null` (`null` while not connected).
  - `managedSession(robotId): ManagedSession | null`: the robot's `ManagedSession` even while disconnected (`null` if never connected); the console WebSocket stays attached to it across reconnects.
  - `readonly discovery` (the API calls `discovery.setActive`).
  - The constructor subscribes to `discovery` (`discovery.subscribe`); every change runs markLost checks, auto-upgrade and a `robots` event.
  - Events: `robots` whenever `summaries()` changes (compared as JSON; discovery changes, connection state changes, program start/end), `state` on every connection state change of a robot, `closed` when a robot's connection ends (disconnect, or loss with no fallback).
  - **Automatic upgrade** (runs on every discovery change): for each connected, not pinned robot, if a transport with higher priority than the current one becomes available for the same id, switch to it.
    - Never in the middle of a queued command: wait until the command queue is empty.
    - Allowed while a program is running only when the new and old transports both have `interruptStopsProgram` (USB ↔ Wi-Fi), because a Bluetooth stop would reset the robot.
    - A failed upgrade attempt is retried at most once per minute per robot.
    - When switching while a program runs (USB ↔ Wi-Fi), the new USB transport is identified by the port's serial number (Wi-Fi by its status) and `info()` is not called (it would interrupt the program). The `ManagedSession` adopts the running program: `running` stays `true`, the new session's console bytes go to `run()`'s `onOutput`, and `run()` resolves when the raw-REPL end framing (`\x04<stderr>\x04>`) arrives. `stop()` then interrupts through the new transport (3 tries, like the session) and runs `SNIPPET_RESET_BOT`. XPP (issue #44): if the previous inner session was `xppActive` when the switch happened, the wrapper calls `adoptXpp(true)` on the new inner session after attaching its listeners, so the Control Panel keeps sending gamepad input over the new link (the robot program keeps polling stdin, which now includes the new link); when the adopted run ends (end framing or connection end) it calls `adoptXpp(false)`. A PROGRAM_END arriving over the new link ends the window as usual.
  - **Downgrade on loss**: if the current transport closes with `device_lost` and another transport is available, connect to the next one in priority order (not pinned; the pin is cleared). If none is available, the state becomes `disconnected` and a `closed` event is sent. A program that was running is not adopted: its `run()` rejects with the `TransportClosedError`. Any other close code (`taken_over`, `error`, an unexpected `reset`) ends the connection the same way, without a fallback.
  - `addListener(cb: (e: AppEvent) => void): () => void` (the same `AppEvent` shapes the website receives) and `onSession(cb: (robotId, session: ManagedSession) => void)` (fires once per robot when its first session is created; Coding Panel's and Agent's app parts use it).
- `class ManagedSession implements RobotSession`: forwards every method to the current inner session.
  - `readonly robotId: string`.
  - One `ManagedSession` per robot id for the app's lifetime; reconnecting reuses it. While not connected, calls throw `TransportClosedError`.
  - While a switch is in progress, calls wait for it (up to 15 s, then `RobotTimeoutError`).
  - `onConsole`, `onXpp`, `onXppActive` and `onClose` listeners are kept on the wrapper and re-attached to each new inner session. `onClose` fires only when the managed connection ends, never for a switch.
  - `onRunOutput(cb: (data: Uint8Array) => void): () => void` (app only, not in `RobotSession`): the output of every `run()`, whoever started it. The console WebSocket forwards it, because program output reaches only `run()`'s `onOutput`, not `onConsole`.
  - `info()` / `refreshInfo()` results update the known robot (name, model, `lastIp`).
  - `close()` is `manager.disconnect(robotId)`.

- **Controller lease (#131)** in the app's `ConnectionManager`: every `ReplRobotSession` gets `clientId` (the app's id). USB/Bluetooth connects (including downgrade-on-loss and `switch`) call `session.claimControl(opts.takeover === true)` before `info()`, with the same `running` rule as the browser manager (known id → keep the read-only session and skip `info()`; unknown → close and throw `RobotBusyError("A program is running on the robot")`). `ManagedSession` exposes `control` / `onControl` / `claimControl` of its current link (a new link starts `pending`). `takeOver(key): Promise<ControlInfo>` = `claimControl(true)` on the current session (a Wi-Fi link reconnects with `takeover: true`). `RobotSummary.control` mirrors the session and changes are sent as `robots` events. A switch that adopts a running program (`skipInfo`) does not claim: the app already holds the lease; the new session stays `pending` until its first command.

### app/src/connection/api.ts

- `connectionRoutes(manager: ConnectionManager): FastifyPluginAsync`, registered by the app shell with prefix `/api/connection`. JSON uses the field names of the TypeScript types. Errors go through App shell's error handler (`RobotBusyError` → `409`, unknown robot → `404`, `RobotTimeoutError` → `504`, other `RobotError` → `502`, body `robotErrorToJson(e)`).
  - `GET /robots` → `RobotSummary[]`.
  - `WS /events` → `AppEvent` JSON messages. The first message is `{"type": "robots", ...}`. While at least one client is subscribed, calls `discovery.setActive(true)` (`false` when the last one leaves).
  - Routes on `{id}` of a robot that is not connected throw `HttpError(404, "not_connected")`.
  - `POST /robots/{key}/connect` body `{"transport"?: kind, "takeover"?: bool}` → `RobotSummary`.
  - `POST /robots/{id}/disconnect` → `204`.
  - `POST /robots/{id}/take-over` → `ControlInfo` (#131): `manager.takeOver(id)`.
  - `POST /robots/{id}/switch` body `{"transport": kind | null}` → `RobotSummary`.
  - `GET /robots/{id}/info?refresh=0|1` → `RobotInfo`.
  - `POST /robots/{id}/exec` body `{"code", "timeoutMs"?}` → `ExecResult`. The code is never logged (it may carry a Wi-Fi password, see XRP local's `setupWifi`).
  - `POST /robots/{id}/run` body `{"path"}` → `ExecResult` when the program ends. Output streams on the console socket.
  - `POST /robots/{id}/stop` → `204`. `POST /robots/{id}/identify` → `204`.
  - `GET /robots/{id}/files?path=` → `DirEntry[]`. `GET /robots/{id}/file?path=` → raw bytes. `PUT /robots/{id}/file?path=` (raw body) → `204`. `POST /robots/{id}/rename` body `{"src", "dst"}`. `DELETE /robots/{id}/file?path=`. `POST /robots/{id}/mkdir` body `{"path"}`.
  - `WS /robots/{id}/console`: binary frames. Server → client: console bytes (`onConsole`) and program output (`onRunOutput`), already filtered (all subscribers get the same bytes). Client → server: keystrokes (`consoleWrite`). The socket may be opened before the robot is connected; it is attached when the robot's `ManagedSession` is created (`onSession`).
    - Text frames (JSON): server → client `{"type": "xpp", "hex": "<encoded frame>"}` and `{"type": "xpp_active", "active": bool}`; client → server `{"type": "xpp", "hex": "<encoded frame>"}` (`sendXpp`). Frames are passed as hex of `encodeXpp` output, so both sides use the same codec.

## Tests

All tests run without hardware unless they are in the `hardware` project (`pnpm test:hardware`, needs a real XRP, run manually).

### tests/core/connection/fake-robot.ts - `FakeRobot` - simulated device

- `new FakeRobot({id = "bd545c596a4d500a", files = {}, kind = "usb"})` provides a `Transport` whose far end behaves like MicroPython:
  - It understands `\r\x03\x03`, `\x01`, `\x02`, `\x04`, the raw-REPL `OK` / stdout `\x04` / stderr `\x04` / `>` framing, and the snippets of `snippets.ts` and of other modules that register a handler (`fake.handle(templatePrefix, fn)`; matched by template, not by running Python).
  - Supports a "program running" state that prints a line every 10 ms until it is interrupted (USB: `0x03`; Wi-Fi: the text frame `"I"`; a `0x03` inside Wi-Fi binary frames does **not** interrupt it), optionally after first emitting XPP frames (PROGRAM_START, VAR_DEF) and ignoring the first `0x03` like the official `puppet.py`, or until the Bluetooth stop message arrives (then it closes with `reset` and accepts the reconnect).
  - For Bluetooth, truncates each 200-byte output chunk to `mtu - 3` bytes, to reproduce bug B1.
  - Records every executed snippet (`fake.commands`) so tests can assert robot traffic.
  - API used by other modules' tests: `fake.transport` (a `BaseTransport`; open it, then wrap it in `ReplRobotSession`), `fake.handle(prefix, (code, ctx) => stdout | {stdout, stderr})` (`ctx.args` holds `snippetCall` arguments; `ctx.print`, `ctx.sleep`, `ctx.xppStart`/`xppSend`/`xppEnd`), `fake.setProgram(path, program)` with `FakeRobot.programLoop({xpp?})` / `FakeRobot.programPrinting(lines, ms)`, `fake.onExec(cb)`, `fake.disconnect(code)`, the filesystem `fake.files` / `fake.dirs` / `fake.writeFile` / `fake.readText`, and the records `commands`, `received`, `execInput`, `stdin`, `textFrames`, `stopMessages`, `xppReceived`, `xppRxWrites`, `resetBotCount`, `identifyCount`, `resetCount`. Options: `{id, files, kind, mtu, model, firmware, host, wifi: {connected, ip}, missBanners, writeDelayMs}`. `SNIPPET_INFO` answers from the files (`/lib/xrpcode/config.json`, `/lib/XRPLib/version.py`, `/lib/xrpcode/VERSION`) and `wifi`.
- Shared by the session, manager and API tests and by every other module's tests.

  - Lease (#131): answers `SNIPPET_LEASE_CLAIM` from an in-fake holder `fake.lease: {clientId, transport} | null` (same results as XRP local's `Lease`), clears it on `SNIPPET_LEASE_RELEASE`, and `fake.notice(transport, clientId)` emits a lease notice into the console output. Option `{service: false}` makes the claim print `none`.
### tests/core/connection/identity.test.ts

- `shortIdFromId("bd545c596a4d500a") === "d500a"` (the slice `[11:16]`); rejects non-hex and wrong lengths.
- Name validation: accepts `"a"`, `"alice-bot"`, 24 characters; rejects `""`, `"-a"`, `"a-"`, `"Alice"`, 25 characters, `"a_b"`.
- `normalizeName("  Alice's Bot!! ") === "alice-s-bot"`.
- `parseSlug(formatSlug(n, s))` returns `{n, s}` for names containing `-`. `parseSlug("alice")` and `parseSlug("alice-zzzzz")` are `null`.
- `resolveSlug` ordering: same short id, the name match first, then the newest. Name-only `"alice"` returns all robots named `alice`. `"my-bot-abcde"` with no robot of short id `abcde` falls back to the name `my-bot-abcde`.
- `shortIdFromBleName("XRP-0c85e") === "0c85e"`; `"XRP-0c85"` and `"Foo-0c85e"` give `null`.

### tests/core/connection/raw-repl.test.ts

- `enter()` against `FakeRobot` succeeds. It retries when the first banner is missing and throws `ReplProtocolError` after the retries.
- `exec("print(1)")` returns `stdout === "1\r\n"`, `stderr === ""`. Code that raises returns the traceback in `stderr`.
- Writes are split by `maxWriteChunk`; the fake asserts no write exceeds it.
- `execFollow` delivers output incrementally: at least 2 `onOutput` calls for a program printing 3 lines 50 ms apart.
- Bytes received outside commands go to `onConsole`; bytes inside commands do not.
- Timeouts raise `RobotTimeoutError`.

### tests/core/connection/session.test.ts

- `info()` parses the snippet JSON. A mismatching `expectedId` closes the transport and throws `RobotMismatchError`.
- Commands are serialized: two concurrent `listDir` calls produce two separate enter/exec/exit sequences, in order.
- While `run()` is active, `listDir` throws `RobotBusyError`. `consoleWrite` still works.
- `stop()` on USB/Wi-Fi: `run()` resolves within 3 s, and `SNIPPET_RESET_BOT` is executed afterwards.
- `stop()` on Bluetooth: calls `stopByReset()` (the fake receives exactly the 11-byte stop message) and `run()` resolves with `stderr === "stopped (robot reset)"`.
- `writeFile` round trip (`writeFile` then `readFile`) for 0 bytes, 1 byte and 10 kB, on USB and Bluetooth chunk sizes. The data first goes to `path + ".tmp"` and is renamed. An interrupted upload (transport closed mid-way) leaves `path` unchanged. `readFile` of a missing file throws `not_found`.
- `identify()` over Wi-Fi posts to `/xrp/identify` (mocked `fetch`) even while running; over USB while running → `RobotBusyError`.
- Bluetooth snippet outputs stay under 160 characters per line for `SNIPPET_INFO` and `snippetReadFileChunk`.

- Controller lease (#131, `FakeRobot` with its lease, see fake-robot): a USB session with `clientId` claims before its first command (`granted` → `controller`); another holder → `read_only`/`busy`, then `listDir`, `run`, `consoleWrite` and `stop` reject with `RobotBusyError` and the fake receives no new input, while `info()` still works; a lease notice with another id during `run()` → `read_only`/`taken_over`, `run()` resolves with "taken over by another device"; a notice with its own id is ignored and never reaches `onConsole`; a running program without a prompt → `read_only`/`running` after only `"\r"` was written; `claimControl(true)` with a running program interrupts it, then claims (`taken_over` → `controller`); a robot without the service (`none`) → `controller`; `close()` as controller sends `SNIPPET_LEASE_RELEASE`; a Wi-Fi session starts as `controller`.
### tests/core/connection/console-filter.test.ts

- `XppFilter`: a frame between console text is removed and decoded; frames split at every byte position are still found; console text containing `0xAA` alone, `AA 55` followed by an invalid frame, or binary that never completes (300 bytes / 200 ms) comes out unchanged and in order; `flush` releases held bytes.
- Session: `sendXpp` is a no-op before PROGRAM_START; over USB and Wi-Fi the frame is written into the console stream (binary); over Bluetooth to `XPP.rx`; ten `var_update` calls within 50 ms produce at most two frames, the last with the latest value per id; `run()` ending fires `onXppActive(false)`. Over Wi-Fi `stop()` sends the text frame `"I"`, never a `0x03` byte; over USB it retries `\r\x03` up to 3 times.

- `LeaseNoticeFilter` (#131): a notice between console text is removed and decoded; a notice split at every byte position is still found; `ESC ]` followed by other text, or 96 bytes without `BEL`, passes through unchanged.

### tests/core/connection/xpp.test.ts

- Every message type round-trips through `encodeXpp` / `decodeXppPayload`; ints, floats and bools use the little-endian layouts; a `var_update` with 60 values becomes two frames.
- Frames match bytes produced by the official `puppet.py` `_pack_message` for the same messages (fixture `tests/core/connection/fixtures/xpp-official.json`, derived from the official source at XRP_MicroPython `c8fce80`, package version 26.10.1).
- `XPP_STANDARD_IDS` equals `_STANDARD_VAR_IDS` parsed from the official `puppet.py` source when an `XRP_MicroPython` checkout is present (`$XRP_MICROPYTHON_DIR`, `../XRP_MicroPython` or `tmp/XRP_MicroPython`; skipped otherwise).

### tests/core/connection/websocket.test.ts

- A mock WebSocket closing with `4001` right after open makes `open()` reject with `RobotBusyError`. A close with `4002` later fires `onClose` with `taken_over`; `4003` → `error` with the Bluetooth message. `interrupt()` sends the text frame `"I"`. `markLost()` closes with `device_lost`.
- `BaseTransport` splits writes into `maxWriteChunk` pieces and never has two `writeChunk` calls in flight.

### tests/web/connection/webbluetooth.test.ts

- With a mocked `BluetoothDevice`, two notifications arriving before the reader runs are delivered as two correct `Uint8Array`s (regression test for legacy bug B6).
- Writes are never concurrent: a mock `writeValueWithResponse` that resolves after 20 ms sees calls strictly one after another.
- The stop message is built from two string parts. The source files (`webbluetooth.ts`, `ble.ts`) do not contain the full 11-character marker literally (checked by reading the files in the test). `stopByReset` reconnects after the `reset` close.

### tests/web/connection/environment.test.ts

- `detectEnvironment` with mocked navigators:
  - Windows Chrome → `appSupported`, `webSerial`, `webBluetooth`.
  - macOS Safari → `appSupported`, no `webSerial` and no `webBluetooth`.
  - Android Chrome → `mobile`, `webBluetooth`, not `appSupported`.
  - iPhone Safari → `ios`, nothing direct.
  - iPad reporting "Macintosh" with touch → `ios`.
  - `window.__XRP_ROBOT__` set → `onRobotPage`, not `appSupported`.
- `availableDirectTransports` for each of these.

### tests/web/connection/app-client.test.ts

- `probeApp` returns `null` on network error, timeout and wrong `app` field, and `AppInfo` on success (mocked `fetch`).
- `waitForApp` polls until success and gives up after the timeout (fake timers).
- `appRequest` turns a `409 {code: "busy"}` into `RobotBusyError` and `504` into `RobotTimeoutError`; a network failure into `app_unreachable`; parses JSON, `Uint8Array`, `204`, and `202` with an empty body as `undefined` (#176).
- `appSocket` reconnects after the socket drops (mock WebSocket) and stops after `close()`.

### tests/web/connection/manager.test.ts

- A granted Bluetooth device without a live link is not listed as available.
- `identifyPorts()` (fake `openUsbPort` built on `FakeRobot`): an idle port is identified, listed under its remembered robot by id (with two remembered USB robots, the right one: bug #85), and its transport is closed afterwards; a port that does not answer with `>>> ` across two 300 ms `\r` probes is listed unidentified with `running: true` and receives no Ctrl-C, whereas a slow reply on the second `\r` still identifies the robot; a silent port (`0` bytes, e.g. `/boot.py` joining Wi-Fi) stays `checking: true` and re-probes every 2 s (identifying as soon as `>>> ` appears, or falling back to `running: true` after 5 attempts, #108); a port whose open throws is listed unidentified with `running: null, portBusy: true` and emits `changed`; `list()` reports `checking: true` while a background probe is queued/running; busy/failed ports are re-probed after 10 s while subscribed; a second call while one runs does not open the port twice. `WebSerialTransport.open()` maps `NetworkError` / `"Failed to open serial port"` to `RobotError("port_busy", ...)`.
- `forget(id)` removes the robot from storage and from `list()`; `rememberedRobot(id)` returns the stored entry.
- After `searchUsb()` (mocked transport), `session.refreshInfo()` returning a new name makes `list()` report the new name and fires a `changed` event.
- `connect` to a robot that already has a session on another transport closes the old session only after the new `info()` matches. On mismatch, it keeps the old one.
- `openRobotPage("10.49.242.25")` navigates to `http://10.49.242.25/`; `openRobotPage("Alice Bot")` → `http://alice-bot.local/`. Recent list is capped at 10 entries, most recent first.
- `getBrowserClientId` returns the same id twice and stores it in the given `Storage`.

- Controller lease (#131): a USB `connect` calls `claimControl` before `info()`; a `busy` claim gives `summary.control.state === "read_only"`; `takeOver(id)` calls `claimControl(true)` and the summary becomes `controller`; a `running` claim on an unknown port throws `RobotBusyError`, on a known robot keeps the read-only session without `info()`.
### tests/web/connection/open-wifi.test.ts

- With a fake `win` (fake `open`, fake opened window with `focus` and `close`, dispatched `message` events) and fake timers: opens `""` first with the `"XRP: connecting…"` placeholder, calls `win.focus()`, navigates `opened.location.href` to `http://<lastIp>/`; a message from the opened window with the target id calls `opened.focus()` and resolves `{ok: true}`; another id closes `opened` and returns `other_robot` with `otherName`; a message from another source is ignored; no message → after 8 s the window navigates to `http://<name>.local/` (`onTry` called), after another 8 s → closes `opened` and returns `timeout` with both URLs in `tried`; `lastIp: null` starts with `.local`; `open` returning `null` → `popup_blocked`; the window closing → `closed`; with `checkHost` (app path), checks `lastIp` then `.local` before calling `win.open` only on match.

### tests/web/connection/components.test.tsx (React Testing Library)

- `AppUpdateBanner`: nothing in browser mode or without `update`; with `update` shows the versions and a Download link to `update.url`, and closing hides it and keeps it hidden for that version (a newer version shows again); an app older than `MIN_APP_VERSION` gets the required banner with no close button.
- `isOlderVersion`: `0.9.1 < 0.10.0`, `v1.2 == 1.2.0`, `1.0.0` not older than `1.0.0`; `probeApp` passes a well-formed `update` and turns a malformed one into `null`.

- `ConnectionPanel`: a robot available over USB and Bluetooth appears only in the USB section (live cards show model and short id); a connected card's Identify button has a `role="tooltip"` description linked by `aria-describedby`; in browser mode the Wi-Fi section shows **Search by name** (typing uppercase/illegal characters lowercases and removes them before submitting; submitting opens `<OpenWifiDialog>` and remembers the returned robot via `rememberWifiRobot`), and an offline remembered robot appears in My robots with **Open over Wi-Fi** and **Forget** (Forget calls `browser.forget(id)`), omitting model, short id, and `"offline"` while keeping `"last connected <time> via <method>"`; when My robots is empty the section is still shown with `"Robots you connect to will appear here."`; in app mode the Wi-Fi section is shown and My robots cards have no actions; an unidentified USB item with `checking: true` reads "checking robot…", with `running: true` reads "XRP on USB" and "running a program", and with `portBusy: true` reads "in use by another tab or program"; clicking a card that fails with `RobotError("port_busy")` shows the friendly port-busy alert; on mobile (`env.mobile` without Web Serial / Web Bluetooth) the USB section is absent and Bluetooth + Wi-Fi (**Search by name**) + My robots are shown instead of "Open a robot by address" even when My robots is empty.
- `OpenWifiDialog`: shows the pending text, then the timeout reasons when the result is `timeout`, and Close calls `cancel`.
- `ConnectionTab`: unavailable transports are disabled with a reason. When connected, a **Disconnect** button is visible and calls `disconnect(robotId)` (#139). In browser mode, the Wi-Fi button reads "Wi-Fi" and its `title` is "Open the robot's page (connects over Wi-Fi in a new tab)"; an enabled non-current USB button's `title` is "Switch the connection to USB" and the current one's is "Connected over USB" (#152). Typing an invalid name disables Rename and shows the `"1-24 characters: a-z, 0-9 and -, starting and ending with a letter or digit."` warning; typing a valid new name and pressing Enter calls `setName` then `refreshInfo` once. The Robot name card comes before the Connection card; there is no **Set up Wi-Fi** button; `?setup=wifi` opens the Wi-Fi setup dialog once and clears the parameter.
  - #120/#139: the Disconnect button is in the Connected over card's header row (not among the transport buttons); the current transport's button has `aria-pressed="true"`; with `WirelessModeCard`'s `onConfig` reporting `{mode: "wifi", bluetoothWhenWifi: false, wifiSaved: true}` over USB, Bluetooth is disabled with "Bluetooth is off while the robot is on Wi-Fi"; with `{mode: "bluetooth", wifiSaved: false}`, Wi-Fi is disabled with "Wi-Fi is not set up"; in app mode USB is enabled even when not available, and a rejected `switchTransport` opens the "Couldn't connect over USB" modal (Try again repeats the call); in browser mode a rejected `searchUsb` (not a cancel) opens the same modal.
- `WirelessModeCard` (XRP local and Robot setup mocked): config with an enabled network → Wi-Fi selected and "Bluetooth: off while on Wi-Fi"; no network → Bluetooth selected; choosing Bluetooth over a Wi-Fi link shows the drop warning, and confirming calls `setWifiEnabled(session, false)` then `restart`; choosing Wi-Fi with a saved disabled network calls `setWifiEnabled(session, true)` then `restart`; without a saved network calls `onSetupWifi`; while `running` the control is disabled and `readConfig` is not called.
  - #119/#120: switching to Wi-Fi over USB calls `reconnect(robotId, 45000, {transport: "usb"})` and then `load()`; switching to Wi-Fi over Bluetooth does not call `reconnect` (drops the link); a rejected `reconnect` shows the "did not come back over USB" error with a **Reconnect** button that calls `reconnect` again; `onConfig` is called with the read `WirelessState`; with no saved network the Wi-Fi option reads "Wi-Fi (not set up)" and clicking it calls `onSetupWifi`.
- `BrowserConnectionManager.reconnect(robotId, timeoutMs, "usb")` (in `tests/web/connection/manager.test.ts`) connects over USB even when the last link was another kind; `useConnection().reconnect` (in `tests/web/connection/react-reconnect.test.tsx`, `ConnectionProvider` in app mode with a mocked app client) in app mode with `{transport: "usb"}` does not connect while only Wi-Fi is available and connects over USB once it is.
- `FirstConnectDialogs` / `ConnectionPanel` first connection: a robot with the default name not yet prompted → `RenameDialog` first, then (USB link, Wi-Fi not configured) `WifiRecommendDialog`; **Connect with Wi-Fi** navigates to `/<slug>/connection?setup=wifi`; **Not now** dismisses and navigates to the robot page; a second connection of the same robot shows no rename prompt; a robot with a custom name shows none.
- `WifiSetupDialog` (XRP local helpers mocked): there is no name field and the Bluetooth warning is shown; Save calls `setupWifi` without `name`; while `setupWifi` is pending the progress view shows "Setting up Wi-Fi on the robot..." and the step reported through `onStep` ("Joining home"); a `wifi_failed` error with `status: -3` shows "Wrong password. (status -3)" (the real `wifiFailureReason` is kept in the mock). #158: with a remembered network `home` and the scan reporting `home`, the "Saved on this browser" list shows `home` with "in range"; clicking it fills the SSID and password; Save with the checkbox ticked calls `rememberNetwork` (the network's `lastUsed` updates), unticked does not, and a failed `setupWifi` remembers nothing; Forget removes the row and the entry.

- #131: `<ReadOnlyBanner>` shows nothing for a controller; for `{read_only, holder: "wifi", reason: "busy"}` shows "controlled by another device over Wi-Fi" and **Take over** calls `takeOver`; the `running` text; `ConnectionTab` read-only greys out and disables Rename, the transport buttons and the wireless/setup cards while **Disconnect** stays enabled.

### tests/web/connection/saved-networks.test.ts (jsdom `localStorage`, issue #158)

- `saved-networks.ts`: remember/load round trip sorted newest first; remembering the same SSID twice keeps one entry with the new password; more than 20 drops the oldest; corrupt JSON reads as `[]`; `forgetNetwork` / `forgetAllNetworks`; `rememberChoice` defaults to `true` and persists `false`; a throwing `localStorage` makes every function a no-op.

### tests/app/connection/store.test.ts

- Round trip `upsert` → `load` in a temp folder; a corrupt file is renamed to `.bad` and `load()` returns an empty map.

### tests/app/connection/discovery.test.ts

- With mocked `listXrpPorts`, `scanXrpDevices` and `fetchRobotStatus`:
  - A USB port with a 16-hex serial gets that id; a port with `null` stays unidentified.
  - A Bluetooth name `XRP-0c85e` gives short id `0c85e`.
  - A Wi-Fi status whose id differs from the known robot is ignored.
  - After 3 failed probes, the `.local` fallback is tried.
  - `onChange` fires only when the snapshot changes.
- `pauseBle(true)` stops Bluetooth scanning.
- Discovery never opens a transport (asserted: no `SerialTransport`, `BleTransport` or `WebSocketTransport` is constructed).

### tests/app/connection/ble.test.ts

- `BleTransport` against a mocked noble peripheral (no adapter needed): subscribes to `NUS.tx` and `XPP.tx`, `maxWriteChunk = mtu - 3`, notification bytes are copied, writes with response in order, an unexpected disconnect closes with `device_lost`, and `stopByReset()` sends `##XRPSTOP##`, closes once with `reset`, retries the reconnect and does not double the data listeners.

### tests/app/connection/_fakes.ts

- Shared fakes: transport module mocks that return `FakeRobot` transports by link address (USB path, Bluetooth address, Wi-Fi host), a `WebSocketTransport` stand-in (busy lease, `markLost`), a scriptable `FakeDiscovery`, and a temp-file `KnownRobotStore`.

### tests/app/connection/manager.test.ts

- Merge rules: USB, Wi-Fi and Bluetooth seen for the same robot → one summary with `best === "usb"`. Two known robots sharing a short id → the Bluetooth entry stays separate.
- Auto-upgrade: connected over Bluetooth with no program running, then Wi-Fi appears → switches to Wi-Fi; the `ManagedSession` object is unchanged and console listeners keep receiving output.
- No auto-upgrade while pinned, during a queued command (it waits until the queue is empty), or Bluetooth → Wi-Fi while a program runs.
- Downgrade on loss: USB unplugged while Wi-Fi is available → reconnects over Wi-Fi. Nothing available → `closed` event.
- Two failed status probes of a robot connected over Wi-Fi close its transport with `device_lost`.
- A Wi-Fi connect refused with `busy` throws `RobotBusyError`; `takeover: true` succeeds.
- USB ↔ Wi-Fi while running adopts the program; if PROGRAM_START had arrived on the old link, `xppActive` is `true` again after the switch (one `onXppActive(true)` after the switch) and a `sendXpp` reaches the new transport; the end framing of the adopted run makes it `false`.

- #131: USB connects claim before `info()`; a busy claim shows in `summary.control`; `takeOver` makes it `controller`; a downgrade to a new link starts `pending` and claims again.
### tests/app/connection/api.test.ts

- Fastify `inject` (and a WebSocket client against a listening test server) with a manager backed by `FakeRobot`s:
  - Every route returns the documented JSON shape.
  - Errors map to `409`, `404`, `504` and `502` with `{code, message}` bodies that `robotErrorFromJson` turns back into the same classes.
  - Two console WebSocket clients for the same robot both receive the same output bytes.
  - `/events` first sends a `robots` message.
  - The app log after an `exec` call does not contain the code.

- `POST /robots/{id}/take-over` returns the session's new `ControlInfo`; `GET /robots` includes `control`.
### tests/hardware/connection.test.ts (`hardware` project)

- USB (app `SerialTransport`): `listXrpPorts()[0].serialNumber === info().id`; `info`, file round trip of 10 kB, `run` of a 3-line program with streamed output, and `stop` of `while True: pass` within 1 s, followed by the motor reset.
- Bluetooth (app `BleTransport`, on Windows and on macOS): `info` and `exec("print('x'*150)")` returns all 150 characters; the measured `mtu` is logged. This is the first check to run when the app is built (it proves the Node Bluetooth library); a failure is recorded as a `Bug` issue.
- Wi-Fi (needs the XRP local service installed): `fetchRobotStatus`, console connect, `stop` of a busy loop within 1 s, `busy` refusal for a second client id, `takeover`.
