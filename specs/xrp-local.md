# XRP local

Code that runs **on the robot** (MicroPython) and is uploaded by XRPCode, plus the TypeScript helpers (shared by the website and, through its app-backed sessions, the local app) that install it and configure it: service install, the robot config file, Wi-Fi scan / setup and rename.

The module provides:

- **Robot Wi-Fi service**: joins the configured Wi-Fi network at boot and serves the "Robot Wi-Fi service protocol" defined in `specs/connection.md` (status, identify, console WebSocket with a controller lease, bootstrap page).
- **Bluetooth import shim** (Wi-Fi mode only): keeps the official XRPLib from starting the Bluetooth console on top of the Wi-Fi console. Control Panel data uses the official XPP protocol (`XRPLib/puppet.py`, XRPLib ≥ 2.2.1) in its `USB_STDIO` mode, which works over the Wi-Fi console unchanged (verified on the robot, see `specs/connection.md` → "XPP data channel"). This module adds no gamepad or data code.
- **Run state**: tells the service whether user code is running, so the Wi-Fi interrupt message stops it.
- **Installer and config helpers** (`web/src/xrp-local/`): `installServiceFiles`, `readConfig` / `writeConfig` / `setName`, `scanWifi` / `setupWifi`. All run over any `RobotSession` (USB, Bluetooth or Wi-Fi, browser or app-backed), so there is one implementation and no installer in the app (decision 2026-11-20, issue #26).

Out of scope: the client side of the protocol (Connection), the UI bundle served to phones (issue #5), the Control Panel layout file format (Control Panel), the Digital Twin file formats (Digital Twin; its robot files are `/lib/xrpcode/twin.json` and `/lib/xrpcode/model.glb`).

Background measurements this design relies on are in `docs/xrpcode-official-issues/wifi-and-firmware.md` (W1–W4, O1) and `bluetooth.md` (B1–B6).

## Relevant code

Robot (MicroPython, under `robot/`; the tree mirrors the robot filesystem):

- `robot/boot.py` (installed as `/boot.py`; tiny, crash-proof hook)
- `robot/lib/xrpcode/__init__.py` (package marker, `__version__`)
- `robot/lib/xrpcode/VERSION` (one line, `SERVICE_VERSION`)
- `robot/lib/xrpcode/start.py` (boot sequence)
- `robot/lib/xrpcode/config.py` (reads `/lib/xrpcode/config.json`)
- `robot/lib/xrpcode/netup.py` (Wi-Fi join, hostname, power saving)
- `robot/lib/xrpcode/httpd.py` (non-blocking HTTP server on socket callbacks)
- `robot/lib/xrpcode/httpparse.py` (pure HTTP request parsing; CPython-testable)
- `robot/lib/xrpcode/ws.py` (pure WebSocket handshake and framing; CPython-testable)
- `robot/lib/xrpcode/console.py` (`WsConsole`: the `os.dupterm` stream backed by the console WebSocket)
- `robot/lib/xrpcode/lease.py` (pure controller lease logic; CPython-testable)
- `robot/lib/xrpcode/runstate.py` (is user code running?)
- `robot/lib/xrpcode/bleshim.py` (`ble.blerepl` stand-in for Wi-Fi mode)
- `robot/lib/xrpcode/identify.py` (LED blink)
- `robot/lib/xrpcode/page.py` (bootstrap HTML for `GET /`)

Website helpers (TypeScript):

- `web/src/xrp-local/service-files.ts` (generated, not committed: robot file contents as strings)
- `web/src/xrp-local/install.ts` (`installServiceFiles`, `uninstallServiceFiles`, `SERVICE_VERSION`)
- `web/src/xrp-local/robot-config.ts` (`RobotConfig`, `readConfig`, `writeConfig`, `setName`)
- `web/src/xrp-local/wifi.ts` (`WifiNetwork`, `SNIPPET_SCAN_WIFI`, `snippetTestWifi`, `scanWifi`, `setupWifi`)
- `web/src/xrp-local/launcher.ts` (`MAIN_LAUNCHER`, `ensureStartLauncher`: the fixed `/main.py` boot launcher and the start file, issue #156)
- `web/src/xrp-local/index.ts` (re-exports)
- `web/scripts/gen-service-files.mjs` (generates `service-files.ts` from `robot/`; run by Site's `prepare.mjs`)
- `web/scripts/bump-service-version.mjs` (updates `robot/lib/xrpcode/VERSION` and `robot/SERVICE_HASH`)
- `web/scripts/robot-files.mjs` (shared by both scripts: lists the files under `robot/`, computes the hash)

Tests:

- `tests/robot/*.py` (pytest on CPython for the pure robot modules, with stubs in `tests/robot/stubs/`; the only Python tests in the repo)
- `tests/web/xrp-local/*.test.ts`
- `tests/hardware/xrp-local.test.ts` (Vitest `hardware` project)

## Imports

- `RobotSession` (`info`, `refreshInfo`, `exec`, `listDir`, `readFile`, `writeFile`, `mkdir`, `remove`, `rename`), `RobotError`, `isValidName` from Connection (`@xrpcode/core`).
- The robot Wi-Fi service protocol and the interrupt text frame (`specs/connection.md` → "Robot Wi-Fi service protocol") from Connection. This module implements the robot side of them.
- Hardware tests: `SerialTransport`, `listXrpPorts` from Connection (`app/src/connection/transports/serial.ts`) and `ReplRobotSession` from Connection (`@xrpcode/core`).
- Used by: Coding Panel (`ensureStartLauncher`, `START_PATHS`, issue #156). Connection's `WifiSetupDialog`, `ConnectionTab`, `WirelessModeCard` and `FirstConnectDialogs` (`setupWifi`, `scanWifi`, `setName`, `readConfig`, `wirelessMode`, `setWifiEnabled`). The Control Panel and Digital Twin only read/write files on the robot; they import nothing from here.

## Implementations

### Rules for all robot code

- **Minimal robot rule** (project-wide): the robot has little compute and a slow link (Bluetooth ~6 KB/s, Wi-Fi ~290 KB/s). Put as little work on the robot and as little traffic between robot and browser as possible:
  - The robot only serves raw bytes and tiny JSON; all parsing, rendering, diffing, merging and formatting happens in the browser or the local app.
  - No periodic pushes from the robot. Clients poll `GET /xrp/status` (≤ 512 bytes) at most every 5 s; nothing else is polled.
  - Large or derived data (3D models, thumbnails, docs, file caches) never lives on the robot; it stays in the app or browser storage keyed by robot id.
  - Timers run only while needed (e.g. `httpd`'s flush timer only while some output is queued, `identify`'s blink timer only for 3 s).
- MicroPython 1.25+ on RP2350 (SparkFun XRP) and RP2040 (beta XRP, Pico W). Only `network`, `socket`, `select`, `machine`, `micropython`, `os`, `sys`, `json`, `time`, `binascii`, `hashlib`, `struct` are used. No `asyncio`, no `_thread` (W1: sockets on the second core hang the board).
- Everything network-related runs on core 0 through **socket callbacks**: `sock.setsockopt(socket.SOL_SOCKET, 20, handler)` (the `SO_REGISTER_HANDLER` option used by MicroPython's WebREPL). MicroPython runs these handlers as scheduled callbacks between bytecodes of the running program, so the service answers while user code runs (including `time.sleep` and busy loops). Handlers must be short and never block: all sockets are non-blocking (`setblocking(False)`), and every handler catches all exceptions (an uncaught exception in a scheduled callback would be raised inside the user's program).
- Writes always loop on partial `write()` results (W3). Outgoing data is queued and sent from the handlers; see `httpd.py`.
- Memory budget: the service must use < 40 KB of heap when idle (checked by the hardware test with `gc.mem_free()` before/after start).
- Pure modules (`httpparse`, `ws`, `lease`) import nothing robot-specific, so they run unchanged on CPython for tests.
- MicroPython `bytearray` does not support `del buf[:n]` (verified on the robot); queues (`Conn.tx`, console buffers) are `bytes` and are trimmed with `buf = buf[n:]`.
- Constants (in `start.py`): `HTTP_PORT = 80`, `BOOT_WIFI_WAIT_MS = 8000`, `MAX_HTTP_CLIENTS = 3`, `CONSOLE_TX_BUF = 8192`, `IDLE_POLL_MS = 60`.

### robot/boot.py

Installed as `/boot.py`. Runs on every hard and soft reset, before `main.py` (MicroPython rp2 runs `boot.py` after every reset and `main.py` only in friendly-REPL mode).

```python
# xrpcode-boot v1  (marker line; the installer looks for "xrpcode-boot")
try:
    import os
    if "user_boot.py" in os.listdir("/lib/xrpcode"):
        exec(open("/lib/xrpcode/user_boot.py").read())
except Exception as e:
    pass
try:
    import xrpcode.start
    xrpcode.start.start()
except Exception as e:
    try:
        with open("/lib/xrpcode/boot_error.txt", "w") as f:
            f.write(repr(e))
    except Exception:
        pass
```

- A broken or missing service must never stop the robot from booting: every step is inside `try`.
- `user_boot.py` is a `/boot.py` that existed before installation (see the installer); it runs first, unchanged.
- Holding the robot's **BOOTSEL/user button is not used**. A user who needs to skip the service deletes `/boot.py` over USB (the official IDE can do this).

### robot/lib/xrpcode/config.py

- `load() -> dict`: reads `/lib/xrpcode/config.json` (format in "Config file" below). Missing or invalid file → `{"version": 1, "name": None, "wifi": None, "bluetooth_when_wifi": False}`. Unknown keys are kept.
- `robot_id() -> str`: `binascii.hexlify(machine.unique_id()).decode()`. `short_id() -> str`: `robot_id()[11:16]`.
- `name(cfg) -> str`: `cfg["name"]` or `"xrp-" + short_id()`.

### robot/lib/xrpcode/start.py

- `start() -> None`, called by `/boot.py`:
  1. `cfg = config.load()`. Writes nothing.
  2. If `cfg["wifi"]` is `None`, has no `ssid`, or has `"enabled": false` (issue #89: Wi-Fi turned off from the Connection tab, network kept): return (the official `main.py` starts Bluetooth as usual). Wi-Fi stays off (Wi-Fi slows Bluetooth, B3).
  3. `ok = netup.join(cfg, BOOT_WIFI_WAIT_MS)`.
  4. If not `ok`: turn Wi-Fi off (`wlan.active(False)`), write `/lib/xrpcode/last_wifi_error.txt` (`{"status": <wlan.status()>, "ssid": ...}`), return. The official `main.py` then starts the Bluetooth REPL as usual.
  5. If `ok` and `cfg["bluetooth_when_wifi"]` is false (the default):
     - `console.install()`: creates the `WsConsole` and attaches it with `os.dupterm(stream, 0)`. Because slot 0 is now taken, the official `main.py` does not start the Bluetooth REPL (it only imports `ble.blerepl` when `os.dupterm(None, 0)` returns `None`; this must be confirmed by `test_main_py_skips_ble` in the hardware tests for the current official `main.py`).
     - `bleshim.install()` (see `bleshim.py`). Without it, the first `import ble.blerepl` (done by `XRPLib/puppet.py` when a program uses the gamepad) would run the official `background_task()`, which calls `os.dupterm(stream, 0)` and takes the console away from Wi-Fi.
  6. If `ok` and `bluetooth_when_wifi` is true: nothing more (the official `main.py` starts Bluetooth); the console WebSocket is then refused with close code `4003` (`bluetooth_console`), because the only dupterm slot belongs to Bluetooth. Status and identify still work.
  7. `runstate.install()`, `httpd.start(HTTP_PORT, routes)`.
- `routes`: `GET /` → `page.html()`, `GET /xrp/status` → `status()`, `POST /xrp/identify` → `identify.blink(3000)` then `204`, `GET /xrp/console` with `Upgrade: websocket` → `console.accept(conn, query)`. Anything else → `404`. `OPTIONS` on any `/xrp/*` path → `204` with the CORS headers below.
- All `/xrp/*` responses carry `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`, so the website and the local app can read them.
- `status() -> dict`: exactly the JSON of `GET /xrp/status` in `specs/connection.md`:
  - `model`: `sys.implementation._machine`; `firmware`: same rule as Connection's `SNIPPET_INFO`; `xrplib`: the text between the first pair of quotes in `/lib/XRPLib/version.py`, read as a file (never imported, so the library is not loaded), or `null` if missing (read once at start, cached).
  - `wifi.rssi`: `wlan.status("rssi")`; `controller`: `lease.current()` (includes `transport`, #131); `running`: `runstate.running()`; `uptime_ms`: `time.ticks_ms()` at the time of the reply (wraps after ~12 days; acceptable).
  - Serialized with `json.dumps`, ≤ 512 bytes.

### robot/lib/xrpcode/netup.py

- `join(cfg, wait_ms) -> bool`:
  1. `network.hostname(cfg_name)` **before** activating the interface (best-effort mDNS name `<name>.local`; ignore errors on firmwares without it).
  2. `wlan = network.WLAN(network.STA_IF)`. If already connected to `cfg["wifi"]["ssid"]` (soft reset), skip to step 4.
  3. `wlan.active(True)`, `wlan.connect(ssid, password or None)`. Poll `wlan.isconnected()` every 100 ms until `wait_ms` passes. Joining RedRover took 0.8 s in tests.
  4. `wlan.config(pm=0xa11140)` (`PM_NONE`; W4: power saving adds ~70 ms latency). Return `True`.
- `wlan() -> network.WLAN` (module-level singleton).
- Reconnect: a 10 s `machine.Timer` checks `isconnected()`; after loss it calls `wlan.connect` again (non-blocking, never waits). The console socket is closed by `httpd` when the link drops (its writes fail).

### robot/lib/xrpcode/httpparse.py (pure)

- `class RequestParser`: incremental parser. `feed(data: bytes) -> Request | None`; returns a `Request` once the header block (`\r\n\r\n`) and `Content-Length` body are complete. Raises `BadRequest` on a header block > 2048 bytes, a body > 1024 bytes, or a malformed request line.
- `Request(method: str, path: str, query: dict[str, str], headers: dict[str, str] (lowercase keys), body: bytes)`. `query` is URL-decoded (`%XX` and `+`).
- `response(status: int, headers: dict, body: bytes) -> bytes`: HTTP/1.1 response with `Content-Length` and `Connection: close`.

### robot/lib/xrpcode/ws.py (pure)

RFC 6455 server side, only what the console needs.

- `accept_key(client_key: str) -> str`: base64(SHA-1(key + `"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"`)).
- `handshake_response(req) -> bytes`: `101 Switching Protocols`. Raises `BadRequest` if `Upgrade`/`Sec-WebSocket-Key`/version 13 are missing.
- `class FrameParser`: `feed(data) -> list[Frame]`. Accepts masked client frames with payload ≤ 4096 bytes (larger → `ProtocolError`, close 1009). Handles fragmentation only for continuation of binary/text frames. `Frame(opcode: int, payload: bytes)`.
- `encode(opcode: int, payload: bytes) -> bytes`: unmasked server frame. `close_frame(code: int, reason: str) -> bytes`.
- Opcodes: `BINARY = 2`, `TEXT = 1`, `CLOSE = 8`, `PING = 9`, `PONG = 10`. Pings are answered with pongs by the caller.

### robot/lib/xrpcode/httpd.py

- `start(port, routes) -> None`: creates a listening socket (`SO_REUSEADDR`, `listen(2)`, non-blocking) and registers an accept handler.
- Accept handler: accepts every pending connection; if `MAX_HTTP_CLIENTS` are already open, the oldest non-WebSocket connection is closed. Each connection gets a `Conn` with its own `RequestParser` and a receive handler. The handler is also called once right after the accept: a request that arrived before `SO_REGISTER_HANDLER` was set triggers no callback (#203).
- `class Conn`: `sock`, `tx: bytearray` queue, `send(data)` appends and calls `flush()`, `flush()` writes as much as the socket accepts (looping on partial writes, W3), `close()`. A connection whose `tx` cannot drain for 5 s is closed.
  - The receive handler reads until nothing is left (at most 4 × 1024 bytes per call). While a plain HTTP connection waits for its request, the 20 ms timer polls it too, so a missed callback costs 20 ms instead of the 3 s timeout.
  - Pending `tx` is flushed from the receive handler and from a 20 ms `machine.Timer` that runs only while some `Conn.tx` is non-empty or a plain HTTP connection is open.
- A plain HTTP connection is closed after its response is fully sent, or after 3 s without a complete request.
- A WebSocket connection is handed to `console.accept` and stays open.

### robot/lib/xrpcode/lease.py (pure)

- `class Lease`: at most one controller client id, on any transport (robot-wide, #131).
  - `request(client_id: str, takeover: bool, now_ms: int, transport: str = "wifi") -> "granted" | "replaced_same" | "taken_over" | "busy"`:
    - no holder → `granted`; same id → `replaced_same` (the holder's transport is updated; for Wi-Fi the caller closes the old socket without `4002`); other id with `takeover` → `taken_over`; else `busy`. On `granted` / `replaced_same` / `taken_over` the holder becomes `(client_id, transport, now_ms)`.
  - `previous_transport` (attribute): the holder's transport just before the last `request` that returned `taken_over` (so the caller knows whether a Wi-Fi socket must be closed).
  - `release(client_id)`: clears the holder if it matches.
  - `current(now_ms) -> {"client_id", "since_ms", "transport"} | None` (`since_ms` = milliseconds since granted).
- `client_id` must be 1–64 characters of `[0-9a-zA-Z_-]`; otherwise the console closes with `1008`.

### robot/lib/xrpcode/console.py

- `class WsConsole` (`io.IOBase` subclass, used with `os.dupterm`):
  - `readinto(buf) -> int | None`: copies bytes from the receive buffer (filled from binary frames); returns `None` when empty (non-blocking, as dupterm expects). **A call that finds the buffer empty records `runstate.note_idle_read()`**: measured on the robot (2026-11-20), the waiting REPL calls `readinto` on the slot-0 stream about 32 000 times per second, while a running program (even in `time.sleep`) calls it never.
  - `write(buf) -> int`: called by the REPL for every output byte. Appends to the console connection's `tx` (up to `CONSOLE_TX_BUF`). When no client is attached, output is dropped. When the buffer is full, it waits up to 1 s, flushing the socket directly, then drops the oldest bytes and appends `"\r\n[output dropped]\r\n"` once. So `print` in a tight loop slows the program down instead of using unbounded memory.
  - `ioctl(op, arg)`: `MP_STREAM_POLL` (3) returns readable when the receive buffer is non-empty, and always writable. Polls are **not** counted as idle: the REPL never polls (measured), but XPP's 20 ms `select.poll` timer does while a program runs. XPP reads only when data is waiting, so its reads never find the buffer empty.
- `install()`: creates the singleton and calls `os.dupterm(stream, 0)`.
- The module owns the robot-wide `Lease` singleton (#131), so REPL snippets reach the same lease as the Wi-Fi console (`from xrpcode import console` returns the module the service already imported; without the service running, the module still works with a fresh lease).
- `announce(transport, client_id)` (#131): `sys.stdout.write("\x1b]xrp;lease;%s;%s\x07" % (transport, client_id))`; all exceptions caught. Output reaches USB and the attached wireless console.
- `claim(client_id, transport, takeover) -> str` (#131, called by the client's `SNIPPET_LEASE_CLAIM` over USB/Bluetooth): an invalid id (see `lease.py`) → `'{"r":"busy","t":null}'`. Otherwise `lease.request(client_id, bool(takeover), now, transport)`; on `taken_over`: if `previous_transport == "wifi"`, closes the attached socket with `4002` / `taken_over` and detaches it (without releasing the new holder's lease), then `announce(transport, client_id)`. Returns `json.dumps({"r": result, "t": holder_transport})`, where `holder_transport` is the holder's transport after the call (the other holder's on `busy`).
- `release(client_id)` (#131): releases the lease only when `client_id` holds it over USB or Bluetooth (a Wi-Fi lease is released by its socket).
- `accept(conn, query)`:
  - If dupterm slot 0 is not ours (Bluetooth mode): handshake, then close with `4003` / `bluetooth_console`.
  - `lease.request(query["client"], query.get("takeover") == "1", now, "wifi")` (`busy` also when a USB/Bluetooth client holds the lease, #131):
    - `busy` → handshake, then close with `4001` / `busy` (the client then shows "Controlled by another device").
    - `taken_over` → close the old socket with `4002` / `taken_over` when the previous holder was on Wi-Fi, attach the new one, then `announce("wifi", client)` (#131).
    - `replaced_same` → close the old socket with `1000`, attach the new one.
    - `granted` → attach.
  - Frames from the attached socket:
    - **Binary**: console input bytes, all appended to the receive buffer unchanged (including `0x03`: it may be XPP data; the REPL and `kbd_intr` handle real Ctrl-C bytes when they read them).
    - **Text** `"I"`: `runstate.interrupt()`. Other text → ignored.
    - **Ping** → pong. **Close** → release the lease, detach.
  - Detach or a socket error releases the lease only if the detached socket's client still holds it over Wi-Fi (a takeover by USB/Bluetooth has already moved it). Output is then dropped until the next client.

### robot/lib/xrpcode/runstate.py

Decides whether user code is running, without hooks in user programs.

- The REPL waits for input by reading its streams (`WsConsole.readinto` on an empty buffer); while user code runs (including `time.sleep`), nothing does.
- `note_idle_read()`: stores `time.ticks_ms()`.
- `running() -> bool`: `ticks_diff(now, last_idle_read) > IDLE_POLL_MS`, and at least one idle read has happened since boot. A program blocked in `input()` counts as not running (it reads like the REPL). Before the first poll (the official `main.py` may be running `/law.py`, O1), returns `True`.
- `interrupt()`: called for the `"I"` text frame from the Wi-Fi console.
  - If `running()`:
    1. If `"XRPLib.puppet"` is in `sys.modules` and its `Puppet._DEFAULT_PUPPET_INSTANCE` exists, call its `stop()` (inside `try`). This ends XPP stdin polling and turns Ctrl-C back on (`kbd_intr(3)`), so the console works right after the program ends.
    2. `micropython.schedule(_raise_kbd, None)` once, where `_raise_kbd` raises `KeyboardInterrupt` (an exception raised in a scheduled callback propagates into the interrupted program). Further `"I"` frames within 100 ms are ignored. Tested to stop busy loops, sleeps and XRPLib motor loops in 15–150 ms.
  - Else: a `0x03` byte is put into the receive buffer (the REPL or `input()` handles it as Ctrl-C).
- `install()`: nothing to set up beyond module state; exists so `start.py` documents the order.
- Limitation: only meaningful in Wi-Fi console mode (when `WsConsole` is the dupterm stream). In Bluetooth mode `running` is reported as `null`.

### robot/lib/xrpcode/bleshim.py

- `install() -> None` (Wi-Fi mode only): if `"ble.blerepl"` is not yet in `sys.modules`, creates a module object `shim` with `shim.uart = _NoBle()` and sets `sys.modules["ble.blerepl"] = shim` (and `sys.modules["ble"]` if missing).
- `class _NoBle`: `_connections = ()` (so `Puppet` in `AUTO` mode selects `USB_STDIO`, i.e. our console), `set_data_callback(cb)` and `write_data(data)` do nothing, `is_connected() -> False`.
- The official `main.py` imports `ble.blerepl` only when dupterm slot 0 is empty, which it is not in Wi-Fi mode; the shim covers every other importer. Confirmed by `test_main_py_skips_ble` and `test_gamepad_over_wifi`.

### robot/lib/xrpcode/identify.py

- `blink(ms=3000)`: toggles `machine.Pin("LED", Pin.OUT)` every 250 ms with a `machine.Timer`, then restores the previous LED state. Returns at once.

### robot/lib/xrpcode/page.py

- `html() -> bytes`: a ≤ 2 KB page that:
  - Sets `window.__XRP_ROBOT__ = {"robotPageVersion": 1}` (exactly the shape in `specs/connection.md`; the bundle uses the fixed paths `/xrp/status` and `/xrp/console` on `location.host`).
  - Loads `https://xrpcode.cornellcuprobotics.com/robot-page/v1/robot-page.css` (`<link rel="stylesheet">`) and `robot-page.js` as `<script type="module" crossorigin src=...>` (the bundle is an ES module; the site sends `Access-Control-Allow-Origin: *` for it; an http page may load https resources).
  - If the script fails to load within 8 s, shows: robot name, IP, and "This page needs internet access to load XRPCode. Connect your phone to a network with internet, or use a laptop with the XRPCode app." (offline bundle: issue #5).
  - Name and short id are inserted server-side, HTML-escaped.

### Config file (`/lib/xrpcode/config.json`)

Defined here; written only by `robot-config.ts`, read by `config.py` at boot. The official library update does not touch `/lib/xrpcode/`.

```json
{"version": 1, "name": "xrp-0c85e", "wifi": {"ssid": "RedRover", "password": ""}, "bluetooth_when_wifi": false}
```

- `name`: the robot name (rules in `specs/connection.md` → "Name"), or `null` for the default `xrp-<short id>`.
- `wifi`: `null` (no network saved) or `{ssid, password, enabled?}` (`""` password for open networks). `enabled` (issue #89) is optional and defaults to `true`; `false` keeps the saved network but the robot does not join it at boot, so Bluetooth starts ("Turn off Wi-Fi" in the Connection tab).
- `bluetooth_when_wifi: false` means: when the robot joins Wi-Fi at boot, the Bluetooth console is not started, so the robot is not listed under Bluetooth. If Wi-Fi does not connect at boot, Bluetooth starts as usual.
- Unknown keys are kept by every reader and writer.

### Robot filesystem layout

| Path | Owner | Notes |
|---|---|---|
| `/boot.py` | XRP local | hook, see above |
| `/main.py` | XRP local (`launcher.ts`, #156) | fixed boot launcher that runs the start file; written by `ensureStartLauncher`, never by Run |
| `/start.py` or `/start.blocks` | user | the **start file**: the program the robot runs when it turns on (#156) |
| `/lib/xrpcode/*.py`, `VERSION` | XRP local | replaced on install/update |
| `/lib/xrpcode/config.json` | XRP local (`robot-config.ts` writes, `config.py` reads) | kept on update |
| `/lib/xrpcode/user_boot.py` | user's former `/boot.py` | kept on update |
| `/lib/xrpcode/boot_error.txt`, `last_wifi_error.txt` | XRP local | diagnostics |
| `/lib/xrpcode/twin.json` | Digital Twin | small (≤ 8 KB) wiring notes and the model reference; thumbnails are not stored on the robot; kept on update |
| `/lib/xrpcode/model.glb` | Digital Twin | the robot's custom 3D model (≤ 1 MiB, shrunk at import to fit free flash, #141); kept on update and on uninstall |
| `/control_panel.json` (legacy), `/panels/*.json` | user / Control Panel | kept on update |
| `/lib/xrpcode/repo.json` | Coding Panel repo mode (#157) | the robot's GitHub repo link and last synced commit; kept on update and on uninstall |

The official library update (and ours, Robot setup's `installLibrary`) deletes and rewrites only `/lib/XRPLib`, `/lib/ble`, `/lib/phew` (and `/lib/AgXRPLib`) (Robot setup skips any `/main.py` entry, #156), so everything here survives it. The official XRPCode rewrites `/main.py` on every Run with its own launcher; `ensureStartLauncher` converts it back on the next connect (below). A UF2 reflash that wipes the filesystem removes it (not tested).

### web/scripts/gen-service-files.mjs and bump-service-version.mjs

- `gen-service-files.mjs`: reads every file under `robot/` and writes `web/src/xrp-local/service-files.ts`: `export const SERVICE_FILES: {path: string; content: string}[]` (robot paths, e.g. `"/lib/xrpcode/console.py"`, sorted) and `export const SERVICE_VERSION: string` (from `robot/lib/xrpcode/VERSION`, trimmed). Run by Site's `prepare.mjs` (`predev`, `prebuild`, `pretest`). The app needs no copy: it never installs the service itself (the website does, over the app-backed session).
- `SERVICE_VERSION` follows semver; bump it whenever any file under `robot/` changes (a test compares a SHA-256 of `robot/` (for each file sorted by path: `path`, NUL, `content`, NUL, as UTF-8; excluding `SERVICE_HASH`, `__pycache__` and `*.pyc`; `hashServiceFiles()` in `robot-files.mjs`) against `robot/SERVICE_HASH`; `node web/scripts/bump-service-version.mjs <major|minor|patch>` updates both).

### web/src/xrp-local/install.ts

- `SERVICE_VERSION` (re-exported from `service-files.ts`).
- `installServiceFiles(session: RobotSession, onProgress?: (done: number, total: number) => void): Promise<void>`:
  1. `session.mkdir("/lib")`, `session.mkdir("/lib/xrpcode")`.
  2. If `/boot.py` exists and does not contain `xrpcode-boot`, and `/lib/xrpcode/user_boot.py` does not exist: `rename("/boot.py", "/lib/xrpcode/user_boot.py")`.
  3. Write every file of `SERVICE_FILES` except `/boot.py` and `VERSION` with `writeFile` (atomic per file, see Connection).
  4. Write `/boot.py`, then `/lib/xrpcode/VERSION` last, so an interrupted install is detected as outdated (`info().svc` stays old or `null`) and redone.
  - Progress counts bytes. Over Bluetooth the ~25 KB of files take about a minute; the caller shows progress.
- `uninstallServiceFiles(session)`: removes `/boot.py` if it contains `xrpcode-boot`, renames `user_boot.py` back to `/boot.py`, removes `/lib/xrpcode/*.py` and `VERSION`. Keeps `config.json`, `twin.json`, `model.glb`.

### web/src/xrp-local/launcher.ts

The start file (issue #156). When the robot turns on it always runs one fixed **start file**; Run (Coding Panel) only runs the open file and never changes what boots. `/main.py` is a fixed launcher written here; it is a system path (Connection's `SYSTEM_PATHS`), read-only in the editor.

- `START_PATHS = ["/start.py", "/start.blocks"]`: the start file is `/start.py`, or `/start.blocks` when there is no `/start.py` (a `.blocks` file starts with its generated Python, so it runs as Python).
- `LAUNCHER_MARKER = "xrpcode-main"`, `LAUNCHER_VERSION = 1`.
- `MAIN_LAUNCHER: string`: the `/main.py` content. Same behavior as the official XRPWeb launcher (XRPWeb `commandstoxrpmgr.ts` `updateMainFile`, kept by Coding Panel's former `buildMainLauncher`) except that it runs the start file instead of a fixed path:
  - First line: `# xrpcode-main 1: XRPCode boot launcher. Do not edit: put the program to run at boot in /start.py.`
  - `import os` and `import sys`; `x = os.dupterm(None, 0)`; if `x == None`: `import ble.blerepl` (Bluetooth REPL), else `os.dupterm(x, 0)` (slot 0 is taken by XRP local's Wi-Fi console: keep it).
  - In `try`: open `/lib/ble/isrunning` (`'r+b'`); if its first byte is `b'\x01'`, write `b'\x00'` back and skip the program (Bluetooth `stopByReset`). A missing `isrunning` file (`OSError`) counts as "not set".
  - Unless skipped: `names = os.listdir('/')`; the start file is `start.py` if in `names`, else `start.blocks` if in `names`, else none (nothing runs). Read it, `compile(code, '<name>', 'exec')`, `exec` it.
  - `except Exception as e`: `sys.print_exception(e)`. `finally`: `gc.collect()`, delete `XRPLib.resetbot` from `sys.modules` if present, `import XRPLib.resetbot` (stops the motors), the import wrapped in `try/except ImportError` (no XRPLib).
  - 3-space indentation like XRPWeb's file. Must compile under MicroPython 1.2x (no f-strings needed).
- `parseOfficialLauncher(text: string): string | null`: the program path an official XRPWeb launcher (or our former `buildMainLauncher`) runs, or `null` when `text` is not such a launcher. A launcher is recognised by containing `/lib/ble/isrunning`, `exec(` and an `open(<quoted path>, mode='r') as exfile` call; the quoted path (single quotes, or a JSON double-quoted string) is returned, made absolute (`"/"` prefixed when missing). Text containing `LAUNCHER_MARKER` returns `null`.
- `startFileFor(target: string): string`: the `/start.py` written when converting an official launcher: a comment `# Runs when the robot turns on. Created by XRPCode from the official XRPCode's /main.py.` then `with open(<target as a Python string literal>) as f:` / `    exec(compile(f.read(), <target without leading "/">, 'exec'))`.
- `STARTER_FILE` (#161, Arduino-style explanation):
  ```python
  # start.py - this program runs every time the robot turns on.
  #
  # Like an Arduino sketch: code at the top runs once at power-on (setup).
  # To keep doing something, end with a loop, for example:
  #
  #     while True:
  #         ...
  #
  # Run (in XRPCode) runs the file you have open; it does not change this file.
  # To run another program at power-on, import or call it from here.
  ```
  (each line as shown, ending with `\n`).
- `interface LauncherResult { changed: boolean; message: string | null }`.
- `ensureStartLauncher(session: RobotSession): Promise<LauncherResult>`: makes the robot boot its start file, converting whatever was there so the robot keeps booting the same program. Reads only `/main.py` and one listing of `/` (minimal robot rule). Steps:
  1. `text` = `/main.py` decoded as UTF-8, or `null` when it does not exist (`RobotError` `not_found`, or a `listDir("/")` without `main.py`; read the listing first and skip the read when absent).
  2. If `text` contains `xrpcode-main <LAUNCHER_VERSION>` → return `{changed: false, message: null}` (no writes). (An older marker version is simply rewritten in step 4.)
  3. `hasStart` = `start.py` or `start.blocks` in the listing of `/`.
     - `target = parseOfficialLauncher(text)` not null (official launcher): if `!hasStart`, `target` is not a start path and not `/main.py`, write `/start.py` = `startFileFor(target)`; message "This robot now runs /start.py when it turns on. It was set up by the official XRPCode, so /start.py runs <target> as before."
     - `text` not null and not a launcher (the user's own `/main.py` code): if `!hasStart`, rename `/main.py` → `/start.py` (message "Your /main.py is now /start.py: the robot runs /start.py when it turns on."); otherwise rename it to the first free name of `/main_old.py`, `/main_old2.py`, `/main_old3.py`… (message "Your old /main.py was kept as <name>. The robot runs /start.py when it turns on.").
     - `text` null: if `!hasStart`, write `/start.py` = `STARTER_FILE`; message `null` (a fresh robot needs no notice).
     - A marker of an older launcher version: no start-file change, message `null`.
  4. Write `/main.py` = `MAIN_LAUNCHER`; return `{changed: true, message}`.
  - Errors propagate (the caller ignores them and retries on the next session).

### web/src/xrp-local/robot-config.ts

- `interface RobotConfig { version: 1; name: string | null; wifi: {ssid: string; password: string; enabled?: boolean} | null; bluetooth_when_wifi: boolean; [key: string]: unknown }`.
- `DEFAULT_CONFIG: RobotConfig = {version: 1, name: null, wifi: null, bluetooth_when_wifi: false}`.
- `readConfig(session) -> Promise<RobotConfig>`: `session.readFile("/lib/xrpcode/config.json")`, parsed and merged over `DEFAULT_CONFIG`. A missing file (`RobotError` code `not_found`) or invalid JSON → `DEFAULT_CONFIG`.
- `writeConfig(session, cfg)`: `session.mkdir("/lib")`, `session.mkdir("/lib/xrpcode")` (both no-ops when present), then `session.writeFile` of the JSON (atomic per Connection's `writeFile`).
- `wirelessMode(cfg: RobotConfig): "wifi" | "bluetooth"` (issue #89): `"wifi"` when `cfg.wifi?.ssid` is non-empty and `cfg.wifi.enabled !== false`; else `"bluetooth"`.
- `setWifiEnabled(session, enabled: boolean) -> Promise<void>` (issue #89): `readConfig`; if `cfg.wifi` is `null`, throws `RobotError("wifi_not_configured")` and writes nothing. If the robot's service (`session.info().service`) is missing or differs from `SERVICE_VERSION`, runs `installServiceFiles(session)` first (an older service ignores `enabled`). Sets `cfg.wifi.enabled = enabled` (keeping `ssid`, `password`, unknown keys) and `writeConfig`. Takes effect after the next restart (the caller restarts with Robot setup's `restart`).
- `setName(session, name)`: throws `RobotError("invalid_name")` unless `isValidName(name)`; `readConfig`, sets `name`, `writeConfig`, then `session.refreshInfo()`. The new name is used for the hostname and status after the next restart; Connection's lists show it at once from `info()`.

### web/src/xrp-local/wifi.ts

- `interface WifiNetwork { ssid: string; rssi: number; open: boolean }`.
- `SNIPPET_SCAN_WIFI`: activates the STA interface, scans, prints a JSON list of `[ssid, rssi, open]`, keeping the strongest entry per SSID. At most 12 entries, sorted by RSSI, one entry per line (Bluetooth lines stay under 160 characters).
- `snippetTestWifi(ssid, password, timeoutS = 20)`: activates STA, calls `w.disconnect()` and sleeps 200 ms (clears the status left by the scan or an earlier failed try), then `w.connect(ssid, password)` and waits up to `timeoutS` while not `isconnected()`. A negative `w.status()` ends the wait early only after a **3 s grace period**, because `connect()` is asynchronous on the CYW43 and `status()` can still report the previous attempt's failure right after the call (issue #50: every retry failed at once). Prints `{"ok":true,"ip":"..."}` or `{"ok":false,"status":<wlan.status()>}`. Disconnects afterwards only if `ok` is false. Strings are embedded with `JSON.stringify` (Connection's snippet rule).
- `wifiFailureReason(status: number): "wrong_password" | "not_found" | "no_ip" | "failed"`: CYW43 link status → reason: `-3` → `wrong_password`; `-2` → `not_found` (network missing, out of range or 5 GHz only); `1` or `2` (still joining / joined without a DHCP address at the timeout) → `no_ip`; anything else → `failed`.
- `scanWifi(session) -> Promise<WifiNetwork[]>`: `session.exec(SNIPPET_SCAN_WIFI, 15000)`, parsed.
- `type WifiSetupStep = "installing" | "joining" | "saving"`.
- `setupWifi(session, {ssid, password, name?, onStep?}) -> Promise<{ip: string}>` (`name` optional since issue #89: omitted → the config's `name` is kept) (`onStep?: (step: WifiSetupStep) => void` reports progress for the UI; it is called right before each step starts and is optional):
  1. If `name` is given: `isValidName(name)` or throw `RobotError("invalid_name")`.
  2. `session.info()`. If `service` is missing or differs from `SERVICE_VERSION`, `onStep("installing")` then `installServiceFiles(session)`.
  3. `onStep("joining")`, then `session.exec(snippetTestWifi(ssid, password), 30000)`. On `ok: false`, throw `WifiFailedError` (a `RobotError` with code `wifi_failed` and a numeric `status` field) and write nothing. (The UI explains: wrong password, network not found or 5 GHz only, or an enterprise network such as eduroam.)
  4. `onStep("saving")`, then `readConfig`, then `writeConfig` with `name` (only if given), `wifi: {ssid, password}` (no `enabled` key: enabled), `bluetooth_when_wifi: false`.
  5. Return `{ip}`. The caller decides whether to restart the robot (Robot setup's `restart`); the service starts only after a reset.
  - Over a Wi-Fi session, step 3 can drop the current link when the robot joins a different network; the call then fails with `transport_closed` and the config is not written (the user sets up the new network over USB or Bluetooth).

## Tests

### tests/robot/stubs/

- Minimal CPython stand-ins for `micropython` (`const`, `schedule` running the callback immediately) and `machine` (`Timer` that never fires), so pure modules and `httpd`/`console` import.

### tests/robot/test_start.py (issue #89)

- With `config.load` patched to return `wifi: {"ssid": "x", "password": "", "enabled": False}` (and `netup` replaced by a recording stub), `start()` returns without calling `netup.join`, `console.install` or `bleshim.install`; with `enabled` missing it calls `netup.join` once. Changing `start.py` bumps `SERVICE_VERSION` (minor) with `bump-service-version.mjs`.

### tests/robot/test_console.py

- `WsConsole` and `httpd.Conn` with a fake socket: input/output round trip (empty read returns `None` and counts as idle); busy `4001`, takeover `4002`, same client `1000`; bad client id `1008`; Bluetooth mode `4003`; `"I"` text frame calls `runstate.interrupt`; close releases the lease; output dropped without a client and with a marker when the buffer is full; HTTP route response and `400` for a bad request.

- #131: `claim` from USB while a Wi-Fi socket holds the lease → `busy` with `"t":"wifi"`; with takeover → the socket is closed with `4002`, the lease is USB's, and the notice `"\x1b]xrp;lease;usb;<id>\x07"` is written to stdout; a Wi-Fi socket while USB holds → `4001`; Wi-Fi takeover over a USB holder → attached and notice written; `release` by the USB holder clears it, by a Wi-Fi holder or a non-holder does nothing; a detached Wi-Fi socket does not release a lease that USB took over; invalid id → busy.
### tests/robot/test_httpparse.py

- A request split into 1-byte chunks parses the same as in one chunk. Query `?client=a%2Db&takeover=1` → `{"client": "a-b", "takeover": "1"}`. A 3000-byte header block raises `BadRequest`. `response(204, {}, b"")` contains `Content-Length: 0`.

### tests/robot/test_ws.py

- `accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="` (RFC 6455 example).
- Masked frames of 0, 125, 126 and 4096 bytes parse; 4097 raises `ProtocolError`. Frames split at every byte boundary parse. `encode` then a test-side decoder round-trips for lengths 0, 125, 126, 65535 (16-bit length) and 70000 (64-bit length).

### tests/robot/test_lease.py

- Table test for `request`: none → granted; same id → `replaced_same`; other id → `busy`; other id with takeover → `taken_over`; `release` by a non-holder does nothing; `current()` reports `since_ms`.

- #131: `request` with transports: a USB holder makes a Wi-Fi request `busy`; takeover records `previous_transport`; `replaced_same` updates the transport; `current()` reports `transport`.
### tests/robot/test_bleshim.py

- After `install()`, `from ble.blerepl import uart` returns the stand-in, `len(uart._connections) == 0`, and the callbacks are no-ops; `install()` does nothing if a real `ble.blerepl` is already imported.

### tests/robot/test_runstate.py

- With a fake clock: idle reads keep `running()` false; 61 ms without an idle read → true; `interrupt()` while running stops a fake `XRPLib.puppet` default instance and schedules one `KeyboardInterrupt` (stub `micropython.schedule`), a second `interrupt()` within 100 ms does nothing; while idle it puts `0x03` into the console buffer.

### tests/web/xrp-local/install.test.ts

- Against Connection's `FakeRobot` (`tests/core/connection/fake-robot.ts`): a fresh install writes every file, `VERSION` last. An existing foreign `/boot.py` is moved to `user_boot.py`; a second install does not move our own `/boot.py`. Uninstall restores the user's `/boot.py` and keeps `config.json`.
- `SERVICE_FILES` equals the files under `robot/` (paths and contents).
- The hash of `robot/` equals `robot/SERVICE_HASH` (forces a version bump).

### tests/web/xrp-local/launcher.test.ts (FakeRobot, issue #156)

- `ensureStartLauncher` on a robot with an official launcher for `/first.py` and no start file writes `/start.py` = `startFileFor("/first.py")` and `/main.py` = `MAIN_LAUNCHER`, and returns a message naming `/first.py`; a second call writes nothing and returns `changed: false`.
- With an official launcher and an existing `/start.blocks`: only `/main.py` is rewritten; `/start.blocks` is untouched.
- A user `/main.py` (`print("hi")`) without a start file becomes `/start.py` (same content); with an existing `/start.py` it becomes `/main_old.py`, and `/main_old2.py` when `/main_old.py` exists.
- No `/main.py` and no start file: `/start.py` = `STARTER_FILE`, message `null`.
- A launcher with marker `xrpcode-main 0` is rewritten; start files are untouched.
- `parseOfficialLauncher`: the real XRPWeb `updateMainFile` text for `/drive.py` (single-quoted) and for a path with a quote (JSON-quoted) → the path; `/lib/x.py` stays absolute; `print(1)` and `MAIN_LAUNCHER` → `null`.
- `MAIN_LAUNCHER` contains the marker, `os.dupterm(None, 0)`, `/lib/ble/isrunning`, `start.py`, `start.blocks`, `import XRPLib.resetbot`; and it compiles: `python3 -c "compile(open(f).read(), 'main.py', 'exec')"` on a temp file succeeds (skip when `python3` is missing).

### tests/web/xrp-local/config-wifi.test.ts (FakeRobot)

- `readConfig`: missing file and invalid JSON give `DEFAULT_CONFIG`; unknown keys survive a `setName`.
- `setName` rejects `"Bad Name"` with `invalid_name` and writes nothing.
- `wirelessMode`: no wifi → bluetooth; `{ssid}` → wifi; `{ssid, enabled: false}` → bluetooth.
- `setWifiEnabled(false)` keeps `ssid`/`password` and unknown keys and sets `enabled: false`; `true` sets it back; with `wifi: null` throws `wifi_not_configured` and writes nothing; an outdated service is reinstalled first.
- `setupWifi` without `name` keeps the config's existing name.
- `setupWifi`: installs the service only when `service` is missing or outdated; a failed test (`fake.handle` answering `{"ok":false,"status":-2}`) throws `wifi_failed` with the status and leaves `config.json` unchanged; success writes `name`, `wifi` and `bluetooth_when_wifi: false` and returns the IP. `onStep` receives `installing` (only when installing), `joining`, `saving` in that order; a failed join stops after `joining`.
- `snippetTestWifi` embeds an SSID containing quotes and backslashes as `JSON.stringify(ssid)`.
- `snippetTestWifi` disconnects before `connect`, and its loop ignores a negative status during the first 3000 ms (the generated code contains the grace check before the status check).
- `wifiFailureReason`: `-3` → `wrong_password`, `-2` → `not_found`, `1` and `2` → `no_ip`, `-1` and `0` → `failed`.
- `scanWifi` parses 12 entries; each line of the snippet's output for 32-character SSIDs is under 160 characters.

### tests/hardware/xrp-local.test.ts (Vitest `hardware` project)

Needs a robot over USB with Wi-Fi credentials (only `test_status_and_identify` is implemented so far; the rest are `it.todo`) in `XRP_WIFI_SSID` / `XRP_WIFI_PASSWORD`. Uses a `ReplRobotSession` over the app's `SerialTransport` with `setupWifi` to install and configure, then resets the robot; Wi-Fi checks use `fetch` and Connection's `WebSocketTransport` from Node.

- `test_boot_with_broken_service`: a syntax error in `/lib/xrpcode/start.py` still boots to the REPL and writes `boot_error.txt`.
- `test_status_and_identify`: `GET /xrp/status` matches the schema; `POST /xrp/identify` → `204`.
- `test_main_py_skips_ble`: with Wi-Fi configured, no `XRP-xxxxx` Bluetooth advertisement is seen for 10 s after boot. With a wrong password, Bluetooth is advertised and `last_wifi_error.txt` exists.
- `test_status_while_running`: while `while True: pass` runs, `/xrp/status` answers within 500 ms and `running` is `true`; at the REPL, `running` is `false`.
- `test_interrupt_over_wifi`: the `"I"` frame stops a busy loop, a `time.sleep(30)`, an XRPLib motor loop, and a program polling the gamepad over XPP within 1 s; afterwards the raw REPL can be entered on the first try. Binary `0x03` bytes sent while a program runs do not stop it.
- `test_running_with_xpp`: `running` stays `true` while a gamepad program receives XPP frames every 50 ms.
- `test_lease`: second client id gets `4001`; takeover gives the first `4002`.
- `test_gamepad_over_wifi` and `test_gamepad_over_usb` (official XRPLib ≥ 2.2.1 installed): a program using `Gamepad.get_default_gamepad()` and `start()` emits PROGRAM_START, then prints `get_value(X1)` after XPP VAR_UPDATE frames are sent over each channel; over Wi-Fi no Bluetooth advertisement starts and the console stays on Wi-Fi.
- `test_firmware_1_28`: the whole hardware suite also passes on the official MicroPython 1.28.0 firmware for the board (current official release); until then only 1.25 preview is verified.
- `test_idle_memory`: the idle service uses < 40 KB.
- `test_output_flood`: `for i in range(100000): print(i)` neither crashes the robot nor blocks status requests; the client receives the end of the output.
