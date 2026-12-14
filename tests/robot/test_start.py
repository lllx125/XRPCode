"""start.start(): Wi-Fi is skipped when the saved network is disabled (issue #89)."""
import sys
import types

from xrpcode import config, start


def _run(monkeypatch, wifi):
    """Run start() with `wifi` as the config's wifi entry; return the recorded calls."""
    calls = []
    monkeypatch.setattr(config, "load", lambda: {"wifi": wifi, "bluetooth_when_wifi": False})
    # Replace the modules start() imports lazily with recording stubs.
    netup = types.SimpleNamespace(join=lambda cfg, ms: calls.append("join") or False,
                                  off=lambda: calls.append("off"),
                                  wlan=lambda: types.SimpleNamespace(status=lambda: 0))
    monkeypatch.setattr("xrpcode.netup", netup, raising=False)
    monkeypatch.setitem(sys.modules, "xrpcode.netup", netup)
    monkeypatch.setattr(start, "_write_wifi_error", lambda cfg, err: None)
    start.start()
    return calls


def test_disabled_wifi_is_not_joined(monkeypatch):
    assert _run(monkeypatch, {"ssid": "x", "password": "", "enabled": False}) == []


def test_enabled_missing_joins_once(monkeypatch):
    assert _run(monkeypatch, {"ssid": "x", "password": ""}) == ["join", "off"]


def test_no_network_is_skipped(monkeypatch):
    assert _run(monkeypatch, None) == []
