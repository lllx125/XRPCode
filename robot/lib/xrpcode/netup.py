"""Wi-Fi join, hostname, power saving, reconnect."""

import time

import machine
import network

PM_NONE = 0xa11140          # W4: power saving adds ~70 ms latency
RECONNECT_MS = 10000

_wlan = None
_cfg = None
_timer = None


def wlan():
    """Module-level STA interface singleton."""
    global _wlan
    if _wlan is None:
        _wlan = network.WLAN(network.STA_IF)
    return _wlan


def join(cfg, wait_ms):
    """Join cfg["wifi"]; True when connected within wait_ms."""
    global _cfg
    _cfg = cfg
    w = cfg["wifi"]
    ssid, password = w["ssid"], w.get("password") or None
    try:  # best-effort mDNS name <name>.local; must precede activation
        from xrpcode import config
        network.hostname(config.name(cfg))
    except Exception:
        pass
    iface = wlan()
    already = False
    try:  # soft reset: the interface may already be joined
        already = iface.active() and iface.isconnected() and iface.config("ssid") == ssid
    except Exception:
        pass
    if not already:
        iface.active(True)
        iface.connect(ssid, password)
        t0 = time.ticks_ms()
        while not iface.isconnected():
            if time.ticks_diff(time.ticks_ms(), t0) > wait_ms:
                return False
            time.sleep_ms(100)
    iface.config(pm=PM_NONE)
    _start_reconnect()
    return True


def _check(_t):
    """Every 10 s: reconnect after loss (non-blocking, never waits)."""
    try:
        iface = wlan()
        if not iface.isconnected():
            w = _cfg["wifi"]
            iface.connect(w["ssid"], w.get("password") or None)
    except Exception:
        pass


def _start_reconnect():
    global _timer
    if _timer is None:
        _timer = machine.Timer(-1)
        _timer.init(period=RECONNECT_MS, mode=machine.Timer.PERIODIC, callback=_check)


def off():
    """Turn Wi-Fi off (failed boot join)."""
    try:
        wlan().active(False)
    except Exception:
        pass
