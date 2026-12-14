"""Boot sequence of the XRPCode robot service (called by /boot.py)."""

import json
import sys
import time

from xrpcode import config

HTTP_PORT = 80
BOOT_WIFI_WAIT_MS = 8000
MAX_HTTP_CLIENTS = 3
CONSOLE_TX_BUF = 8192
IDLE_POLL_MS = 60

CORS = {"Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Cache-Control": "no-store"}

_cfg = None
_xrplib = None  # cached by _read_xrplib
_xrplib_read = False


def _firmware():
    v = sys.implementation.version
    s = ".".join(str(x) for x in v[:3])
    if len(v) > 3:
        s += "-preview"  # same rule as Connection's SNIPPET_INFO
    return s


def _read_xrplib():
    """Text between the first pair of quotes in version.py (never imported)."""
    global _xrplib, _xrplib_read
    if not _xrplib_read:
        _xrplib_read = True
        try:
            with open("/lib/XRPLib/version.py") as f:
                t = f.read()
            # first quote character of either kind, then its partner
            starts = [i for i in (t.find("'"), t.find('"')) if i >= 0]
            a = min(starts)
            _xrplib = t[a + 1:t.index(t[a], a + 1)]
        except Exception:
            _xrplib = None
    return _xrplib


def _service_version():
    try:
        with open("/lib/xrpcode/VERSION") as f:
            return f.read().strip()
    except Exception:
        return None


def status():
    """The JSON dict of GET /xrp/status (<= 512 bytes)."""
    from xrpcode import console, netup, runstate
    w = netup.wlan()
    try:
        rssi = w.status("rssi")
    except Exception:
        rssi = None
    return {
        "id": config.robot_id(), "short_id": config.short_id(), "name": config.name(_cfg),
        "model": sys.implementation._machine, "firmware": _firmware(),
        "xrplib": _read_xrplib(), "service": _service_version(),
        "wifi": {"ssid": _cfg["wifi"]["ssid"], "ip": w.ifconfig()[0], "rssi": rssi},
        "controller": console.current_lease(),
        "running": runstate.running(),
        "uptime_ms": time.ticks_ms(),
    }


def _routes(conn, req):
    """Dispatch a request: bytes to send, or None if the route took over."""
    from xrpcode import console, httpparse, identify, netup, page, ws
    path = req.path
    if req.method == "OPTIONS" and path.startswith("/xrp/"):
        return httpparse.response(204, CORS, b"")
    if req.method == "GET" and path == "/":
        w = netup.wlan()
        body = page.html(config.name(_cfg), config.short_id(), w.ifconfig()[0])
        return httpparse.response(200, {"Content-Type": "text/html; charset=utf-8",
                                        "Cache-Control": "no-store"}, body)
    if req.method == "GET" and path == "/xrp/status":
        h = dict(CORS)
        h["Content-Type"] = "application/json"
        return httpparse.response(200, h, json.dumps(status()).encode())
    if req.method == "POST" and path == "/xrp/identify":
        identify.blink(3000)
        return httpparse.response(204, CORS, b"")
    if req.method == "GET" and path == "/xrp/console" and "upgrade" in req.headers:
        try:
            return console.accept(conn, req)
        except httpparse.BadRequest:
            return httpparse.response(400, CORS, b"")
    return httpparse.response(404, CORS, b"")


def start():
    """Boot sequence; see specs/xrp-local.md. Called by /boot.py."""
    global _cfg
    cfg = _cfg = config.load()
    w = cfg.get("wifi")
    # No saved network, or Wi-Fi turned off from the Connection tab (`enabled: false`, the
    # network is kept): stay off so the official main.py starts Bluetooth as usual.
    if not w or not w.get("ssid") or w.get("enabled") is False:
        return
    from xrpcode import netup
    ok = False
    try:
        ok = netup.join(cfg, BOOT_WIFI_WAIT_MS)
    except Exception as e:
        _write_wifi_error(cfg, repr(e))
    if not ok:
        _write_wifi_error(cfg, None)
        netup.off()
        return
    from xrpcode import bleshim, console, httpd, runstate
    if not cfg.get("bluetooth_when_wifi"):
        console.install()
        bleshim.install()
    runstate.install()
    httpd.start(HTTP_PORT, _routes)


def _write_wifi_error(cfg, err):
    try:
        from xrpcode import netup
        try:
            st = netup.wlan().status()
        except Exception:
            st = None
        d = {"status": st, "ssid": cfg["wifi"]["ssid"]}
        if err:
            d["error"] = err
        with open("/lib/xrpcode/last_wifi_error.txt", "w") as f:
            f.write(json.dumps(d))
    except Exception:
        pass
