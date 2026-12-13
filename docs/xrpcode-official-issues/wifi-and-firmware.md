# Wi-Fi and firmware

The official IDEs program the robot only over USB or Bluetooth. We tested whether the robot's Wi-Fi is good enough for our plan to program and control it over the local network, and recorded the firmware problems we hit along the way. The test setup is on the [overview page](index.md).

## Results that work

| Test | Result |
|---|---|
| Join RedRover (open network) | Connected in 0.8 s, DHCP address `10.49.x.x/16`, internet access works |
| Laptop on a different campus network (CornellCup-Web_5G, `10.48.x.x`) | Could still reach the robot (the campus routes between the two) |
| Laptop and robot both on RedRover: ping | ~8 ms average, 0% loss |
| Small HTTP request | Median ~25 ms, occasional spikes to ~220 ms |
| 100 KB HTTP download from the robot | ~0.34 s, about **290 KB/s** (about 50x the best Bluetooth rate) |

The robot only sees 2.4 GHz networks. At our test spot, CornellCup-Web was visible only on channel 2 at −81 dBm (weak), while RedRover was −69 to −74 dBm.

## W1. Sockets do not work from the second core, and the board then hangs

**What we did.** We started an HTTP server in a `_thread` (which runs on the RP2350's second core). The main core ran a test loop.

**Result.** The server never received a request; every browser request timed out. On the next soft reset, the board hung completely. USB serial (COM4) could not even be opened, and the robot needed a power cycle (unplug/replug).

**Likely cause.** The Wi-Fi driver and network stack are serviced on the first core, and the rp2 port does not support socket calls from the second core. In addition, a thread blocked inside `accept()` is not cleanly stopped by a soft reset.

**Consequence for our design.** The robot's network service must run on the main core. User programs must not block it, which is the main open engineering problem. We have not yet tested the reverse arrangement (server on the main core, user code in a thread) because it risks another hang.

## W2. eduroam cannot be used

eduroam uses WPA2-Enterprise (802.1X username and password). MicroPython's `network.WLAN` on this board only offers open and WPA/WPA2 password security (`SEC_OPEN`, `SEC_WPA_WPA2`) and has no enterprise options. Use RedRover, or a WPA2 network with a password, such as a personal hotspot set to 2.4 GHz.

## W3. `socket.write()` can send only part of the data

When sending a 200 KB response, our first test server called `write()` on 4 KB slices and ignored the return value. The browser never got a complete response. `write()` on a socket with a timeout can return fewer bytes than requested, and any robot-side service must loop until everything is sent:

```python
sent = 0
while sent < len(data):
    n = sock.write(view[sent:sent + 4096])   # may send less than 4096
    if n:
        sent += n
```

With that loop, a 100 KB response arrived intact in 0.3 s. This is normal MicroPython behavior, not a firmware bug, but it is easy to get wrong.

## W4. Wi-Fi power saving adds latency

By default the CYW43 radio uses power saving. While Bluetooth was busy, ping to the robot averaged 78 ms (max 321 ms, 2% loss). After `w.config(pm=w.PM_NONE)` it averaged 12 ms with 0% loss. A robot service that needs low latency should turn power saving off. The cost in battery life was not measured.

Wi-Fi and Bluetooth share one radio, so enabling Wi-Fi also slows Bluetooth (see [Bluetooth diagnosis, B3](bluetooth.md)).

## O1. The last program runs on every boot

The shipped official library `/main.py` does three things on every boot:

1. Starts the Bluetooth REPL (only when `os.dupterm(None, 0)` is free).
2. Runs `/law.py`, which was the last program run from the older IDE.
3. Imports `XRPLib.resetbot` to stop motors afterwards.

Current XRPWeb (and XRPCode) achieves the same run-on-boot behavior by rewriting `/main.py` on Run with a launcher that starts `ble.blerepl` if dupterm slot 0 is free, checks `/lib/ble/isrunning` (skipping the program and clearing the byte to `0x00` if it is `0x01`, set by STOP over Bluetooth), compiles and runs the last-run file, and imports `XRPLib.resetbot` in `finally`.

On our test robot, `/law.py` drives all four motors at full effort, so the robot spins every time it is reset or powered on. This is by design ("run on boot"), but anyone testing by resetting the robot should know about it. A Wi-Fi service started from `/boot.py` holds dupterm slot 0 before `/main.py` runs, so the launcher skips `ble.blerepl` while on Wi-Fi.

## Not yet tested

- Local names (`XRP.local` via mDNS) on campus networks.
- Personal hotspots (iPhone "Maximize Compatibility", Android 2.4 GHz band, WPA3).
- A network service on the main core while user code runs in a thread or blocks the main core.
- Many simultaneous viewers, long-duration stability, and Wi-Fi reconnection after signal loss.
