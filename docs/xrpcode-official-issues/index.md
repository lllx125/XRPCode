# Issues in the official XRP code

This folder records problems we found in the official XRP software stack while testing a real robot. "Official" means code we did not write: the robot-side MicroPython library ([XRP_MicroPython](https://github.com/Open-STEM/XRP_MicroPython)), the MicroPython firmware it runs on, and the browser IDEs ([XRPWeb](https://github.com/Open-STEM/XRPWeb), the current site, and the legacy [XRPCode](https://github.com/Open-STEM/XRPCode)).

We document them here so our own design can work around them, and so they can be reported upstream later.

## Pages

| Page | What it covers |
|---|---|
| [Bluetooth diagnosis](bluetooth.md) | Why the official Bluetooth connection is slow and loses data. |
| [Wi-Fi and firmware](wifi-and-firmware.md) | What works and what breaks when the robot uses Wi-Fi, and other firmware problems. |

## Test setup (2026-11-19)

| Item | Value |
|---|---|
| Board | SparkFun XRP Controller with RP2350 |
| Firmware | MicroPython v1.25.0-preview.beta06 (2025-02-17) |
| XRPLib | 2.1.3 |
| Robot-side BLE files | `lib/ble/blerepl.py`, `lib/ble/ble_uart_peripheral.py` (same as upstream except one later fix, see the Bluetooth page) |
| Free flash / heap | 13.6 MB / 8.6 MB |
| Laptop | Windows 11 + WSL2, Intel Bluetooth adapter |
| Laptop tools | `mpremote` (USB, COM4) and `bleak` (Bluetooth), both run with Windows Python |
| Network | Cornell RedRover (open, 2.4 GHz for the robot; laptop on 5 GHz) |
| Upstream versions compared | XRP_MicroPython `c8fce80` (2026-10-14), XRPWeb `deeeca6` (2026-10-21), XRPCode `108010b` (2026-09-14) |

All numbers below come from short tests (seconds to a few minutes) at about 1 m range. We have not run long soak tests.

## Summary

| # | Problem | Where | Effect | Fixed upstream? |
|---|---|---|---|---|
| B1 | Robot always sends 200-byte BLE packets, ignoring the negotiated MTU | `ble/blerepl.py` | Output silently lost on Macs/iPhones (MTU 185); console looks dead at MTU 23 | No |
| B2 | Output uses BLE indications (one acknowledged packet at a time) | `ble/ble_uart_peripheral.py` | About 6 KB/s at best | No |
| B3 | Bluetooth becomes 4x slower once Wi-Fi has been turned on, and stays slow | Firmware / radio | About 1.5 KB/s | No |
| B4 | `waitingForTimer` is assigned without `global` | `ble/blerepl.py` | The intended 50 ms batching logic never runs | No |
| B5 | Output was buffered forever while no client was connected | `ble/blerepl.py` | Buffer can grow without limit (no stall reproduced) | Yes (our robot still has the old copy) |
| B6 | Received BLE packets are joined with `+=` on `Uint8Array` | Legacy XRPCode `js/repl.js:407` | Data turns into a comma-separated string | Yes, in XRPWeb |
| W1 | Sockets do not work from the second core (`_thread`), and the board then hangs on soft reset | Firmware | Robot needs a power cycle | Unknown |
| W2 | eduroam (WPA2-Enterprise) cannot be joined | Firmware | Use RedRover or a WPA2 password network | No |
| W3 | `socket.write()` can send only part of a buffer | Firmware (expected MicroPython behavior) | Large responses truncated unless the caller loops | Not a bug, but easy to get wrong |
| W4 | Default Wi-Fi power saving adds latency | Firmware default | Ping 78 ms instead of 12 ms under load | Configurable |
| O1 | The last-run program (`/law.py` or rewritten `/main.py`) runs on every boot | Official `main.py` / XRPWeb | Robot drives its motors on every reset | By design |
