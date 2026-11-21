# Connection

Connect the browser UI (and the local app) to XRP robots over USB, Bluetooth and Wi-Fi, and give every other module one transport-independent way to talk to a robot (`RobotSession`).

The module covers:

- **Transports**: byte streams to the robot's MicroPython REPL over USB serial, Bluetooth LE (Nordic UART, the official XRP protocol) and Wi-Fi (WebSocket to our robot service).
- **Robot session**: raw-REPL command layer on top of any transport: execute code, run/stop programs, file operations, console, robot info, Wi-Fi setup.
- **Discovery and connection management**: finding robots, merging the same robot seen over several transports, the transport priority `usb > wifi > bluetooth`, automatic upgrade (app only), manual switching, and the one-active-link rule.
- **Connection Panel UI**: the home-page robot selection panel, the app gate (download / launch / skip), the Wi-Fi setup dialog, and the Connection tab shown on a robot's page.

It runs in three places:

| Host | Language | What it does |
|---|---|---|
| Website (`xrpcode.cornellcuprobotics.com`, Vercel) | TypeScript, React (Vite + React Router) | UI; talks to the local app if present, otherwise opens USB/Bluetooth directly with Web Serial / Web Bluetooth |
| Robot-hosted page (`http://<robot>/`) | Same TypeScript code, loaded by the robot's bootstrap page | Wi-Fi console to the robot it was served from (phones, browsers without the app) |
| Local app (Windows/macOS) | Python | Owns all connections when installed; serves the browser over `http://127.0.0.1:47823` |

Out of scope (other modules or open issues): the robot-side Wi-Fi service and robot-hosted bootstrap page (XRP local), the local app process/installer/tray/URL scheme/HTTP server (local app shell), the robot page layout at `/(name)-(short id)` (Site), the file manager UI and editor (Coding Panel), agents.

Background measurements and official-code bugs this design works around are in `docs/xrpcode-official-issues/`.

## Relevant code

Website (TypeScript, under `web/`):

