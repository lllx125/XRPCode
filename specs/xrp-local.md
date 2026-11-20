# XRP local

Code that runs **on the robot** (MicroPython) and is uploaded by XRPCode, plus the small installer API the website and the local app use to upload it.

The module provides:

- **Robot Wi-Fi service**: joins the configured Wi-Fi network at boot and serves the "Robot Wi-Fi service protocol" defined in `specs/connection.md` (status, identify, console WebSocket with a controller lease, bootstrap page).
- **Control data shim**: lets the unchanged official `XRPLib.gamepad.Gamepad` receive Control Panel input over Wi-Fi and USB, not only over Bluetooth, and lets robot programs publish values to the Control Panel (`xrpcode.panel`).
- **Run state**: tells the service whether user code is running, so Ctrl-C from Wi-Fi interrupts it.
- **Installer**: `install_service` / `installServiceFiles` copy the robot files over any `RobotSession`, with version checks.

Out of scope: the client side of the protocol (Connection), the UI bundle served to phones (issue #5), the Control Panel layout file format (Control Panel), the Digital Twin file format (Digital Twin; its only robot file is `/lib/xrpcode/twin.json`).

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
- `robot/lib/xrpcode/control.py` (gamepad data dispatcher, Bluetooth/Wi-Fi/USB sources, `ble.blerepl` shim)
- `robot/lib/xrpcode/frames.py` (pure parser for USB control frames; CPython-testable)
- `robot/lib/xrpcode/panel.py` (public API for programs: `xrpcode.panel.show`)
- `robot/lib/xrpcode/identify.py` (LED blink)
- `robot/lib/xrpcode/page.py` (bootstrap HTML for `GET /`)

Installer:

- `web/src/xrp-local/service-files.ts` (generated: robot file contents as strings)
- `web/src/xrp-local/install.ts` (`installServiceFiles`, `SERVICE_VERSION`)
- `web/scripts/gen-service-files.mjs` (generates `service-files.ts` from `robot/`)
- `app/xrpcode_app/xrp_local/__init__.py` (`install_service`, `uninstall_service`, `SERVICE_VERSION`)
- `app/xrpcode_app/xrp_local/service/` (package data: copy of `robot/`, made by `scripts/sync_service_files.py`)
- `scripts/sync_service_files.py`

Tests:

- `tests/robot/*.py` (pytest on CPython for the pure modules, with stubs in `tests/robot/stubs/`)
- `tests/app/xrp_local/test_install.py`, `tests/web/xrp-local/install.test.ts`
- `tests/robot/test_hardware_service.py` (marked `hardware`)

## Imports

- `RobotSession` (TypeScript interface and Python class) from Connection: `info`, `exec`, `listDir`/`list_dir`, `readFile`/`read_file`, `writeFile`/`write_file`, `mkdir`, `remove`, `rename`.
- `TRANSPORT_PRIORITY`, the robot Wi-Fi service protocol, the config file format and the control frame format (`specs/connection.md` → "Robot Wi-Fi service protocol" and "Control data channel") from Connection. This module implements the robot side of them.
- The Control Panel and Digital Twin only read/write files on the robot; they import nothing from here.

## Implementations

### Rules for all robot code

- **Minimal robot rule** (project-wide): the robot has little compute and a slow link (Bluetooth ~6 KB/s, Wi-Fi ~290 KB/s). Put as little work on the robot and as little traffic between robot and browser as possible:
  - The robot only serves raw bytes and tiny JSON; all parsing, rendering, diffing, merging and formatting happens in the browser or the local app.
  - No periodic pushes from the robot. Clients poll `GET /xrp/status` (≤ 512 bytes) at most every 5 s; nothing else is polled.
  - Large or derived data (3D models, thumbnails, docs, file caches) never lives on the robot; it stays in the app or browser storage keyed by robot id.
  - Timers run only while needed (e.g. the USB control reader only while a gamepad callback is registered and a program runs).
- MicroPython 1.25+ on RP2350 (SparkFun XRP) and RP2040 (beta XRP, Pico W). Only `network`, `socket`, `select`, `machine`, `micropython`, `os`, `sys`, `json`, `time`, `binascii`, `hashlib`, `struct` are used. No `asyncio`, no `_thread` (W1: sockets on the second core hang the board).
- Everything network-related runs on core 0 through **socket callbacks**: `sock.setsockopt(socket.SOL_SOCKET, 20, handler)` (the `SO_REGISTER_HANDLER` option used by MicroPython's WebREPL). MicroPython runs these handlers as scheduled callbacks between bytecodes of the running program, so the service answers while user code runs (including `time.sleep` and busy loops). Handlers must be short and never block: all sockets are non-blocking (`setblocking(False)`), and every handler catches all exceptions (an uncaught exception in a scheduled callback would be raised inside the user's program).
- Writes always loop on partial `write()` results (W3). Outgoing data is queued and sent from the handlers; see `httpd.py`.
- Memory budget: the service must use < 40 KB of heap when idle (checked by the hardware test with `gc.mem_free()` before/after start).
- Pure modules (`httpparse`, `ws`, `lease`, `frames`) import nothing robot-specific, so they run unchanged on CPython for tests.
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

- `load() -> dict`: reads `/lib/xrpcode/config.json` (format in `specs/connection.md`). Missing or invalid file → `{"version": 1, "name": None, "wifi": None, "bluetooth_when_wifi": False}`. Unknown keys are kept.
- `robot_id() -> str`: `binascii.hexlify(machine.unique_id()).decode()`. `short_id() -> str`: `robot_id()[11:16]`.
- `name(cfg) -> str`: `cfg["name"]` or `"xrp-" + short_id()`.

### robot/lib/xrpcode/start.py

- `start() -> None`, called by `/boot.py`:
  1. `cfg = config.load()`. Writes nothing.
  2. If `cfg["wifi"]` is `None` or has no `ssid`: `control.install_bluetooth_mode()` and return. Wi-Fi stays off (Wi-Fi slows Bluetooth, B3).
  3. `ok = netup.join(cfg, BOOT_WIFI_WAIT_MS)`.
  4. If not `ok`: turn Wi-Fi off (`wlan.active(False)`), `control.install_bluetooth_mode()`, write `/lib/xrpcode/last_wifi_error.txt` (`{"status": <wlan.status()>, "ssid": ...}`), return. The official `main.py` then starts the Bluetooth REPL as usual.
  5. If `ok` and `cfg["bluetooth_when_wifi"]` is false (the default):
     - `console.install()`: creates the `WsConsole` and attaches it with `os.dupterm(stream, 0)`. Because slot 0 is now taken, the official `main.py` does not start the Bluetooth REPL (it only imports `ble.blerepl` when `os.dupterm(None, 0)` returns `None`; this must be confirmed by `test_main_py_skips_ble` in the hardware tests for the current official `main.py`).
     - `control.install_wifi_mode()` (puts the `ble.blerepl` shim in `sys.modules`, see `control.py`).
  6. If `ok` and `bluetooth_when_wifi` is true: `control.install_bluetooth_mode()`; the console WebSocket is then refused with close code `4003` (`bluetooth_console`), because the only dupterm slot belongs to Bluetooth. Status and identify still work.
  7. `runstate.install()`, `httpd.start(HTTP_PORT, routes)`.
- `routes`: `GET /` → `page.html()`, `GET /xrp/status` → `status()`, `POST /xrp/identify` → `identify.blink(3000)` then `204`, `GET /xrp/console` with `Upgrade: websocket` → `console.accept(conn, query)`. Anything else → `404`. `OPTIONS` on any `/xrp/*` path → `204` with the CORS headers below.
- All `/xrp/*` responses carry `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`, so the website and the local app can read them.
- `status() -> dict`: exactly the JSON of `GET /xrp/status` in `specs/connection.md`:
  - `model`: `sys.implementation._machine`; `firmware`: same rule as Connection's `SNIPPET_INFO`; `xrplib`: `XRPLib.version.__version__` if importable without side effects, else `null` (read once at start, cached).
  - `wifi.rssi`: `wlan.status("rssi")`; `controller`: `lease.current()`; `running`: `runstate.running()`; `uptime_ms`: `time.ticks_ms()` at the time of the reply (wraps after ~12 days; acceptable).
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
- Accept handler: accepts every pending connection; if `MAX_HTTP_CLIENTS` are already open, the oldest non-WebSocket connection is closed. Each connection gets a `Conn` with its own `RequestParser` and a receive handler.
- `class Conn`: `sock`, `tx: bytearray` queue, `send(data)` appends and calls `flush()`, `flush()` writes as much as the socket accepts (looping on partial writes, W3), `close()`. A connection whose `tx` cannot drain for 5 s is closed.
  - Pending `tx` is flushed from the receive handler and from a 20 ms `machine.Timer` that runs only while some `Conn.tx` is non-empty.
- A plain HTTP connection is closed after its response is fully sent, or after 3 s without a complete request.
- A WebSocket connection is handed to `console.accept` and stays open.

### robot/lib/xrpcode/lease.py (pure)

- `class Lease`: at most one controller client id.
  - `request(client_id: str, takeover: bool, now_ms: int) -> "granted" | "replaced_same" | "taken_over" | "busy"`:
    - no holder → `granted`; same id → `replaced_same` (the caller closes the old socket without `4002`); other id with `takeover` → `taken_over` (caller closes the old socket with `4002`); else `busy`.
  - `release(client_id)`: clears the holder if it matches.
  - `current(now_ms) -> {"client_id", "since_ms"} | None` (`since_ms` = milliseconds since granted).
- `client_id` must be 1–64 characters of `[0-9a-zA-Z_-]`; otherwise the console closes with `1008`.

### robot/lib/xrpcode/console.py

- `class WsConsole` (`io.IOBase` subclass, used with `os.dupterm`):
  - `readinto(buf) -> int | None`: copies bytes from the receive buffer (filled from binary frames); returns `None` when empty (non-blocking, as dupterm expects).
  - `write(buf) -> int`: called by the REPL for every output byte. Appends to the console connection's `tx` (up to `CONSOLE_TX_BUF`). When no client is attached, output is dropped. When the buffer is full, it waits up to 1 s, flushing the socket directly, then drops the oldest bytes and appends `"\r\n[output dropped]\r\n"` once. So `print` in a tight loop slows the program down instead of using unbounded memory.
  - `ioctl(op, arg)`: `MP_STREAM_POLL` (3) returns readable when the receive buffer is non-empty. **Every poll call records `runstate.note_poll()`**: the REPL polls its input streams only while it is waiting for input.
- `install()`: creates the singleton and calls `os.dupterm(stream, 0)`.
- `accept(conn, query)`:
  - If dupterm slot 0 is not ours (Bluetooth mode): handshake, then close with `4003` / `bluetooth_console`.
  - `lease.request(query["client"], query.get("takeover") == "1")`:
    - `busy` → handshake, then close with `4001` / `busy` (the client then shows "Controlled by another device").
    - `taken_over` → close the old socket with `4002` / `taken_over`, attach the new one.
    - `replaced_same` → close the old socket with `1000`, attach the new one.
    - `granted` → attach.
  - Frames from the attached socket:
    - **Binary**: console input bytes. Each `0x03` byte goes through `runstate.interrupt_byte()` (see below); the other bytes go to the receive buffer.
    - **Text**: control messages (format in `specs/connection.md` → "Control data channel"): `"G" + hex` → `control.feed(binascii.unhexlify(hex))`. Other text → ignored.
    - **Ping** → pong. **Close** → release the lease, detach.
  - Detach or a socket error releases the lease. Output is then dropped until the next client.

### robot/lib/xrpcode/runstate.py

Decides whether user code is running, without hooks in user programs.

- The REPL waits for input by polling its streams (`WsConsole.ioctl`); while user code runs (including `time.sleep`), nothing polls stdin.
- `note_poll()`: stores `time.ticks_ms()`.
- `running() -> bool`: `ticks_diff(now, last_poll) > IDLE_POLL_MS`, and at least one poll has happened since boot. Before the first poll (the official `main.py` may be running `/law.py`, O1), returns `True`.
- `interrupt_byte()`: called for a `0x03` from the Wi-Fi console.
  - If `running()`: `micropython.schedule(_raise_kbd, None)` once, where `_raise_kbd` raises `KeyboardInterrupt` (an exception raised in a scheduled callback propagates into the interrupted program). Further `0x03` bytes within 100 ms are dropped. Tested to stop busy loops, sleeps and XRPLib motor loops in 15–150 ms.
  - Else: the `0x03` is put into the receive buffer like any other byte (the REPL handles it, e.g. `\r\x03\x03` when entering the raw REPL).
- `install()`: nothing to set up beyond module state; exists so `start.py` documents the order.
- Limitation: only meaningful in Wi-Fi console mode (when `WsConsole` is the dupterm stream). In Bluetooth mode `running` is reported as `null`.

### robot/lib/xrpcode/frames.py (pure)

- `class UsbFrameParser`: finds control frames in a byte stream read from `sys.stdin` over USB. Frame format: `ESC "G" <even number of lowercase hex digits> "\n"` (`\x1bG...\n`), max 130 hex digits. `feed(data: bytes) -> list[bytes]` returns decoded packets; all other bytes are discarded.

### robot/lib/xrpcode/control.py

Delivers Control Panel packets to the official `XRPLib.gamepad.Gamepad`, which calls `from ble.blerepl import uart` and `uart.set_data_callback(cb)`, and expects packets `[0x55, n, idx, val, idx, val, ...]` (values 0–255, see Control Panel). Programs keep using the official API unchanged.

- `class Dispatcher`: `set_data_callback(cb)` stores `cb`; `feed(packet: bytes)` calls `cb(packet)` inside `try` (errors printed once, not raised).
- `dispatcher: Dispatcher` (module singleton).
- `install_wifi_mode()`:
  - Creates a module object `shim` with `shim.uart = dispatcher` and sets `sys.modules["ble.blerepl"] = shim`, so `import ble.blerepl` (from `gamepad.py`, or from the official `main.py`) does **not** start the Bluetooth REPL and does not steal dupterm slot 0. Confirmed by the hardware test `test_gamepad_over_wifi`.
  - Wi-Fi packets arrive as console text frames (`console.py`).
- `install_bluetooth_mode()`:
  - `import ble.blerepl` here (it starts the official Bluetooth REPL exactly as `main.py` would; importing twice is a no-op), then wraps `ble.blerepl.uart.set_data_callback` so that a registered callback is also stored in `dispatcher`. Bluetooth packets keep arriving on the official data characteristic; USB packets reach the same callback through the dispatcher.
  - If `ble.blerepl` is missing (no official library), do nothing.
- **USB source** (both modes): when a callback is set, start a 20 ms `machine.Timer` that, while `runstate`/the program is running, polls `sys.stdin` with `select.poll` (timeout 0), reads available bytes, and feeds `UsbFrameParser` → `dispatcher.feed`. While this reader is active, other stdin input to the program is discarded (documented limitation: a program cannot use `input()` and the gamepad over USB at the same time). The client only sends USB frames between the robot's "gamepad start" and "gamepad stop" signals (Control Panel/Connection).
- `feed(packet)`: module-level alias of `dispatcher.feed`.

### robot/lib/xrpcode/panel.py

Public API for user programs (documented in the docs as "Show values on the Control Panel").

- `show(name: str, value) -> None`: prints `"\x1bV" + json.dumps([name, value]) + "\n"` to stdout. The client removes these lines from the console and shows them in readout widgets (Control Panel).
  - `name`: 1–16 characters; `value`: number, bool, or string ≤ 32 characters (longer strings are cut). Each line stays < 64 bytes (Bluetooth B1).
  - Rate limit: at most 10 lines per second per name; extra calls only update the pending value, which is printed by the next allowed call. No timers are used, so a value only appears when the program calls `show` again; `flush()` prints all pending values now.
- Import is cheap and has no side effects.

### robot/lib/xrpcode/identify.py

- `blink(ms=3000)`: toggles `machine.Pin("LED", Pin.OUT)` every 250 ms with a `machine.Timer`, then restores the previous LED state. Returns at once.

### robot/lib/xrpcode/page.py

- `html() -> bytes`: a ≤ 2 KB page that:
  - Sets `window.__XRP_ROBOT__ = {"statusPath": "/xrp/status", "consolePath": "/xrp/console", "robotPageVersion": 1}`.
  - Loads `https://xrpcode.cornellcuprobotics.com/robot-page/v1/robot-page.js` and `.css` (an http page may load https resources).
  - If the script fails to load within 8 s, shows: robot name, IP, and "This page needs internet access to load XRPCode. Connect your phone to a network with internet, or use a laptop with the XRPCode app." (offline bundle: issue #5).
  - Name and short id are inserted server-side, HTML-escaped.

### Robot filesystem layout

| Path | Owner | Notes |
|---|---|---|
| `/boot.py` | XRP local | hook, see above |
| `/lib/xrpcode/*.py`, `VERSION` | XRP local | replaced on install/update |
| `/lib/xrpcode/config.json` | Connection writes, XRP local reads | kept on update |
| `/lib/xrpcode/user_boot.py` | user's former `/boot.py` | kept on update |
| `/lib/xrpcode/boot_error.txt`, `last_wifi_error.txt` | XRP local | diagnostics |
| `/lib/xrpcode/twin.json` | Digital Twin | small (≤ 8 KB) wiring notes only; models and thumbnails are not stored on the robot; kept on update |
| `/control_panel.json` | user / Control Panel | kept on update |

The official IDE's library update replaces only `/lib/XRPLib` and `/lib/ble`, so everything here survives it. A UF2 reflash that wipes the filesystem removes it (not tested).

### web/scripts/gen-service-files.mjs and scripts/sync_service_files.py

- `gen-service-files.mjs`: reads every file under `robot/` and writes `web/src/xrp-local/service-files.ts`: `export const SERVICE_FILES: {path: string; content: string}[]` (robot paths, e.g. `"/lib/xrpcode/console.py"`, sorted) and `export const SERVICE_VERSION: string` (from `robot/lib/xrpcode/VERSION`, trimmed). Runs in `prebuild` and `pretest`.
- `sync_service_files.py`: copies `robot/` into `app/xrpcode_app/xrp_local/service/` (deleting stale files). Runs before packaging and in the Python test session fixture.
- `SERVICE_VERSION` follows semver; bump it whenever any file under `robot/` changes (a test compares a hash of `robot/` against `robot/SERVICE_HASH`, which the bump script `scripts/bump_service_version.py` updates together with `VERSION`).

### web/src/xrp-local/install.ts

- `SERVICE_VERSION` (re-exported from `service-files.ts`).
- `installServiceFiles(session: RobotSession, onProgress?: (done: number, total: number) => void): Promise<void>`:
  1. `session.mkdir("/lib")`, `session.mkdir("/lib/xrpcode")`.
  2. If `/boot.py` exists and does not contain `xrpcode-boot`, and `/lib/xrpcode/user_boot.py` does not exist: `rename("/boot.py", "/lib/xrpcode/user_boot.py")`.
  3. Write every file of `SERVICE_FILES` except `/boot.py` and `VERSION` with `writeFile` (atomic per file, see Connection).
  4. Write `/boot.py`, then `/lib/xrpcode/VERSION` last, so an interrupted install is detected as outdated (`info().svc` stays old or `null`) and redone.
  - Progress counts bytes. Over Bluetooth the ~25 KB of files take about a minute; the caller shows progress.
- `uninstallServiceFiles(session)`: removes `/boot.py` if it contains `xrpcode-boot`, renames `user_boot.py` back to `/boot.py`, removes `/lib/xrpcode/*.py` and `VERSION`. Keeps `config.json`, `twin.json`.

### app/xrpcode_app/xrp_local/__init__.py

- `SERVICE_VERSION: str` (read from `service/lib/xrpcode/VERSION`).
- `async install_service(session: RobotSession, on_progress=None) -> None` and `async uninstall_service(session) -> None`: same steps as `install.ts`, reading the files from the package data.

## Tests

### tests/robot/stubs/

- Minimal CPython stand-ins for `micropython` (`const`, `schedule` running the callback immediately), so pure modules import.

### tests/robot/test_httpparse.py

- A request split into 1-byte chunks parses the same as in one chunk. Query `?client=a%2Db&takeover=1` → `{"client": "a-b", "takeover": "1"}`. A 3000-byte header block raises `BadRequest`. `response(204, {}, b"")` contains `Content-Length: 0`.

### tests/robot/test_ws.py

- `accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="` (RFC 6455 example).
- Masked frames of 0, 125, 126 and 4096 bytes parse; 4097 raises `ProtocolError`. Frames split at every byte boundary parse. `encode` then a test-side decoder round-trips for lengths 0, 125, 126, 65535 (16-bit length) and 70000 (64-bit length).

### tests/robot/test_lease.py

- Table test for `request`: none → granted; same id → `replaced_same`; other id → `busy`; other id with takeover → `taken_over`; `release` by a non-holder does nothing; `current()` reports `since_ms`.

### tests/robot/test_frames.py

- `\x1bG5502040f\n` → `[b"\x55\x02\x04\x0f"]`; frames mixed with other bytes and split across `feed` calls are found; odd hex length, non-hex, or > 130 digits are discarded without breaking the next frame.

### tests/robot/test_panel.py

- With `sys.stdout` captured and a fake clock: `show("speed", 1.5)` prints `\x1bV["speed", 1.5]\n`; 20 calls within one second print at most 10 lines; long strings are cut to 32 characters; every line is < 64 bytes.

### tests/app/xrp_local/test_install.py and tests/web/xrp-local/install.test.ts

- Against Connection's `FakeRobot`: a fresh install writes every file, `VERSION` last. An existing foreign `/boot.py` is moved to `user_boot.py`; a second install does not move our own `/boot.py`. Uninstall restores the user's `/boot.py` and keeps `config.json`.
- Python and TypeScript embed identical file lists and contents (the Python test runs a Node script that prints `SERVICE_FILES` as JSON).
- The hash of `robot/` equals `robot/SERVICE_HASH` (forces a version bump).

### tests/robot/test_hardware_service.py (marked `hardware`)

Needs a robot over USB with Wi-Fi credentials in `XRP_WIFI_SSID` / `XRP_WIFI_PASSWORD`. Uses Connection's Python session to install and configure, then resets the robot.

- `test_boot_with_broken_service`: a syntax error in `/lib/xrpcode/start.py` still boots to the REPL and writes `boot_error.txt`.
- `test_status_and_identify`: `GET /xrp/status` matches the schema; `POST /xrp/identify` → `204`.
- `test_main_py_skips_ble`: with Wi-Fi configured, no `XRP-xxxxx` Bluetooth advertisement is seen for 10 s after boot. With a wrong password, Bluetooth is advertised and `last_wifi_error.txt` exists.
- `test_status_while_running`: while `while True: pass` runs, `/xrp/status` answers within 500 ms and `running` is `true`; at the REPL, `running` is `false`.
- `test_ctrl_c_over_wifi`: Ctrl-C stops a busy loop, a `time.sleep(30)`, and an XRPLib motor loop within 1 s.
- `test_lease`: second client id gets `4001`; takeover gives the first `4002`.
- `test_gamepad_over_wifi` and `test_gamepad_over_usb`: a program using `Gamepad.get_default_gamepad()` prints `get_value(X1)` after packets are sent over each channel; over Wi-Fi no Bluetooth REPL is started by the import.
- `test_idle_memory`: the idle service uses < 40 KB.
- `test_output_flood`: `for i in range(100000): print(i)` neither crashes the robot nor blocks status requests; the client receives the end of the output.
