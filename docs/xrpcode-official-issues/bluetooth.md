# Bluetooth diagnosis

Users report that the official Bluetooth connection is slow and unstable. Our tests found the main causes in the robot-side BLE code and in how Wi-Fi and Bluetooth share one radio. We found no sign of a hardware fault, though we did not test power supply sag under motor load (see [Not yet tested](#not-yet-tested)).

## How the official Bluetooth link works

The robot runs a Bluetooth Low Energy (BLE) REPL. The official `main.py` imports `ble.blerepl` at boot, which:

1. Creates a Nordic UART Service (NUS) peripheral named `XRP-<5 hex digits of the board ID>` (`ble/ble_uart_peripheral.py`).
2. Wraps it in a stream object (`BLEUARTStream` in `ble/blerepl.py`) and attaches it to the REPL with `os.dupterm(stream, 0)`. Everything the REPL prints is copied to Bluetooth as well as USB.

| Characteristic | UUID | Direction | Used for |
|---|---|---|---|
| UART RX | `6e400002-…` | browser → robot (write) | REPL input, file upload commands |
| UART TX | `6e400003-…` | robot → browser (**indicate**) | REPL output |
| Data RX | `92ae6088-…36ff` | browser → robot (write) | Dashboard / XPP messages |
| Data TX | `92ae6088-…36fe` | robot → browser (notify) | Dashboard / XPP messages |

Output path on the robot:

- `BLEUARTStream.write()` appends the text to `_tx_buf`. If the buffer was empty, it starts a 50 ms timer.
- When the timer fires, `_flush()` sends the next **200 bytes** of `_tx_buf` with `gatts_indicate`.
- When the browser acknowledges that indication (`_IRQ_GATTS_INDICATE_DONE`), the next 200 bytes are sent, and so on.

## B1. Output is lost when the MTU is below 203 bytes

**Cause.** `_flush()` always slices 200 bytes (`ble/blerepl.py:72`), whatever the connection's ATT MTU is. A BLE packet can carry at most MTU − 3 bytes. When 200 bytes do not fit, the rest of the chunk is dropped. Nothing reports an error, and the code moves on to the next chunk.

The MTU is negotiated by the browser's operating system:

| Client | Typical MTU | Bytes per packet | Fits 200? |
|---|---|---|---|
| Windows (our test) | 527 | 524 | Yes |
| macOS / iOS | 185 | 182 | No: 18 of every 200 bytes lost |
| BLE default (no exchange; some Linux/Android stacks) | 23 | 20 | No: 180 of every 200 bytes lost |

**Measured.** We lowered the robot's preferred MTU (`bluetooth.BLE().config(mtu=N)`), reconnected from Windows, and printed 3000 characters:

| Negotiated MTU | Result |
|---|---|
| 527 | All 3032 bytes received |
| 185 | 2762 of 3032 bytes received (about 9% lost, with no error) |
| 23 | Only fragments arrive; the REPL looks dead (no prompt returns) |

This matches the "works for some people, garbled or frozen for others" pattern. It hits Macs and iPhones hardest.

**Fix direction.** Read the negotiated MTU (`_IRQ_MTU_EXCHANGED`, or `ble.config('mtu')`) and send chunks of `mtu - 3` bytes. Or simply cap the chunk at 20 bytes until an MTU exchange has happened.

## B2. Indications make output slow

**Cause.** REPL output uses `gatts_indicate` (`ble/ble_uart_peripheral.py:122`). An indication must be acknowledged by the browser before the next one can go out, so the link carries at most one packet per acknowledgement round trip. Notifications (used by the Data TX characteristic) do not have this limit.

**Measured.** On Windows (MTU 527), printing 4000 characters took about 0.65 s. That is 21 packets about 30 ms apart, or about **6 KB/s**. The 200-byte chunk size also wastes most of each 524-byte packet.

The browser→robot direction is slow for a similar reason: both IDEs write with acknowledged GATT writes, one at a time (XRPWeb `src/connections/bluetoothconnection.ts:708`).

**Fix direction.** Use notifications with MTU-sized chunks, plus a small flow-control scheme if needed. Ask for a shorter connection interval where the OS allows.

## B3. Wi-Fi makes Bluetooth 4x slower, and it stays slow

**Cause.** The RP2350 talks to one CYW43439 chip, which provides both Wi-Fi and Bluetooth through a single 2.4 GHz radio and antenna. The two take turns ("coexistence"), so each gets fewer time slots. We do not know why the slowdown persists after Wi-Fi is turned off. It may be connection parameters or coexistence settings that are not restored.

**Measured** (4000-character print over Bluetooth, Windows, same session):

| Condition | Gap between packets | Throughput |
|---|---|---|
| Bluetooth only, after reset | ~30 ms | ~6.1 KB/s |
| Wi-Fi connected, idle | ~120 ms | ~1.5 KB/s |
| Wi-Fi connected and being pinged | ~120 ms | ~1.4–1.6 KB/s |
| Wi-Fi power saving off (`pm=PM_NONE`) | ~120 ms | ~1.4 KB/s |
| After `w.active(False)` | ~120 ms | ~1.5 KB/s |

Wi-Fi also suffers while Bluetooth is busy. Ping rose from about 8 ms to 78 ms on average (2% loss), and back to 12 ms (0% loss) with Wi-Fi power saving off.

Any program that uses Wi-Fi (for example XRPLib's `webserver.py`) therefore slows Bluetooth for the rest of the session, until the robot resets.

**Fix direction.** Do not rely on Bluetooth and Wi-Fi together. In our design, use one transport at a time.

## B4. The batching flag never works (missing `global`)

**Cause.** `waitingForTimer` is a module-level variable (`ble/blerepl.py:19`). It is read in `_indicate_handler` (line 43), but it is assigned in `_timer_handler` (line 49) and `write` (line 90) without a `global` statement. Python treats those assignments as new local variables, so the module-level flag is always `False`.

**Effect.** The intended rule ("wait for the 50 ms timer before flushing") never applies. Flushing is driven by whichever comes first, the timer or the acknowledgement. It is not the main cause of the problems above, but it makes the timing logic harder to reason about. It can also let the timer and the acknowledgement handler both call `_flush()`, sending a new indication while one is still in flight.

**Fix direction.** Add `global waitingForTimer` in both methods, or move the flag onto the stream object.

## B5. Output buffered while nobody is connected (fixed upstream)

**Cause.** On our robot's copy of `blerepl.py`, `write()` keeps appending to `_tx_buf` even when no Bluetooth client is connected. When no client is connected, `_flush()` sends to nobody, so no acknowledgement arrives and nothing drains the rest of the buffer. Any program that prints a lot while connected over USB grows this buffer.

**Upstream.** XRP_MicroPython added `if len(uart._connections) == 0: return` to `write()` (`ble/blerepl.py:81`). Robots that have not been updated still have the old version. The IDE's library update replaces these files (XRPWeb `src/managers/commandstoxrpmgr.ts:49` lists them).

**Measured.** We disconnected in the middle of a long print and reconnected 4 s later. The REPL answered normally, so we could not reproduce a stall from this alone.

## B6. Legacy IDE corrupts received data (fixed in XRPWeb)

**Cause.** In the legacy XRPCode IDE, `js/repl.js:407` does `this.BLE_DATA += new Uint8Array(value.buffer)` when a second packet arrives before the reader has taken the first. In JavaScript, `+=` on typed arrays turns both into strings (`"72,105" + "33"` → `"72,10533"`), so the console receives garbage.

**Upstream.** XRPWeb uses a proper `concatUint8Arrays` (`src/connections/bluetoothconnection.ts:115`). This only matters if someone still uses the legacy site.

## Other observations

- Connecting from Windows takes about 4.3 s (scan not included).
- Advertising interval is 500 ms (`ble/ble_uart_peripheral.py:140`), which adds up to half a second before the browser sees the robot.
- Receive buffer for the UART RX characteristic is 250 bytes in append mode (`blerepl.py:97`, `ble_uart_peripheral.py:64`). The IDEs send 250-byte blocks (`XRP_SEND_BLOCK_SIZE`), which leaves no slack if two writes land before the robot reads them.
- At 1 m the robot's RSSI was −56 dBm, a strong signal. Range was not a factor in these tests.

## How to reproduce

All tests ran from Windows Python with `bleak`, connecting to the robot right after a hard reset (so the official `main.py` had started the BLE REPL).

1. Scan for a device whose name starts with `XRP`, connect, and subscribe to UART TX (`6e400003-…`).
2. Write REPL input to UART RX (`6e400002-…`) in 20-byte pieces, for example `\x03\r\n` and then `print('A'*4000+'END')\r\n`.
3. Time how long until `END` arrives, and count the bytes and packets received.
4. For B1, first send `import bluetooth; bluetooth.BLE().config(mtu=185)`, disconnect, reconnect, and repeat step 2.
5. For B3, send `import network; w=network.WLAN(network.STA_IF); w.active(True); w.connect('RedRover')`, wait a few seconds, and repeat step 2.

Reset the robot afterwards (`mpremote reset`) to restore the default MTU. The scratch scripts used were not committed.

## Not yet tested

- Long-duration stability (hours).
- macOS, iOS, Android and ChromeOS clients directly (B1 was simulated by lowering the MTU on the robot).
- Battery voltage and radio behavior while the motors draw high current.
- Multiple Bluetooth clients at once.