- `web/src/connection/types.ts` (shared types, constants, errors)
- `web/src/connection/identity.ts` (robot names, short ids, URL slugs)
- `web/src/connection/environment.ts` (device/browser capability detection)
- `web/src/connection/transports/webserial.ts` (USB via Web Serial)
- `web/src/connection/transports/webbluetooth.ts` (Bluetooth via Web Bluetooth)
- `web/src/connection/transports/robotpage.ts` (Wi-Fi WebSocket when the page is served by the robot)
- `web/src/connection/raw-repl.ts` (raw REPL protocol over a `Transport`)
- `web/src/connection/session.ts` (`ReplRobotSession`: `RobotSession` over a transport)
- `web/src/connection/robot-snippets.ts` (MicroPython code strings sent to the robot)
- `web/src/connection/xpp.ts` (XPP frame codec, ported from the official `XRPLib/puppet.py` and XRPWeb `connections/connection.ts`)
- `web/src/connection/console-filter.ts` (`XppFilter`: separates XPP frames from console output)
- `web/src/connection/app-client.ts` (talks to the local app; `AppRobotSession`)
- `web/src/connection/manager.ts` (`BrowserConnectionManager`: browser-only discovery and connections)
- `web/src/connection/react.tsx` (`ConnectionProvider`, hooks)
- `web/src/components/connection/AppGate.tsx` (download / launch / skip)
- `web/src/components/connection/ConnectionPanel.tsx` (home-page robot selection)
- `web/src/components/connection/RobotCard.tsx` (one robot widget)
- `web/src/components/connection/ConnectionTab.tsx` (switch transport on a robot page)
- `web/src/components/connection/WifiSetupDialog.tsx` (Wi-Fi setup popup)
- `web/src/components/connection/ConnectPrompt.tsx` (shown on a robot page that is not connected)
- Robot setup sub-module (library and firmware updates, power checks; reuses XRPWeb code, GPL-3.0):
  - `web/scripts/fetch-xrp-firmware.mjs` (build step: stages the latest official `Open-STEM/XRP_Firmware` release)
  - `web/scripts/gen-firmware-manifests.mjs` (copied from XRPWeb `scripts/gen-firmware-manifests.mjs`)
  - `web/src/connection/setup/firmware-loader.ts` (copied from XRPWeb `src/utils/firmware-loader.ts`, adapted to our asset base URL; exports XRPWeb's `firmwareLoaderUrl(pathRelativeToFirmwareRoot)` and `resolveInstall`, also used by Coding Panel for the XRPLib stub zip)
  - `web/src/connection/setup/board.ts` (board id from robot info)
  - `web/src/connection/setup/updates.ts` (version check, library install, restart, BOOTSEL)
  - `web/src/connection/setup/power.ts` (battery / power-switch check)
  - `web/src/components/connection/setup/UpdatePrompt.tsx`, `FirmwareWizard.tsx`, `FirmwareLoaderDialog.tsx`, `PowerDialogs.tsx` (ported from XRPWeb `components/dialogs/updatedlg.tsx`, `firmware-install-wizard.tsx`, `firmware-loaderdlg.tsx`, `power-switchdlg.tsx`, `battery-baddlg.tsx`)
  - `app/xrpcode_app/connection/bootsel.py` (app mode: copy a UF2 to the BOOTSEL drive)

Local app (Python, package `xrpcode_app`, under `app/`):

- `app/xrpcode_app/connection/types.py` (shared dataclasses, constants, errors)
- `app/xrpcode_app/connection/identity.py` (same rules as `identity.ts`)
- `app/xrpcode_app/connection/transports/base.py` (`Transport` protocol)
- `app/xrpcode_app/connection/transports/serial_transport.py` (USB via pyserial)
- `app/xrpcode_app/connection/transports/ble_transport.py` (Bluetooth via bleak)
- `app/xrpcode_app/connection/transports/wifi_transport.py` (Wi-Fi WebSocket client)
- `app/xrpcode_app/connection/raw_repl.py` (raw REPL protocol)
- `app/xrpcode_app/connection/session.py` (`RobotSession`)
- `app/xrpcode_app/connection/snippets.py` (MicroPython code strings; same content as `robot-snippets.ts`)
- `app/xrpcode_app/connection/xpp.py`, `app/xrpcode_app/connection/console_filter.py` (same as `xpp.ts`, `console-filter.ts`)
- `app/xrpcode_app/connection/store.py` (known-robots file)
- `app/xrpcode_app/connection/discovery.py` (USB, Bluetooth and Wi-Fi discovery)
- `app/xrpcode_app/connection/manager.py` (`ConnectionManager`: merging, priority, auto-upgrade, one link)
- `app/xrpcode_app/connection/api.py` (FastAPI router mounted by the app shell)

Tests:

- `tests/web/connection/*.test.ts` (Vitest)
- `tests/app/connection/test_*.py` (pytest, pytest-asyncio)
- `tests/app/connection/fake_robot.py` (simulated MicroPython REPL used by Python tests)
- `tests/web/connection/fake-robot.ts` (same simulator for TypeScript tests)

## Imports

- `install_service(session: RobotSession) -> None` from XRP local: copies the robot Wi-Fi service files to the robot (Python, app side).
- `installServiceFiles(session: RobotSession): Promise<void>` from XRP local: same, browser side.
- `SERVICE_VERSION: str` / `SERVICE_VERSION: string` from XRP local: version string of the robot service this build ships.
- The **robot Wi-Fi service protocol** (section "Robot Wi-Fi service protocol" below) is defined here and implemented by XRP local.
- `backupToZip(source, slug, opts, onProgress)` and `RobotFileSource` from Coding Panel (firmware wizard's optional backup step).
- The local app shell mounts `build_router()` from this module and serves it on `127.0.0.1:47823`; it also provides `GET /api/health` (see "Local app contract").

## Implementations

### Concepts and rules (apply to every file)

- **Robot id**: `machine.unique_id()` as lowercase hex (16 characters on RP2350/RP2040). It never changes and is the only key used for identity.
- **Short id**: `id[11:16]`, the last 5 hex characters. This is exactly the suffix of the official Bluetooth name (`XRP-<short id>`, built in the official `ble/blerepl.py` as `x[11:]`). Shown to users and used in URLs. Two robots may share a short id; then the full id decides (see `resolveSlug`).
- **Name**: user-editable, stored on the robot in the config file. Rules: 1–24 characters, lowercase `a–z`, digits and `-`, must start and end with a letter or digit (`^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$`). Default `xrp-<short id>`. Names need not be unique.
- **Slug**: `<name>-<short id>`, used in `xrpcode.cornellcuprobotics.com/<slug>`. The short id is always the last 5 characters, so names may contain `-`. A bare `/<name>` also works (see `resolveSlug`).
- **Transport kinds and priority**: `"usb" > "wifi" > "bluetooth"` (constant `TRANSPORT_PRIORITY = ["usb", "wifi", "bluetooth"]`).
- **One active link per robot**: a client uses at most one transport to a robot at a time. Opening a new transport to the same robot closes the old one after the new one is verified (same robot id).
- **Wi-Fi controller lease**: at most one client id controls a robot over Wi-Fi. A client id belongs to a device: the local app uses one id for all its windows; a browser uses one id per origin (stored in `localStorage`), so all tabs of one browser share it. A different client is refused (`busy`) unless it explicitly takes over (the old client is closed with `taken_over`).
- **Running programs**: entering the raw REPL sends Ctrl-C, which interrupts a running program. Connecting therefore does not enter the raw REPL. The first command that needs it does (the official IDE behaves the same on connect).
- **Stop**:
  - USB: send `"\r\x03"` into the console. While a program uses XPP (see "XPP data channel"), the official `puppet.py` turns Ctrl-C off (`kbd_intr(-1)`) and only turns it back on when it reads a `0x03` outside a frame, so the first Ctrl-C may only end XPP polling. Therefore: wait up to 300 ms for `run()` to end, and repeat, at most 3 times (the official XRPWeb also retries).
  - Wi-Fi: send the **interrupt text frame** `"I"` on the console socket (not a `0x03` byte: console bytes may be XPP binary data, which can contain `0x03`). The robot service raises `KeyboardInterrupt` in the running program and stops XPP polling (XRP local, `runstate.py`). Tested over Wi-Fi to interrupt busy loops, sleeps, blocking sockets and XRPLib motor loops in 15–150 ms (with the earlier `0x03` design; the interrupt path on the robot is the same). Repeat like USB if `run()` has not ended.
  - `RawRepl.enter()` after a stop retries `"\r\x03\x03\x01"` up to 3 times, 100 ms apart, because XPP polling may consume the first bytes.
  - Bluetooth: the official robot code cannot interrupt a running program from Bluetooth input. Send the official stop message instead (see `webbluetooth.ts`), which sets `/lib/ble/isrunning` and resets the robot; then reconnect.
  - In every case, after the program has stopped, run the motor reset snippet (`SNIPPET_RESET_BOT`). Ctrl-C alone leaves motors at their last effort.
- **Bluetooth output limit**: the official robot code sends Bluetooth output in fixed 200-byte packets and silently drops whatever exceeds the negotiated MTU − 3 (bug B1). Every snippet this module runs over Bluetooth must keep its output small (target < 160 bytes per line, results printed as compact JSON). Programs that print a lot may lose output on clients with MTU < 203 (macOS/iOS). This is a known limitation, not fixed here.

### Robot Wi-Fi service protocol (implemented by XRP local)

This is the contract between this module (client) and the robot service (XRP local). All paths are on the robot's IP, port 80.

- `GET /xrp/status` → `200 application/json`, answers even while a user program runs:
  ```json
  {"id": "<16 hex>", "short_id": "<5 hex>", "name": "xrp-0c85e", "model": "SparkFun XRP Controller with RP2350",
   "firmware": "1.25.0-preview", "xrplib": "2.1.3", "service": "<SERVICE_VERSION>",
   "wifi": {"ssid": "RedRover", "ip": "10.49.242.25", "rssi": -70},
   "controller": {"client_id": "<id>", "since_ms": 1234} ,
   "running": false, "uptime_ms": 64800}
  ```
  `controller` is `null` when no Wi-Fi console is attached. `running` is `true` while code started from any console is executing.
- `POST /xrp/identify` → `204`; blinks the on-board LED for 3 s. Works while a program runs.
- `GET /` → the robot-hosted bootstrap page (HTML). It loads the website's robot-page bundle and sets `window.__XRP_ROBOT__ = {"statusPath": "/xrp/status", "consolePath": "/xrp/console"}` before loading it.
- `WS /xrp/console?client=<client id>&takeover=<0|1>` → WebSocket. Binary frames carry raw console bytes in both directions, exactly like a serial port: the robot attaches the socket to the REPL (`os.dupterm` slot 0, taking it from the Bluetooth console), and Ctrl-C bytes interrupt running code.
  - If another client id holds the lease and `takeover=0`: the robot accepts, then immediately closes with code `4001` (reason `busy`).
  - With `takeover=1`, the robot closes the previous controller's socket with code `4002` (reason `taken_over`) and attaches the new one.
  - A second socket from the **same** client id replaces the first one without `4002`. The client must keep one console socket per robot and per client id.
  - Client → robot **text** frame `"I"`: interrupt the running program (see Stop). Binary bytes, including `0x03`, are always passed to the console unchanged; when no program runs, the REPL itself handles a `0x03` byte (e.g. when entering the raw REPL). Other text frames are ignored.
- **Config file** on the robot: `/lib/xrpcode/config.json`. Written by this module, read by the robot service at boot. The official IDE's library update does not touch `/lib/xrpcode/`.
  ```json
  {"version": 1, "name": "xrp-0c85e", "wifi": {"ssid": "RedRover", "password": ""}, "bluetooth_when_wifi": false}
  ```
  - `bluetooth_when_wifi: false` means: when the robot joins Wi-Fi at boot, the Bluetooth console is not started, so the robot is not listed under Bluetooth. If Wi-Fi does not connect at boot, Bluetooth starts as usual.
- **Local name**: the service sets the network hostname to the robot name, so `http://<name>.local/` works where the network passes mDNS. Best effort; campus networks may block it.

### XPP data channel (official XRP Puppet Protocol)

Carries Control Panel input to the official `XRPLib.gamepad.Gamepad` (and, later, Dashboard data, issue #21) on every transport. The robot side is the unchanged official `XRPLib/puppet.py` (XRPLib ≥ 2.2.1); XRP local adds no code for it (minimal robot rule). With an older XRPLib the channel never becomes active and the Control Panel shows the library update prompt (see "Robot setup").

- **Frame**: `AA 55 <type> <len> <payload: len bytes> 55 AA`, `len ≤ 251`. All multi-byte values little-endian.
  - `1` VAR_DEF: `name_len, name (UTF-8), var_type, permissions, var_id`.
  - `2` VAR_UPDATE: `count (1–50)`, then `count` × `var_id, var_type, value` (int: int32, float: float32, bool: 1 byte).
  - `3` SUBSCRIBE: `var_id, rate_hz` (0 = on demand). `4` UNSUBSCRIBE: `var_id`.
  - `5` PROGRAM_START, `6` PROGRAM_END (empty payload). `7` HEARTBEAT.
  - `var_type`: `1` int, `2` float, `3` bool. `permissions`: `1` read-only, `2` write-only, `3` read-write (from the robot's point of view).
  - Standard variable ids 1–37 are fixed (`_STANDARD_VAR_IDS` in `puppet.py`): gamepad `$gamepad.x1, y1, x2, y2` = 1–4 (float), buttons `button_a … dpad_r` = 5–18 (int 0/1), `$gamepad.enabled` = 19 (bool), then IMU, encoders, currents, rangefinder, reflectance, `$voltage` (20–37). Custom variables start at 38 and are announced with VAR_DEF.
- **Paths**:
  - USB and Wi-Fi: frames travel **inside the console byte stream** in both directions (the robot's `USB_STDIO` mode writes frames to stdout and polls stdin every 20 ms). Verified on the robot (2026-11-20, RP2350, MicroPython 1.25 preview): a stream on `os.dupterm` slot 0, which is what our Wi-Fi console is, is read by `select.poll(sys.stdin.buffer)` and receives binary `sys.stdout.buffer.write` output, so Wi-Fi works exactly like USB.
  - Bluetooth: robot → client as notifications on `XPP.tx`; client → robot with `writeValueWithResponse` on `XPP.rx`.
  - Robot → client frames on the console stream are removed by `XppFilter` (`console-filter.ts`) and delivered as events.
- **Active window**: the session is `xppActive` from a received PROGRAM_START until a PROGRAM_END, the end of `run()`, or the close of the transport. Client → robot frames are sent only while active: before that the robot does not read stdin for XPP, so the bytes would reach the program or the REPL as input.
- **Rate**: the session sends at most one frame per 50 ms per variable set; newer values replace queued ones (the robot subscribes to gamepad variables at 50 Hz).

### Local app contract

- The app shell serves this module's router at `http://127.0.0.1:47823/api/connection` and `GET http://127.0.0.1:47823/api/health` → `{"app": "xrpcode", "version": "<semver>", "client_id": "<app client id>"}`.
- The app shell only accepts requests whose `Origin` is the website origin (or a configured development origin).
- The URL scheme `xrpcode://open` starts the app (registered by the app shell).
- `APP_BASE_URL = "http://127.0.0.1:47823"` is a constant in `types.ts`.

### web/src/connection/types.ts

- `type TransportKind = "usb" | "wifi" | "bluetooth"`.
- `const TRANSPORT_PRIORITY: TransportKind[] = ["usb", "wifi", "bluetooth"]`.
- `const APP_BASE_URL = "http://127.0.0.1:47823"`.
- `const XRP_USB_IDS: {vendorId: number; productId: number}[]`: `[{vendorId: 0x1b4f, productId: 0x0046}` (SparkFun XRP Controller, RP2350), `{vendorId: 0x2e8a, productId: 0x0005}` (MicroPython on Pico W, beta XRP)`]`.
- `const NUS = {service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e"}` (rx = browser → robot write, tx = robot → browser indicate).
- `const XPP = {rx: "92ae6088-f24d-4360-b1b1-a432a8ed36ff", tx: "92ae6088-f24d-4360-b1b1-a432a8ed36fe"}` (the official binary data characteristics in the NUS service, used for XPP: rx = browser → robot write, tx = robot → browser notify).
- `type CloseCode = "user" | "device_lost" | "busy" | "taken_over" | "reset" | "error"`.
- `interface CloseReason { code: CloseCode; message: string }`.
- `interface RobotInfo { id: string; shortId: string; name: string; model: string; firmware: string; xrplib: string | null; service: string | null; wifi: { configured: boolean; ssid: string | null; connected: boolean; ip: string | null } }`.
- `interface DirEntry { name: string; type: "file" | "dir"; size: number }`.
- `interface ExecResult { stdout: string; stderr: string }`. A non-empty `stderr` means the code raised; the text is the MicroPython traceback.
- `interface WifiNetwork { ssid: string; rssi: number; open: boolean }`.
- `type ConnectionState = "connecting" | "connected" | "switching" | "disconnected"`.
- `interface RobotSummary { id: string | null; shortId: string | null; name: string | null; model: string | null; transports: Partial<Record<TransportKind, { available: boolean; detail: string }>>; best: TransportKind | null; connection: { transport: TransportKind; pinned: boolean; state: ConnectionState } | null; running: boolean | null; lastSeen: number | null }`.
  - `id` is `null` for a USB port or Bluetooth device whose robot has not been identified yet. `detail` is the port name, Bluetooth device name, or IP.
  - For list keys use `summaryKey(s)` (`id`, or `"usb:" + detail` / `"ble:" + detail` while unidentified).
- Errors (all extend `ConnectionError`, which has `code: string`):
  - `RobotBusyError` (`"busy"`): a program is running, or another client holds the Wi-Fi lease.
  - `TransportClosedError` (`"closed"`, carries the `CloseReason`).
  - `ReplProtocolError` (`"protocol"`): unexpected bytes from the raw REPL.
  - `TimeoutError` (`"timeout"`).
  - `RobotMismatchError` (`"mismatch"`): a transport reached a different robot than expected.

### web/src/connection/identity.ts

- `shortIdFromId(id: string): string`: returns `id.toLowerCase().slice(11, 16)`. Throws if `id` is not 16 hex characters.
- `defaultName(shortId: string): string`: `"xrp-" + shortId`.
- `isValidName(name: string): boolean`: the name regex from "Concepts and rules".
- `normalizeName(input: string): string`: lowercases, replaces runs of characters outside `[a-z0-9]` with one `-`, trims `-` from both ends, cuts to 24 characters (trimming a trailing `-` again). Returns `""` if nothing is left.
- `formatSlug(name: string, shortId: string): string`: `name + "-" + shortId`.
- `parseSlug(slug: string): { name: string; shortId: string } | null`: the last 5 characters must be hex and preceded by `-`; the rest must be a valid name. Otherwise `null`.
- `resolveSlug(slug: string, robots: RobotSummary[]): RobotSummary[]`: supports both `/<name>-<short id>` and the name-only `/<name>` URL.
  1. If `parseSlug(slug)` succeeds and some robots have that `shortId`, return those, with name matches first, then by `lastSeen` (newest first).
  2. Otherwise, if `slug` is a valid name, return the robots whose `name === slug`, newest first. A name that happens to end in `-<5 hex>` also reaches this step when no short id matches.
  3. Otherwise return `[]`.
  - The caller shows a picker (name, model, short id, Identify button) when more than one robot is returned.
- `shortIdFromBleName(deviceName: string): string | null`: `"XRP-0c85e"` → `"0c85e"`; `null` if the name does not start with `XRP-` followed by 5 hex characters.

### web/src/connection/environment.ts

- `interface Environment { os: "windows" | "macos" | "linux" | "android" | "ios" | "chromeos" | "other"; mobile: boolean; webSerial: boolean; webBluetooth: boolean; onRobotPage: boolean; appSupported: boolean }`.
- `detectEnvironment(nav: Navigator = navigator, win: Window = window): Environment`.
  - `os`: from `nav.userAgentData.platform` when available, else the user-agent string. iPadOS reporting "Macintosh" with `nav.maxTouchPoints > 1` counts as `ios`.
  - `mobile`: `nav.userAgentData.mobile` when available, else `os` is `android` or `ios`.
  - `webSerial`: `"serial" in nav`. `webBluetooth`: `"bluetooth" in nav` and `await nav.bluetooth.getAvailability?.()` is not `false` (checked lazily by `checkBluetoothAvailable()`).
  - `onRobotPage`: `win.__XRP_ROBOT__` is defined.
  - `appSupported`: `os` is `windows` or `macos`, `!mobile`, and `!onRobotPage`.
- `checkBluetoothAvailable(nav: Navigator = navigator): Promise<boolean>`.
- `availableDirectTransports(env: Environment): TransportKind[]`: transports the browser can open without the app.
  - `usb` if `webSerial`, `bluetooth` if `webBluetooth`, and `wifi` only if `onRobotPage`, in priority order.
  - On the main website without the app, Wi-Fi is offered only as "open the robot's page" (see `ConnectionPanel`), not as a transport.

### web/src/connection/transports/webserial.ts

- `interface Transport` (defined here and re-exported from `types.ts`):
  - `readonly kind: TransportKind`
  - `readonly label: string` (for UI, e.g. `"USB"`)
  - `readonly isOpen: boolean`
  - `readonly maxWriteChunk: number` (largest single `write` the transport sends in one piece; callers may pass larger buffers, the transport splits them)
  - `readonly interruptStopsProgram: boolean` (`true` if `interrupt()` stops running code: USB and Wi-Fi)
  - `interrupt(): Promise<void>`: USB writes `"\r\x03"`; Wi-Fi sends the text frame `"I"`; Bluetooth: not supported (throws).
  - `open(): Promise<void>`
  - `close(): Promise<void>` (idempotent; fires `onClose` with `{code: "user"}`)
  - `write(data: Uint8Array): Promise<void>` (resolves when the bytes were handed to the OS/browser in order; rejects with `TransportClosedError` when closed)
  - `onData(cb: (data: Uint8Array) => void): () => void` (returns an unsubscribe function; chunks arrive in order, never merged incorrectly)
  - `onClose(cb: (reason: CloseReason) => void): () => void`
  - `writeXpp(frame: Uint8Array): Promise<void>`: sends one encoded XPP frame (see "XPP data channel"). USB and Wi-Fi: same as `write(frame)`. Bluetooth: `XPP.rx`. Called only by the session.
  - `onXppData(cb: (data: Uint8Array) => void): () => void`: XPP bytes that arrive outside the console stream (Bluetooth `XPP.tx` notifications only; never fires on USB/Wi-Fi).
- `class WebSerialTransport implements Transport`
  - `constructor(port: SerialPort)`.
  - `kind = "usb"`, `maxWriteChunk = 256`, `interruptStopsProgram = true`.
  - `open()`: `port.open({baudRate: 115200})` (baud is ignored by USB CDC but required by the API). Starts a read loop on `port.readable` that forwards chunks to `onData`. Listens to `navigator.serial` `"disconnect"` for this port → closes with `device_lost`.
  - `close()`: cancels the reader, releases locks, closes the port.
  - `write()`: writes through a single `WritableStreamDefaultWriter`, `maxWriteChunk` at a time.
- `requestXrpPort(): Promise<SerialPort>`: `navigator.serial.requestPort({filters: XRP_USB_IDS.map(id => ({usbVendorId: id.vendorId, usbProductId: id.productId}))})`. Rejects with `ConnectionError("cancelled")` if the user closes the chooser.
- `grantedXrpPorts(): Promise<SerialPort[]>`: `navigator.serial.getPorts()` filtered by `getInfo()` against `XRP_USB_IDS`.

### web/src/connection/transports/webbluetooth.ts

- `class WebBluetoothTransport implements Transport`
  - `constructor(device: BluetoothDevice)`.
  - `kind = "bluetooth"`, `maxWriteChunk = 200`, `interruptStopsProgram = false`.
  - `open()`: connects GATT (10 s timeout), gets `NUS.service`, writes to `NUS.rx`, starts notifications on `NUS.tx`.
    - Each `characteristicvaluechanged` event's bytes are copied (`new Uint8Array(value.buffer.slice(...))`) and passed to `onData` immediately, in order. No string concatenation (legacy bug B6).
    - `gattserverdisconnected` → close with `device_lost`, unless a stop is in progress (then `reset`).
  - `write()`: splits into `maxWriteChunk` pieces and sends each with `writeValueWithResponse`, strictly one at a time through a promise queue. The robot's receive buffer is 250 bytes, so pieces must never be sent concurrently.
  - XPP: in `open()` also fetches `XPP.rx` and `XPP.tx` from the same service and starts notifications on `XPP.tx` (→ `onXppData`). `writeXpp(f)`: `writeValueWithResponse(f)` on `XPP.rx`, with its own queue so frames do not wait behind console writes. If the robot lacks the characteristics, `writeXpp` is a no-op.
  - `sendStopMessage(): Promise<void>`: writes the 11 bytes `"##XRPSTOP##"` with `writeValueWithResponse`, ignoring a rejection caused by the disconnect. The robot then writes `0x01` to `/lib/ble/isrunning` and resets 50 ms later. This transport then closes with code `reset`.
    - Build the string from two parts in source (`"##XRPSTOP#" + "#"`) so that uploading this file over Bluetooth cannot trigger the reset.
  - `reconnect(timeoutMs = 10000): Promise<void>`: after a `reset` close, retries `device.gatt.connect()` every 400 ms until it succeeds or the timeout passes (the official IDE needs ≥ 400 ms after a disconnect before reconnecting).
- `requestXrpDevice(): Promise<BluetoothDevice>`: `navigator.bluetooth.requestDevice({filters: [{namePrefix: "XRP-"}], optionalServices: [NUS.service]})`. Rejects with `ConnectionError("cancelled")` on cancel.
- `grantedXrpDevices(): Promise<BluetoothDevice[]>`: `navigator.bluetooth.getDevices?.()` filtered by `name?.startsWith("XRP-")`; `[]` if the API is missing.

### web/src/connection/transports/robotpage.ts

- `class RobotPageTransport implements Transport`
  - `constructor(clientId: string, opts?: { takeover?: boolean; host?: string })`. `host` defaults to `location.host`.
  - `kind = "wifi"`, `maxWriteChunk = 1024`, `interruptStopsProgram = true`.
  - `open()`: `new WebSocket("ws://" + host + consolePath + "?client=" + encodeURIComponent(clientId) + "&takeover=" + (takeover ? 1 : 0))`, `binaryType = "arraybuffer"`.
    - Resolves on `open`. If the socket closes within 1 s with code `4001`, rejects with `RobotBusyError`.
    - Close codes map to `CloseReason`: `4001` → `busy`, `4002` → `taken_over`, `4003` → `error` with message "The robot's console is on Bluetooth (bluetooth_when_wifi)", `1000` → `user`, anything else → `device_lost`.
  - `write()`: sends binary frames of at most `maxWriteChunk` bytes.
- `getBrowserClientId(storage: Storage = localStorage): string`: returns `storage["xrpcode.clientId"]`, creating a random 128-bit hex id the first time.
- `fetchRobotStatus(host?: string): Promise<RobotStatus>`: `GET http://<host>/xrp/status` with a 2 s timeout. `RobotStatus` is the JSON object of the protocol above, in camelCase.

### web/src/connection/raw-repl.ts

Implements the standard MicroPython raw REPL (same as `mpremote`) over any `Transport`.

- `class RawRepl`
  - `constructor(transport: Transport)`. Subscribes to `transport.onData` and keeps an internal byte buffer with `readUntil(marker: Uint8Array, timeoutMs: number): Promise<Uint8Array>` (returns the bytes before the marker and consumes the marker).
  - `onConsole(cb: (data: Uint8Array) => void): () => void`: every byte received while **not** inside `enter()`/`exec()`/`exit()` is forwarded here (friendly REPL output and program output).
  - `enter(): Promise<void>`: writes `\r\x03\x03`, waits 100 ms, discards the buffer, writes `\x01`, waits for `raw REPL; CTRL-B to exit\r\n>` (2 s, retry once with a fresh `\r\x03\x03\x01`). Throws `ReplProtocolError` if the banner never appears.
  - `exec(code: string, timeoutMs = 10000): Promise<ExecResult>`:
    1. Writes the UTF-8 code and `\x04`.
    2. Expects `OK` (2 s).
    3. Reads stdout until `\x04`, then stderr until `\x04`, then the `>` prompt (each within `timeoutMs`).
    - Must already be in raw mode.
  - `execFollow(code: string, onOutput: (data: Uint8Array) => void, timeoutMs = Infinity): Promise<ExecResult>`: like `exec`, but streams stdout bytes to `onOutput` as they arrive. Used for running programs.
  - `exit(): Promise<void>`: writes `\x02` (back to the friendly REPL so `onConsole` works for typing).
  - `interrupt(): Promise<void>`: writes `\x03`.
- Writes are split by the transport. No raw-paste mode (`\x05A\x01`) in this version.

### web/src/connection/robot-snippets.ts

MicroPython source strings. Each prints exactly one line of compact JSON (or nothing) and must stay small for Bluetooth (see the output limit rule). `robot-snippets.ts` and `snippets.py` must contain identical code.

- `SNIPPET_INFO`: prints `{"id","name","model","fw","lib","svc","wifi":{"cfg","ssid","conn","ip"}}`.
  - `id`: `ubinascii.hexlify(machine.unique_id())`. `model`: `sys.implementation._machine`. `fw`: `".".join(map(str, sys.implementation.version[:3]))` plus `-preview` if the version has a 4th part.
  - `lib`: the text between the first pair of quotes in `/lib/XRPLib/version.py` (official location, `__version__ = '2.1.4'`; read as a file, not imported, so the library is not loaded) or `null` if the file is missing. `svc`: the service version read from `/lib/xrpcode/VERSION` or `null`.
  - `name`: from `/lib/xrpcode/config.json`, or `null`.
  - `wifi`: from the config and `network.WLAN(network.STA_IF)`. Must not activate Wi-Fi if it is off.
  - Output must stay under 160 characters.
- `snippetListDir(path)`: prints one line per entry `name\ttype\tsize` (type `f`/`d`) using `os.ilistdir`. Paths are escaped with `JSON.stringify`, so they are valid Python string literals.
- `snippetReadFileChunk(path, offset, size)`: prints base64 of `size` bytes from `offset`.
- `snippetWriteFileChunk(path, offset, b64)`: opens `path` with mode `"wb"` when `offset == 0`, else `"ab"`, and writes the decoded bytes.
- `snippetRename(src, dst)`, `snippetRemove(path)` (file, or empty directory), `snippetMkdir(path)` (no error if it exists).
- `SNIPPET_RESET_BOT`: `import sys` / delete `XRPLib.resetbot` from `sys.modules` if present / `import XRPLib.resetbot` (same as the official `main.py` `finally` block). No output. Ignore `ImportError` if XRPLib is missing.
- `snippetRun(path)`: first the official memory clean-up from XRPWeb `executeLines` (delete every module from `sys.modules` except `ble`, `ble.*`, `XRPLib*` **and `xrpcode*`** (our robot service), delete user globals, `gc.collect()`), so a second run does not run out of memory and edited imported files are reloaded; then `exec(compile(open(path).read(), path, "exec"))` wrapped in `try`/`finally` that runs the reset-bot code.
- `SNIPPET_SCAN_WIFI`: activates the STA interface, scans, prints a JSON list of `[ssid, rssi, open]`, keeping the strongest entry per SSID. At most 12 entries, sorted by RSSI, so the output stays small; one entry per line for Bluetooth.
- `snippetTestWifi(ssid, password, timeoutS = 15)`: connects and waits up to `timeoutS`. Prints `{"ok":true,"ip":"..."}` or `{"ok":false,"status":<wlan.status()>}`. Disconnects afterwards only if `ok` is false.
- `snippetWriteConfig(configJson)`: makes `/lib/xrpcode` if missing and writes `/lib/xrpcode/config.json.tmp`, then renames it over `config.json`.
- `snippetSetName(name)`: reads the config (or a default config), sets `name`, writes it the same way.
- `SNIPPET_IDENTIFY`: blinks `Pin("LED")` 6 times over 3 s.
- `SNIPPET_HARD_RESET`: `import machine; machine.reset()`.

### web/src/connection/xpp.ts

Port of the frame format in "XPP data channel"; constants and the standard id table copied from the official `XRPLib/puppet.py` (GPL-3.0) and kept in sync by a test.

- `const XPP_TYPE = {VAR_DEF: 1, VAR_UPDATE: 2, SUBSCRIBE: 3, UNSUBSCRIBE: 4, PROGRAM_START: 5, PROGRAM_END: 6, HEARTBEAT: 7}`, `const XPP_VAR = {INT: 1, FLOAT: 2, BOOL: 3}`, `const XPP_STANDARD_IDS: Record<string, number>` (the 37 standard names).
- `type XppValue = {id: number; type: 1 | 2 | 3; value: number | boolean}`.
- `type XppMessage = {type: "var_def"; name: string; varType; permissions; id} | {type: "var_update"; values: XppValue[]} | {type: "subscribe"; id; rateHz} | {type: "unsubscribe"; id} | {type: "program_start"} | {type: "program_end"} | {type: "heartbeat"; payload: Uint8Array}`.
- `encodeXpp(msg: XppMessage): Uint8Array`: builds one frame; a `var_update` with more than 50 values or a payload over 251 bytes is split into several frames (returns them concatenated).
- `decodeXppPayload(type: number, payload: Uint8Array): XppMessage | null` (malformed → `null`).

### web/src/connection/console-filter.ts

- `class XppFilter` (logic ported from XRPWeb `extractCompleteXPPPackets`)
  - `push(data: Uint8Array): {console: Uint8Array; frames: XppMessage[]}`: splits a console chunk into plain console bytes and complete XPP frames. Keeps state across chunks: a trailing `AA`, or `AA 55` with an incomplete frame, is held back. A held-back candidate that turns out invalid (bad end bytes, `len > 251`) is released as console bytes unchanged. A candidate held for more than 300 bytes or 200 ms is released as console bytes.
  - `flush(): Uint8Array` (releases held bytes; called when `run()` ends).
  - `pushXppOnly(data: Uint8Array): XppMessage[]` (for Bluetooth `XPP.tx` data, which contains only frames).

### web/src/connection/session.ts

- `interface RobotSession` (implemented by `ReplRobotSession` and `AppRobotSession`; other modules use only this interface):
  - `readonly transportKind: TransportKind`
  - `readonly running: boolean`
  - `info(): Promise<RobotInfo>` (cached after the first call; `refreshInfo()` re-reads)
  - `refreshInfo(): Promise<RobotInfo>`
  - `exec(code: string, timeoutMs?: number): Promise<ExecResult>`
  - `run(path: string, onOutput: (data: Uint8Array) => void): Promise<ExecResult>` (resolves when the program ends or is stopped)
  - `stop(): Promise<void>`
  - `listDir(path: string): Promise<DirEntry[]>`
  - `readFile(path: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>`
  - `writeFile(path: string, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>`
  - `rename(src: string, dst: string): Promise<void>`
  - `remove(path: string): Promise<void>`
  - `mkdir(path: string): Promise<void>`
  - `consoleWrite(data: Uint8Array): Promise<void>` (keystrokes for the interactive console)
  - `onConsole(cb: (data: Uint8Array) => void): () => void`
  - `identify(): Promise<void>`
  - `scanWifi(): Promise<WifiNetwork[]>`
  - `setupWifi(opts: { ssid: string; password: string; name: string }): Promise<{ ip: string }>`
  - `setName(name: string): Promise<void>`
  - `onClose(cb: (reason: CloseReason) => void): () => void`
  - `close(): Promise<void>`
  - `readonly xppActive: boolean` (see "XPP data channel": PROGRAM_START seen, program not ended)
  - `onXpp(cb: (msg: XppMessage) => void): () => void`: every decoded robot → client XPP message, from the console stream (USB/Wi-Fi) or `XPP.tx` (Bluetooth).
  - `onXppActive(cb: (active: boolean) => void): () => void`: fires on PROGRAM_START (`true`) and on PROGRAM_END / end of `run()` / close (`false`).
  - `sendXpp(msg: XppMessage): Promise<void>`: sends one message with `transport.writeXpp(encodeXpp(msg))`; a no-op while `!xppActive`. Not queued behind commands (like `consoleWrite`). `var_update` messages sent less than 50 ms after the previous one are merged (per id, latest value wins) and sent when the 50 ms pass.
- `class ReplRobotSession implements RobotSession`
  - `constructor(transport: Transport, opts?: { expectedId?: string })`. Owns a `RawRepl`.
  - All console bytes pass through an `XppFilter` before reaching `onConsole` and `run()`'s `onOutput`; its frames go to `onXpp`. `transport.onXppData` bytes go through `pushXppOnly`.
  - **Command queue**: all methods except `stop`, `consoleWrite`, `sendXpp`, `onConsole`, `onXpp`, `onXppActive`, `onClose` and `close` run one at a time in call order. Each command does `enter()` → snippet(s) → `exit()`, so between commands the robot is in the friendly REPL and the console works.
  - While `running` is `true`, queued commands are rejected with `RobotBusyError` (except `identify`, which over Wi-Fi uses `POST /xrp/identify`; over USB/Bluetooth it is rejected while running).
  - `info()`: runs `SNIPPET_INFO`, parses JSON, fills `shortId`. If `expectedId` is set and differs, closes the transport and throws `RobotMismatchError`.
  - `run(path, onOutput)`: sets `running`, `enter()`, `execFollow(snippetRun(path), onOutput)`, `exit()`, clears `running`. A traceback in stderr is also passed to `onOutput` so the console shows it.
  - `stop()`:
    - If `transport.interruptStopsProgram`: `transport.interrupt()`, waits up to 300 ms for `run()` to finish, repeats up to 3 times (see the Stop rule); if it still runs after 3 s, throws `TimeoutError`. Then runs `SNIPPET_RESET_BOT` as a normal command (the official `resetbot` also stops the gamepad and dashboard, which turns Ctrl-C back on).
    - Otherwise (Bluetooth): calls `sendStopMessage()`, then `reconnect()`. The robot reboots and the official `main.py` skips the last program because `isrunning` is set, so the motors stop on reboot. `running` is cleared and `run()` resolves with `stderr = "stopped (robot reset)"`.
  - `readFile`: `os.stat` via `exec` for the size, then `snippetReadFileChunk` in chunks of 3072 bytes over USB/Wi-Fi and 96 bytes over Bluetooth (base64 output ≤ 128 characters).
  - `writeFile`: writes to `path + ".tmp"` with `snippetWriteFileChunk` (chunks of 1536 bytes over USB/Wi-Fi, 768 over Bluetooth), then `snippetRename(path + ".tmp", path)`, so an interrupted upload never leaves a half-written file at `path`.
  - `setupWifi(opts)`:
    1. `info()`. If `svc` is missing or differs from `SERVICE_VERSION`, call `installServiceFiles(this)`.
    2. `snippetTestWifi(ssid, password)` (timeout 25 s). On failure, throw `ConnectionError("wifi_failed")` with the status code. The UI explains: wrong password, network not found or 5 GHz only, or an enterprise network such as eduroam.
    3. `snippetWriteConfig` with the name, SSID, password and `bluetooth_when_wifi: false`.
    4. Return `{ip}`. The caller decides whether to reset the robot.
  - `setName(name)`: validates with `isValidName`, runs `snippetSetName`, refreshes info.
  - `close()`: exits raw mode if inside it, closes the transport.

### web/src/connection/app-client.ts

- `probeApp(timeoutMs = 800): Promise<AppInfo | null>`: `GET APP_BASE_URL/api/health`. `null` on any failure (app not running, blocked by the browser, or a wrong `app` field). `AppInfo = { version: string; clientId: string }`.
- `launchApp(): void`: sets `location.href = "xrpcode://open"`. Must be called from a click handler.
- `waitForApp(timeoutMs = 15000): Promise<AppInfo | null>`: calls `probeApp` every 1 s until it succeeds or the time is up.
- `class AppClient`
  - `constructor(base = APP_BASE_URL)`.
  - `robots(): Promise<RobotSummary[]>` (`GET /api/connection/robots`).
  - `subscribe(cb: (event: AppEvent) => void): () => void`: opens `WS /api/connection/events` and reconnects every 2 s while subscribed. `AppEvent = {type: "robots", robots: RobotSummary[]} | {type: "state", robotId: string, connection: RobotSummary["connection"]} | {type: "closed", robotId: string, reason: CloseReason}`.
  - `connect(robotKey: string, transport?: TransportKind): Promise<void>`.
  - `disconnect(robotId: string): Promise<void>`.
  - `switchTransport(robotId: string, transport: TransportKind | null): Promise<void>`: `null` unpins and returns to automatic.
  - `session(robotId: string): AppRobotSession`.
- `class AppRobotSession implements RobotSession`: each method maps to one API call below. `onConsole` and `consoleWrite` use `WS /api/connection/robots/{id}/console` (binary frames); `sendXpp`, `onXpp` and `onXppActive` use JSON text frames on the same socket. `run` sends the request and streams output from the same console socket until the response arrives. Errors come back as JSON `{code, message}` and are rethrown as the matching `ConnectionError` subclass.

### web/src/connection/manager.ts

Browser-only connection management, used when the app is not available.

- `class BrowserConnectionManager`
  - `constructor(env: Environment, storage: Storage = localStorage)`.
  - `list(): Promise<RobotSummary[]>`:
    - Granted USB ports (`grantedXrpPorts`), unidentified until opened.
    - Granted Bluetooth devices (`grantedXrpDevices`), with `shortId` from the device name and `name` from the remembered list.
    - On the robot page: the robot from `fetchRobotStatus()`.
    - Remembered robots from `storage["xrpcode.knownRobots"]` (`{id, shortId, name, model, lastTransport, lastIp, lastSeen}[]`) are merged in by `shortId`.
  - `searchUsb(): Promise<RobotSession>` (chooser → open → `info()` → remember).
  - `searchBluetooth(): Promise<RobotSession>`.
  - `connect(summary: RobotSummary, transport: TransportKind): Promise<RobotSession>`: opens the transport, creates a `ReplRobotSession`, and on USB/Bluetooth calls `info()`. Then remembers the robot.
    - If this browser already has a session to the same robot id, it closes the old one after the new `info()` matches (one active link).
  - `session(robotId: string): RobotSession | null`.
  - `openRobotPage(input: string): void`: if `input` is an IPv4 address, navigates to `http://<input>/`; otherwise normalizes it as a name and navigates to `http://<name>.local/`. Stores the address in `storage["xrpcode.recentRobotPages"]` (most recent first, max 10).
  - `recentRobotPages(): string[]`.
  - No automatic transport upgrade in the browser. When a granted USB port for a connected robot is plugged in (`navigator.serial` `connect` event), it only emits a `"usbAvailable"` event so the UI can offer a switch.

### web/src/connection/react.tsx

- `<ConnectionProvider>`: created once at the root layout, so connections survive client-side navigation.
  - On mount: `detectEnvironment()`, then `probeApp()`. Exposes `mode: "app" | "browser" | "robotPage"` and either an `AppClient` or a `BrowserConnectionManager`.
  - Re-probes the app every 5 s while in `browser` mode on an `appSupported` device, so launching the app later switches to `app` mode.
- `useConnection(): { mode; env; robots: RobotSummary[]; connect(summary, transport?): Promise<RobotSession>; disconnect(robotId): Promise<void>; switchTransport(robotId, transport | null): Promise<void> }`.
- `useRobot(slug: string): { robots: RobotSummary[]; robot: RobotSummary | null; session: RobotSession | null; state: ConnectionState }`: `robots` is `resolveSlug(slug, all)`. `robot` is the single match, or `null` when there are 0 or several. Used by the Control Panel's robot page.
- `ThumbnailContext: React.Context<(robotId: string) => string | null>`, default `() => null`. Provided by Digital Twin's `<TwinThumbnailProvider>` (mounted by Site); read by `RobotCard`.
- After a full page reload in `browser` mode, the provider tries to reopen the last USB port / Bluetooth device of the robot in the URL without a chooser (`grantedXrpPorts`, `grantedXrpDevices`). If that fails, the robot page shows `<ConnectPrompt>`.

### web/src/components/connection/AppGate.tsx

- `<AppGate children>`: shown on `/` before the Connection Panel.
  - If `mode` is `app` or `robotPage`, or `env.appSupported` is false, or `localStorage["xrpcode.appGate"] === "skip"`: render `children` directly.
  - Otherwise show three actions:
    - **Download for Windows / macOS**: a link to `/download/windows` or `/download/macos` by `env.os` (files hosted by the app shell).
    - **Launch XRPCode**: `launchApp()`, then `waitForApp()`. On success, switch to `app` mode; on timeout, show "App didn't start" with the download link.
    - **Continue without the app**: sets the skip flag.
  - A small "Use the XRPCode app" link in the panel header clears the skip flag.

### web/src/components/connection/ConnectionPanel.tsx

- `<ConnectionPanel>` on `/`: three rows in this order: **Wire (USB)**, **Bluetooth**, **Wi-Fi**.
  - Each robot appears in exactly one row: its `best` available transport. A robot with no available transport but a remembered entry appears greyed in the row of its `lastTransport`, labelled "offline".
- App mode: rows show `robots` from `AppClient.subscribe`, updated live.
- Browser mode:
  - The USB row shows granted ports plus a **Search USB** button (only if `env.webSerial`).
  - The Bluetooth row shows granted devices plus **Search Bluetooth** (only if `env.webBluetooth`).
  - The Wi-Fi row shows a text field "Robot name or address" with **Open**, which calls `openRobotPage`, plus the recent robot pages. Its label says it opens the robot's own page.
- Robot-page mode: shows only this robot (Wi-Fi row) and connects to it immediately on click.
- Clicking a card:
  - Calls `connect(summary)` (app mode lets the app choose the best transport; browser mode uses the card's row).
  - Then `navigate("/" + formatSlug(name, shortId))` (React Router).
  - If the connection is refused with `RobotBusyError`, shows "Controlled by another device" with **Take over**, which retries with takeover (Wi-Fi only).
- After connecting, if `info().svc` is null or `info().wifi.configured` is false, and Wi-Fi setup was not dismissed for this robot id (`localStorage["xrpcode.wifiSetupDismissed"]` set), opens `<WifiSetupDialog>`.

### web/src/components/connection/RobotCard.tsx

- `<RobotCard summary onClick>`: shows the robot's picture (`useContext(ThumbnailContext)(summary.id)`, when it returns a URL; otherwise a generic XRP icon), the name (or "XRP" when unknown), model, short id, the transport badge, state (`connected`/`running`/`offline`/`controlled elsewhere`), and an **Identify** button. Identify calls `session.identify()` when connected, and is hidden otherwise.

### web/src/components/connection/ConnectionTab.tsx

- `<ConnectionTab robotId>`: rendered by the Control Panel's robot page.
  - Shows the current transport, plus one button each for USB, Wi-Fi and Bluetooth.
  - **App mode**: a button is enabled when that transport is `available` in the robot's summary. Clicking it calls `switchTransport(robotId, kind)`, which pins that transport. The **Automatic** button calls `switchTransport(robotId, null)`.
  - **Browser mode**:
    - **USB**: opens the chooser and connects (the old link closes after `info()` matches).
    - **Bluetooth**: the same, with the Bluetooth chooser.
    - **Wi-Fi**: enabled when the robot's `info().wifi.ip` is known; labelled "Open robot page" and calls `openRobotPage(ip)`.
    - Unavailable transports are greyed out with a tooltip explaining why (e.g. "Bluetooth isn't supported in this browser").
  - Also: **Rename** (calls `setName`) and **Set up Wi-Fi** (opens `<WifiSetupDialog>`).
  - A pin lasts until the robot disconnects; after a reconnect, the automatic order applies again.

  - **Robot setup** card (see "Robot setup"): installed and latest XRPLib and MicroPython versions with **Update library** / **Update firmware** buttons, **Restart robot**, and **Firmware loader** (opens `<FirmwareLoaderDialog>` for any official board/project, e.g. WPILib or AgXRP firmware, as in XRPWeb).

### Robot setup (sub-module)

Official parity: XRPWeb's update prompt, library update, firmware install wizard, firmware loader, restart, BOOTSEL entry, and the power-switch / low-battery checks before Run. Code is ported from XRPWeb (files named above); behavior below is what we keep.

- **Release content**: `web/scripts/fetch-xrp-firmware.mjs` (run by `pnpm build` before `react-router build`) downloads the source tarball of the latest release of `Open-STEM/XRP_Firmware` (GitHub API `releases/latest`; tag recorded in `web/public/firmware-loader/RELEASE`), extracts its `boards/` folder into `web/public/firmware-loader/boards/` (not committed), and copies XRPWeb's `public/firmware-loader/index.json`, `wizard-assets.json` and `images/` once into `web/public/firmware-loader/` (committed). Then `gen-firmware-manifests.mjs` writes each `boards/XRPLib/<version>/files.json`. The layout is the official `boards/spec.md`. The same pipeline as XRPWeb's `deploy.yml`, so we always ship the newest official XRPLib and MicroPython.
- `board.ts` — `boardIdFor(info: RobotInfo): "xrp-2350" | "xrp-beta" | "xrp-nano" | null`: from `info.model` (`"RP2350"` → `xrp-2350`; `"Pico W"` / RP2040 XRP → `xrp-beta`; NanoXRP → `xrp-nano`), same rules as XRPWeb `getBoardId`.
- `updates.ts`
  - `latestVersions(boardId) -> Promise<{micropython: string; xrplib: string; projectDir: string}>`: reads the board's `micropython/project.json` and resolves it with `resolveInstall` (firmware-loader.ts).
  - `checkUpdates(session) -> Promise<{xrplib: {installed: string | null; latest: string; needed: boolean}; micropython: {installed: string; latest: string; needed: boolean}; boardId}>`: installed versions from `info()` (`xrplib` comes from `/lib/XRPLib/version.py`, the official location); comparison with XRPWeb's `isVersionNewer` (numeric, dot-separated; `2026.10.1 > 2.2.3`).
  - `installLibrary(session, onProgress)`: resolves the board's MicroPython project (`resolveInstall` → `libraryEntries`, `xrplibVersion`); deletes `/lib/XRPLib`, `/lib/ble`, `/lib/phew` (and `/lib/AgXRPLib`) when the manifest writes into them, exactly as XRPWeb `updateLibraryFromFirmwareManifest`; creates the destination folders; writes every `[dest, url]` entry with `session.writeFile` (fetching `url` from the website); writes `/lib/XRPLib/version.py` = `__version__ = '<version>'`; then `restart(session)`. Never touches `/lib/xrpcode`, `/boot.py` or user files. Over Bluetooth it works but warns that it is slow (XRPWeb allows it too).
  - `restart(session)`: `exec("import machine; machine.reset()")` without waiting for output, then reconnect as after a Bluetooth stop (USB: re-open the granted port; Wi-Fi: reconnect after the robot rejoins).
  - `enterBootsel(session)`: `exec("import machine; machine.bootloader()")` without waiting; the transport closes with `reset`.
- `<UpdatePrompt>`: after every successful `connect()`, `checkUpdates` runs once per robot per browser session; if anything is `needed`, a dialog (XRPWeb `updatedlg.tsx` texts) offers **Update now** / **Later**. MicroPython updates need USB ("updateAvailableNeedUsb" text otherwise). The Control Panel also opens it when the robot's XRPLib has no XPP (< 2.2.1).
- `<FirmwareWizard boardId uf2Url libraryEntries xrplibVersion>`: port of XRPWeb's wizard: (0) when connected, offer "Back up files first" (XRPWeb `firmware-backup-promptdlg`; calls Coding Panel's `backupToZip` with a `RobotFileSource`), (1) power off, (2) enter BOOTSEL (or `enterBootsel` when connected), (3) choose the robot drive with `showDirectoryPicker` and write `firmware.uf2`, (4) reconnect over USB, (5) `installLibrary`. **App mode**: step 3 calls `POST /api/connection/firmware {uf2Url}` instead (no picker). Browsers without `showDirectoryPicker` (Firefox, Safari, phones) show a download link and "copy the file onto the RP2350 drive" instructions.
- `<FirmwareLoaderDialog>`: XRPWeb's board → project selector over `index.json` / `boards/<board>.json`, ending in `<FirmwareWizard>`.
- `power.ts` — `checkPower(session) -> Promise<"ok" | "switch_off" | "battery_low">`, called by the Coding Panel before every Run: `exec` of `from machine import ADC, Pin` / `print(ADC(Pin("BOARD_VIN_MEASURE")).read_u16())` (pin `28` on firmware without the board name), volts = `raw / (65536 / 14)`. `< 0.45 V` and not NanoXRP → `switch_off`; over Bluetooth, `< 5.0 V` (NanoXRP `< 3.6 V`) → `battery_low`; else `ok`. Verified on the robot (2026-11-20): the named pin exists on the RP2350 firmware and reads 24533 → 5.24 V. `<PowerDialogs>` show XRPWeb's power-switch picture or low-battery warning with **Run anyway** / **Cancel**.
- `app/xrpcode_app/connection/bootsel.py` — `find_bootsel_drive() -> Path | None` (a mounted volume containing `INFO_UF2.TXT`, label `RP2350` or `RPI-RP2`; polls 30 s), `async copy_uf2(url) -> None` (downloads from the website, writes `firmware.uf2` to the drive). Route `POST /api/connection/firmware` in `api.py`.

### web/src/components/connection/WifiSetupDialog.tsx

- `<WifiSetupDialog session onClose>`:
  1. Calls `scanWifi()` and lists networks with signal strength; also allows typing an SSID.
  2. Takes the password (empty for open networks) and the robot name (prefilled with the current or default name, validated with `isValidName`).
  3. Shows the note: "2.4 GHz networks with a password or open networks only. eduroam and networks with a login page are not supported."
  4. **Save** calls `setupWifi`, then shows the IP and asks to restart the robot (runs `SNIPPET_HARD_RESET`; the USB/Bluetooth link then reconnects).
  - **Not now** sets the per-robot dismiss flag.

### web/src/components/connection/ConnectPrompt.tsx

- `<ConnectPrompt slug>`: shown by the robot page when `useRobot(slug).session` is null. It offers the transports `availableDirectTransports(env)` allows (USB/Bluetooth choosers), the app launch in app-capable environments, and a picker when `robots.length > 1`.

### app/xrpcode_app/connection/types.py

- Same constants as `types.ts`: `TRANSPORT_PRIORITY`, `XRP_USB_IDS: list[tuple[int, int]]`, `NUS`, `XPP`.
- Dataclasses mirroring the TypeScript types, with snake_case fields: `CloseReason(code: str, message: str)`, `RobotInfo`, `DirEntry`, `ExecResult`, `WifiNetwork`, `TransportAvailability(available: bool, detail: str)`, `ConnectionInfo(transport: str, pinned: bool, state: str)`, `RobotSummary(id: str | None, short_id: str | None, name: str | None, model: str | None, transports: dict[str, TransportAvailability], best: str | None, connection: ConnectionInfo | None, running: bool | None, last_seen: float | None)`.
- `RobotSummary.to_json() -> dict`: camelCase keys exactly as `RobotSummary` in TypeScript.
- Exceptions: `ConnectionError` (with `code`), `RobotBusyError`, `TransportClosedError`, `ReplProtocolError`, `RobotTimeoutError`, `RobotMismatchError`. Codes are the same as in TypeScript.

### app/xrpcode_app/connection/identity.py

- `short_id_from_id(id: str) -> str`, `default_name(short_id) -> str`, `is_valid_name(name) -> bool`, `normalize_name(text) -> str`, `format_slug(name, short_id) -> str`, `parse_slug(slug) -> tuple[str, str] | None`, `short_id_from_ble_name(name) -> str | None`. Same behavior as `identity.ts`.

### app/xrpcode_app/connection/transports/base.py

- `class Transport(Protocol)`: async version of the TypeScript `Transport`.
  - Attributes: `kind: str`, `label: str`, `is_open: bool`, `max_write_chunk: int`, `interrupt_stops_program: bool`.
  - `async open() -> None`, `async close() -> None`, `async write(data: bytes) -> None`, `async interrupt() -> None`, `async write_xpp(frame: bytes) -> None`, `on_xpp_data(cb)` (same per-transport behavior as in TypeScript; the Wi-Fi transport sends the text frame `"I"` for `interrupt`).
  - `on_data(cb: Callable[[bytes], None]) -> Callable[[], None]`, `on_close(cb: Callable[[CloseReason], None]) -> Callable[[], None]`.
  - Callbacks run on the asyncio event loop thread.

### app/xrpcode_app/connection/transports/serial_transport.py

- `class SerialTransport(Transport)`
  - `__init__(self, port: str)`. `kind = "usb"`, `max_write_chunk = 256`, `interrupt_stops_program = True`.
  - Uses `pyserial` (`serial.Serial(port, 115200, timeout=0)`) with a reader thread that hands chunks to the event loop (`loop.call_soon_threadsafe`).
  - A read error or a vanished port → close with `device_lost`.
  - On Windows, opening fails with `PermissionError` when another program holds the port. Raise `ConnectionError("port_busy")` with the message "Port in use by another program (another IDE window or mpremote?)".
- `list_xrp_ports() -> list[UsbPortInfo]`: `serial.tools.list_ports.comports()` filtered by `XRP_USB_IDS`. `UsbPortInfo(device: str, vid: int, pid: int, serial_number: str | None)`.
  - `serial_number` is lowercased. On MicroPython rp2 builds the USB serial number equals the hex `unique_id()` in uppercase (verified on 2026-11-20: SparkFun XRP RP2350 reports `BD545C596A4D500A`, `unique_id()` is `bd545c596a4d500a`). The hardware test `test_usb_serial_matches_unique_id` keeps checking it. A port whose serial is not 16 hex characters is treated as unidentified.

### app/xrpcode_app/connection/transports/ble_transport.py

- `class BleTransport(Transport)`
  - `__init__(self, address: str)`. `kind = "bluetooth"`, `interrupt_stops_program = False`.
  - `max_write_chunk = min(200, mtu - 3)` after connecting (bleak `client.mtu_size`). 200 before that.
  - `open()`: `BleakClient(address)` connect (10 s timeout), `start_notify(NUS["tx"], ...)`. Disconnect callback → close with `device_lost` (or `reset` during a stop).
  - `write()`: `write_gatt_char(NUS["rx"], piece, response=True)`, one piece at a time.
  - `send_stop_message()` and `reconnect(timeout_s=10.0)`: same behavior as in `webbluetooth.ts`.
  - `mtu: int` property, exposed so the UI can warn when `mtu < 203` (output may be lost, bug B1).

### app/xrpcode_app/connection/transports/wifi_transport.py

- `class WifiTransport(Transport)`
  - `__init__(self, ip: str, client_id: str, takeover: bool = False)`. `kind = "wifi"`, `max_write_chunk = 1024`, `interrupt_stops_program = True`.
  - Connects with the `websockets` client to `ws://<ip>/xrp/console?client=..&takeover=..`. Close-code mapping as in `robotpage.ts`; `4001` at open → `RobotBusyError`.
  - WebSocket ping every 5 s; no pong for 10 s → close with `device_lost`.
- `async fetch_status(ip: str, timeout_s: float = 1.0) -> dict | None`: `GET http://<ip>/xrp/status` with `httpx`; `None` on any error or invalid JSON.
- `async identify(ip: str) -> None`: `POST /xrp/identify`.

### app/xrpcode_app/connection/raw_repl.py

- `class RawRepl`: async version of `raw-repl.ts`, same protocol, timeouts and console forwarding. Methods: `on_console(cb)`, `async enter()`, `async exec(code, timeout_s=10.0) -> ExecResult`, `async exec_follow(code, on_output, timeout_s=None) -> ExecResult`, `async exit()`, `async interrupt()`.

### app/xrpcode_app/connection/snippets.py

- The same snippet constants and builder functions as `robot-snippets.ts`, in snake_case (`SNIPPET_INFO`, `snippet_list_dir(path)`, …). Path and string arguments are embedded with `json.dumps`.
- A test asserts the generated code equals the TypeScript output for the same inputs (see Tests).

### app/xrpcode_app/connection/session.py

- `class RobotSession`: same behavior as `ReplRobotSession` in `session.ts`, async. Constructor `RobotSession(transport: Transport, expected_id: str | None = None)`.
  - Methods: `info`, `refresh_info`, `exec`, `run(path, on_output)`, `stop`, `list_dir`, `read_file`, `write_file`, `rename`, `remove`, `mkdir`, `console_write`, `on_console`, `identify`, `scan_wifi`, `setup_wifi(ssid, password, name) -> str` (returns the IP), `set_name`, `on_close`, `close`.
  - `setup_wifi` calls `install_service(self)` from XRP local when needed.
  - `xpp_active`, `on_xpp`, `on_xpp_active`, `send_xpp(msg)`: as in TypeScript; console bytes pass through `XppFilter` (`console_filter.py`), messages use `xpp.py`.
  - Extra: `console_subscribers` support. Several `on_console` callbacks may be registered (one per browser window); all receive the same bytes.

### app/xrpcode_app/connection/store.py

- `class KnownRobotStore`
  - `__init__(self, path: Path | None = None)`. Default path: `platformdirs.user_data_dir("XRPCode", appauthor=False) / "robots.json"`.
  - `load() -> dict[str, KnownRobot]` (keyed by id). A missing file → `{}`; a corrupt file is renamed to `robots.json.bad` and `{}` is returned.
  - `upsert(robot: KnownRobot) -> None`, `remove(id: str) -> None`, `get(id) -> KnownRobot | None`, `by_short_id(short_id) -> list[KnownRobot]`.
  - Writes are atomic (temp file + `os.replace`).
- `@dataclass KnownRobot(id: str, short_id: str, name: str, model: str, last_ip: str | None, last_transport: str | None, last_seen: float, ble_address: str | None, wifi_ssid: str | None)`.

### app/xrpcode_app/connection/discovery.py

- `class Discovery`: produces availability per transport, without opening robot consoles (discovery must never interrupt a running program).
  - `__init__(self, store: KnownRobotStore, on_change: Callable[[], None])`.
  - `async start()` / `async stop()`: run the three loops below as asyncio tasks.
  - **USB loop** (every 1 s): `list_xrp_ports()`. Each port becomes `UsbSeen(device, robot_id | None)`, with `robot_id` = `serial_number` when it is 16 hex characters.
  - **Bluetooth loop**: `BleakScanner` scans 5 s every 15 s, plus continuously while the Connection Panel has subscribers (`set_active(True)`). Devices named `XRP-xxxxx` become `BleSeen(address, short_id, rssi)`. The scanner is not run while a Bluetooth connection is being opened.
  - **Wi-Fi loop** (every 5 s): for each known robot with `last_ip`, `fetch_status(last_ip)`.
    - If the reply's `id` equals the robot's id → `WifiSeen(ip, status)`.
    - If it fails 3 times in a row, try `http://<name>.local/xrp/status` once per minute; on success, update `last_ip`.
    - A robot connected over USB/Bluetooth reports its IP in `info()`; the manager stores it, so the loop can find it once it joins Wi-Fi.
  - `snapshot() -> DiscoverySnapshot` with `usb: list[UsbSeen]`, `ble: list[BleSeen]`, `wifi: dict[str, WifiSeen]`.
  - `set_active(active: bool) -> None`.
  - `on_change` is called whenever the snapshot changes.

### app/xrpcode_app/connection/manager.py

- `class ConnectionManager`
  - `__init__(self, store: KnownRobotStore, discovery: Discovery, client_id: str)`. `client_id` is the app's id, used for the Wi-Fi lease.
  - `summaries() -> list[RobotSummary]`: merges the discovery snapshot and the store.
    - USB entries with an id merge by id. Bluetooth entries merge by short id when exactly one known robot has that short id; otherwise they stay separate entries keyed `ble:<address>`. Wi-Fi entries merge by id.
    - `best` is the first available transport in `TRANSPORT_PRIORITY`.
  - `async connect(key: str, transport: str | None = None, takeover: bool = False) -> RobotSession`:
    - `transport=None` picks `best`. Opens the transport, then the session.
    - For USB/Bluetooth it calls `info()` (this enters the raw REPL, like the official IDE). For Wi-Fi it uses the status reply as the identity and does not call `info()` until needed.
    - Stores and updates the known robot (`last_ip` from `info().wifi.ip` when connected, `last_transport`, `ble_address`, `last_seen`).
    - If a session to the same robot already exists on another transport, the new transport is verified first, then the old one is closed (one active link). The `RobotSession` object given to callers stays the same: the manager keeps a stable `ManagedSession` wrapper whose inner session is replaced.
  - `async disconnect(robot_id: str) -> None`: closes the session and clears any pin.
  - `async switch(robot_id: str, transport: str | None) -> None`: `None` clears the pin. Otherwise it pins that transport and switches if it differs from the current one.
  - `session(robot_id: str) -> ManagedSession | None`.
  - **Automatic upgrade** (runs on every `on_change`): for each connected, not pinned robot, if a transport with higher priority than the current one becomes available for the same id, switch to it.
    - Never in the middle of a queued command: wait until the command queue is empty.
    - Allowed while a program is running only when the new and old transports both have `interrupt_stops_program` (USB ↔ Wi-Fi), because a Bluetooth stop would reset the robot.
    - A failed upgrade attempt is retried at most once per minute per robot.
  - **Downgrade on loss**: if the current transport closes with `device_lost` and another transport is available, connect to the next one in priority order (not pinned). If none is available, the state becomes `disconnected` and a `closed` event is sent.
  - `add_listener(cb: Callable[[ManagerEvent], None]) -> Callable[[], None]`: `ManagerEvent` is one of the `AppEvent` shapes.
- `class ManagedSession`: forwards every `RobotSession` method to the current inner session.
  - While a switch is in progress, calls wait for it (up to 15 s).
  - Console subscribers are moved to the new inner session.

### app/xrpcode_app/connection/api.py

- `build_router(manager: ConnectionManager) -> fastapi.APIRouter`, mounted by the app shell at `/api/connection`. JSON uses the camelCase field names of the TypeScript types. Errors return HTTP `409` (`busy`), `404` (unknown robot), `504` (`timeout`), `502` (other `ConnectionError`) with body `{"code", "message"}`.
  - `GET /robots` → `RobotSummary[]`.
  - `WS /events` → `AppEvent` JSON messages. The first message is `{"type": "robots", ...}`. While at least one client is subscribed, calls `discovery.set_active(True)`.
  - `POST /robots/{key}/connect` body `{"transport"?: kind, "takeover"?: bool}` → `RobotSummary`.
  - `POST /robots/{id}/disconnect` → `204`.
  - `POST /robots/{id}/switch` body `{"transport": kind | null}` → `RobotSummary`.
  - `GET /robots/{id}/info?refresh=0|1` → `RobotInfo`.
  - `POST /robots/{id}/exec` body `{"code", "timeoutMs"?}` → `ExecResult`.
  - `POST /robots/{id}/run` body `{"path"}` → `ExecResult` when the program ends. Output streams on the console socket.
  - `POST /robots/{id}/stop` → `204`.
  - `GET /robots/{id}/files?path=` → `DirEntry[]`. `GET /robots/{id}/file?path=` → raw bytes. `PUT /robots/{id}/file?path=` (raw body) → `204`. `POST /robots/{id}/rename` body `{"src", "dst"}`. `DELETE /robots/{id}/file?path=`. `POST /robots/{id}/mkdir` body `{"path"}`.
  - `POST /robots/{id}/identify` → `204`.
  - `GET /robots/{id}/wifi/networks` → `WifiNetwork[]`. `POST /robots/{id}/wifi/setup` body `{"ssid", "password", "name"}` → `{"ip"}`. `POST /robots/{id}/name` body `{"name"}` → `RobotInfo`.
  - `WS /robots/{id}/console`: binary frames. Server → client: console bytes, already filtered (all subscribers get the same bytes). Client → server: keystrokes (`console_write`).
    - Text frames (JSON): server → client `{"type": "xpp", "hex": "<encoded frame>"}` and `{"type": "xpp_active", "active": bool}`; client → server `{"type": "xpp", "hex": "<encoded frame>"}` (`send_xpp`). Frames are passed as hex of `encodeXpp` output, so both sides use the same codec.

## Tests

All tests run without hardware unless marked `hardware`. Hardware tests are skipped unless `XRP_HARDWARE=1` (Python) or `XRP_HARDWARE=1` with Vitest's `--project hardware`. They need a real XRP and are run manually.

### tests/app/connection/fake_robot.py and tests/web/connection/fake-robot.ts - `FakeRobot` - simulated device

- `FakeRobot(id="bd545c596a4d500a", files: dict[str, bytes] = {}, transport_kind="usb")` provides a `Transport` whose far end behaves like MicroPython:
  - It understands `\r\x03\x03`, `\x01`, `\x02`, `\x04`, the raw-REPL `OK` / stdout `\x04` / stderr `\x04` / `>` framing, and the snippets in `snippets.py` (matched by template, not by running Python).
  - Supports a "program running" state that prints a line every 10 ms until it is interrupted (USB: `0x03`; Wi-Fi: the text frame `"I"`; a `0x03` inside Wi-Fi binary frames does **not** interrupt it), optionally after first emitting XPP frames (PROGRAM_START, VAR_DEF) and ignoring the first `0x03` like the official `puppet.py`, or until the Bluetooth stop message arrives (then it closes with `reset`).
  - For Bluetooth, truncates each 200-byte output chunk to `mtu - 3` bytes, to reproduce bug B1.
- It is shared by the session, manager and API tests.

### tests/app/connection/test_identity.py and tests/web/connection/identity.test.ts

- `short_id_from_id("bd545c596a4d500a") == "d500a"` (the slice `[11:16]`); rejects non-hex and wrong lengths.
- Name validation: accepts `"a"`, `"alice-bot"`, 24 characters; rejects `""`, `"-a"`, `"a-"`, `"Alice"`, 25 characters, `"a_b"`.
- `normalize_name("  Alice's Bot!! ") == "alice-s-bot"`.
- `parse_slug(format_slug(n, s)) == (n, s)` for names containing `-`. `parse_slug("alice")` is `None`. `parse_slug("alice-zzzzz")` is `None` (not hex).
- `resolveSlug` ordering: same short id, the name match first, then the newest. Name-only `"alice"` returns all robots named `alice`. `"my-bot-abcde"` with no robot of short id `abcde` falls back to the name `my-bot-abcde`.
- `short_id_from_ble_name("XRP-0c85e") == "0c85e"`; `"XRP-0c85"` and `"Foo-0c85e"` give `None`.

### tests/app/connection/test_raw_repl.py and tests/web/connection/raw-repl.test.ts

- `enter()` against `FakeRobot` succeeds. It retries once when the first banner is missing and throws `ReplProtocolError` after two misses.
- `exec("print(1)")` returns `stdout == "1\r\n"`, `stderr == ""`. Code that raises returns the traceback in `stderr`.
- `exec` splits writes by `max_write_chunk`. The fake asserts no write exceeds it.
- `exec_follow` delivers output incrementally: at least 2 `on_output` calls for a program printing 3 lines 50 ms apart.
- Bytes received outside commands go to `on_console`; bytes inside commands do not.
- Timeouts raise `TimeoutError` / `RobotTimeoutError`.

### tests/app/connection/test_session.py and tests/web/connection/session.test.ts

- `info()` parses the snippet JSON. A mismatching `expected_id` closes the transport and raises `RobotMismatchError`.
- Commands are serialized: two concurrent `list_dir` calls produce two separate enter/exec/exit sequences, in order.
- While `run()` is active, `list_dir` raises `RobotBusyError`. `console_write` still works.
- `stop()` on USB/Wi-Fi: `run()` resolves within 3 s, and `SNIPPET_RESET_BOT` is executed afterwards.
- `stop()` on Bluetooth: sends exactly the 11-byte stop message, calls `reconnect()`, and `run()` resolves with `stderr == "stopped (robot reset)"`.
- `write_file` round trip (`write_file` then `read_file`) for 0 bytes, 1 byte and 10 kB, on USB and Bluetooth chunk sizes. The data first goes to `path + ".tmp"` and is renamed. An interrupted upload (transport closed mid-way) leaves `path` unchanged.
- Bluetooth snippet outputs stay under 160 characters per line for `SNIPPET_INFO`, `SNIPPET_SCAN_WIFI` (12 networks with 32-character SSIDs, one per line) and `snippetReadFileChunk`.
- `setup_wifi` calls `install_service` only when `svc` is missing or outdated. A failed `snippetTestWifi` raises `wifi_failed` and does **not** write the config.

### tests/app/connection/test_console_filter.py and tests/web/connection/console-filter.test.ts

- `XppFilter`: a frame between console text is removed and decoded; frames split at every byte position are still found; console text containing `0xAA` alone, `AA 55` followed by an invalid frame, or binary that never completes (300 bytes / 200 ms) comes out unchanged and in order; `flush` releases held bytes.
- Session: `sendXpp` is a no-op before PROGRAM_START; over USB and Wi-Fi the frame is written into the console stream (binary); over Bluetooth to `XPP.rx`; ten `var_update` calls within 50 ms produce at most two frames, the last with the latest value per id; `run()` ending fires `onXppActive(false)`. Over Wi-Fi `stop()` sends the text frame `"I"`, never a `0x03` byte; over USB it retries `\r\x03` up to 3 times.

### tests/app/connection/test_xpp.py and tests/web/connection/xpp.test.ts

- Every message type round-trips through `encodeXpp` / `decodeXppPayload`; ints, floats and bools use the little-endian layouts; a `var_update` with 60 values becomes two frames.
- Frames match bytes produced by the official `puppet.py` `_pack_message` for the same messages (fixture bytes generated once from the official code and committed, with the XRPLib version noted).
- `XPP_STANDARD_IDS` equals `_STANDARD_VAR_IDS` parsed from the official `puppet.py` source when the `XRP_MicroPython` checkout is present (skipped otherwise).

### tests/web/connection/webbluetooth.test.ts

- With a mocked `BluetoothDevice`, two notifications arriving before the reader runs are delivered as two correct `Uint8Array`s (regression test for legacy bug B6).
- Writes are never concurrent: a mock `writeValueWithResponse` that resolves after 20 ms sees calls strictly one after another.
- The stop message is built from two string parts. The source file does not contain the full 11-character marker literally (checked by reading the file in the test).

### tests/web/connection/robotpage.test.ts

- A mock WebSocket closing with `4001` right after open makes `open()` reject with `RobotBusyError`. A close with `4002` later fires `onClose` with `taken_over`.
- `getBrowserClientId` returns the same id twice and stores it in the given `Storage`.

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
- `AppRobotSession` maps HTTP `409` to `RobotBusyError` and `504` to `TimeoutError`.
- `subscribe` reconnects after the socket drops (mock WebSocket).

### tests/web/connection/manager.test.ts

- `list()` merges granted Bluetooth devices with remembered robots by short id.
- `connect` to a robot that already has a session on another transport closes the old session only after the new `info()` matches. On mismatch, it keeps the old one.
- `openRobotPage("10.49.242.25")` navigates to `http://10.49.242.25/`; `openRobotPage("Alice Bot")` → `http://alice-bot.local/`. Recent list is capped at 10 entries, most recent first.

### tests/web/connection/components.test.tsx (React Testing Library)

- `AppGate`: renders children directly in app mode, robot-page mode, unsupported devices and when skipped. "Continue without the app" stores the skip flag.
- `ConnectionPanel`: a robot available over USB and Bluetooth appears only in the USB row; an offline remembered robot appears greyed in its last row. In browser mode on iPhone, no Search buttons are shown, only the Wi-Fi field.
- `ConnectionTab`: unavailable transports are disabled with a reason. In browser mode, the Wi-Fi button reads "Open robot page".
- `WifiSetupDialog`: an invalid name disables Save; a `wifi_failed` error shows the explanation text.

### tests/web/connection/setup.test.ts and tests/app/connection/test_bootsel.py

- `boardIdFor` for the three official model strings; `isVersionNewer` cases (`2026.10.1` vs `2.2.3`, `2.1.4` vs `2.1.4`).
- With a fixture `boards/` tree (two XRPLib releases, one board): `checkUpdates` reports `needed` correctly; `installLibrary` on `FakeRobot` deletes only the manifest's library folders, writes every entry and `version.py`, leaves `/lib/xrpcode/config.json` and a user file untouched, then restarts.
- `checkPower` maps raw ADC values to `ok` / `switch_off` / `battery_low` per transport.
- `fetch-xrp-firmware.mjs` with a mocked GitHub API writes `boards/` and `RELEASE`; `gen-firmware-manifests.mjs` output matches XRPWeb's for the same tree.
- `find_bootsel_drive` finds a temp folder with `INFO_UF2.TXT`; `copy_uf2` writes `firmware.uf2`.

### tests/app/connection/test_store.py

- Round trip `upsert` → `load` in `tmp_path`. A corrupt file is renamed to `.bad` and `load()` returns `{}`. Writes are atomic (`os.replace` is used; checked by monkeypatching).

### tests/app/connection/test_discovery.py

- With monkeypatched `list_xrp_ports`, `BleakScanner` and `fetch_status`:
  - A USB port with a 16-hex serial gets that id; a port with `None` stays unidentified.
  - A Bluetooth name `XRP-0c85e` gives short id `0c85e`.
  - A Wi-Fi status whose id differs from the known robot is ignored.
  - After 3 failed probes, the `.local` fallback is tried.
  - `on_change` fires only when the snapshot changes.
- Discovery never opens a transport (asserted: no `SerialTransport`, `BleTransport` or `WifiTransport` is constructed).

### tests/app/connection/test_manager.py

- Merge rules: USB, Wi-Fi and Bluetooth seen for the same robot → one summary with `best == "usb"`. Two known robots sharing a short id → the Bluetooth entry stays separate.
- Auto-upgrade: connected over Bluetooth with no program running, then Wi-Fi appears → switches to Wi-Fi; the `ManagedSession` object is unchanged and console subscribers keep receiving output.
- No auto-upgrade while pinned, during a queued command (it waits until the queue is empty), or Bluetooth → Wi-Fi while a program runs.
- Downgrade on loss: USB unplugged while Wi-Fi is available → reconnects over Wi-Fi. Nothing available → `closed` event.
- A Wi-Fi connect refused with `busy` raises `RobotBusyError`; `takeover=True` succeeds.

### tests/app/connection/test_api.py

- FastAPI `TestClient` with a manager backed by `FakeRobot`s:
  - Every route returns the documented JSON shape with camelCase keys.
  - Errors map to `409`, `404`, `504` and `502`.
  - Two console WebSocket clients for the same robot both receive the same output bytes.
  - `/events` first sends a `robots` message.

### tests/app/connection/test_snippets_parity.py

- Generates every snippet with the same inputs in Python and TypeScript (the test runs a small Node script that imports `robot-snippets.ts` with `tsx`) and asserts identical strings.

### tests/app/connection/test_hardware.py (marked `hardware`)

- `test_usb_serial_matches_unique_id`: `list_xrp_ports()[0].serial_number == info().id`.
- USB: `info`, file round trip of 10 kB, `run` of a 3-line program with streamed output, and `stop` of `while True: pass` within 1 s, followed by the motor reset.
- Bluetooth: `info` and `exec("print('x'*150)")` returns all 150 characters; the measured `mtu` is logged.
- Wi-Fi (needs the XRP local service installed): `fetch_status`, console connect, `stop` of a busy loop within 1 s, `busy` refusal for a second client id, `takeover`.
