"""WsConsole + httpd.Conn with a fake socket (no network)."""
import socket
import struct

import pytest

from xrpcode import console, httpd, httpparse, runstate, ws

UPGRADE = ("GET /xrp/console?client=%s&takeover=%s HTTP/1.1\r\nUpgrade: websocket\r\n"
           "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")


class FakeSock:
    def __init__(self):
        self.inbox, self.out, self.closed = [], b"", False

    def setblocking(self, b): pass
    def setsockopt(self, *a): pass
    def recv(self, n): return self.inbox.pop(0) if self.inbox else None
    def write(self, b):
        self.out += bytes(b)
        return len(b)
    def close(self): self.closed = True


def masked(op, payload):
    m = b"abcd"
    return bytes([0x80 | op, 0x80 | len(payload)]) + m + bytes(c ^ m[i % 4] for i, c in enumerate(payload))


def connect(client, takeover=0, extra=b""):
    s = FakeSock()
    c = httpd.Conn(s)
    httpd._conns.append(c)
    req = c.parser.feed((UPGRADE % (client, takeover)).encode())
    console.accept(c, req)
    if extra:
        c.handler.on_data(extra)
    return s, c


def close_code(out):
    i = out.rindex(b"\x88")
    return struct.unpack(">H", out[i + 2:i + 4])[0]


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(console, "_lease_state", console._lease.Lease())
    monkeypatch.setattr(httpd, "_conns", [])
    monkeypatch.setattr(runstate, "_last_idle", None)
    c = console.WsConsole()
    monkeypatch.setattr(console, "_console", c)
    return c


def test_input_output_roundtrip(fresh):
    s, c = connect("c1", extra=masked(ws.BINARY, b"abc"))
    buf = bytearray(8)
    assert fresh.readinto(buf) == 3 and bytes(buf[:3]) == b"abc"
    assert fresh.readinto(buf) is None  # empty: None (not 0) and counted as idle read
    assert runstate._last_idle is not None
    fresh.write(b"hi")
    frames = s.out.split(b"\r\n\r\n", 1)[1]
    assert frames == ws.encode(ws.BINARY, b"hi")


def test_busy_takeover_and_same_client(fresh):
    s1, _ = connect("c1")
    s2, _ = connect("c2")
    assert close_code(s2.out) == 4001 and s2.closed
    s3, _ = connect("c2", takeover=1)
    assert close_code(s1.out) == 4002 and s1.closed and not s3.closed
    s4, _ = connect("c2")  # same client replaces without 4002
    assert close_code(s3.out) == 1000 and not s4.closed
    assert console.current_lease()["client_id"] == "c2"


def test_bad_client_id_and_bluetooth_mode(fresh, monkeypatch):
    s, _ = connect("bad%20id!")
    assert close_code(s.out) == 1008
    monkeypatch.setattr(console, "_console", None)
    s, _ = connect("c1")
    assert close_code(s.out) == 4003


def test_interrupt_frame_and_close_releases_lease(fresh, monkeypatch):
    calls = []
    monkeypatch.setattr(runstate, "interrupt", lambda: calls.append(1))
    s, c = connect("c1", extra=masked(ws.TEXT, b"I") + masked(ws.TEXT, b"x"))
    assert calls == [1]
    c.handler.on_data(masked(ws.CLOSE, b""))
    assert console.current_lease() is None and s.closed


def test_output_dropped_without_client_and_when_full(fresh):
    assert fresh.write(b"x" * 10) == 10  # no session: dropped
    s, c = connect("c1")
    s.write = lambda b: 0  # socket that never drains (would block)
    c.tx = b"stuck"
    fresh.write(b"y" * console.CONSOLE_TX_BUF)
    assert len(fresh._out) <= console.CONSOLE_TX_BUF
    fresh.write(b"z" * 100)
    assert fresh._out.endswith(b"z" * 100) and console.DROP_MARK in fresh._out


def test_http_route_and_bad_request():
    s = FakeSock()
    c = httpd.Conn(s)
    httpd._routes = lambda conn, req: httpparse.response(200, {}, req.path.encode())
    s.inbox.append(b"GET /a HTTP/1.1\r\n\r\n")
    c._on_readable(None)
    assert s.out.endswith(b"/a") and s.closed
    s2 = FakeSock(); c2 = httpd.Conn(s2); s2.inbox.append(b"junk\r\n\r\n"); c2._on_readable(None)
    assert s2.out.startswith(b"HTTP/1.1 400")


@pytest.fixture
def stdout(capsys):
    """Reads what console.announce wrote to stdout."""
    class Out:
        def getvalue(self):
            return capsys.readouterr().out
    return Out()


def test_usb_claim_busy_and_takeover(fresh, stdout):
    s, _ = connect("w1")
    assert console.claim("u1", "usb", False) == '{"r": "busy", "t": "wifi"}'
    assert console.claim("u1", "usb", True) == '{"r": "taken_over", "t": "usb"}'
    assert close_code(s.out) == 4002 and s.closed
    assert stdout.getvalue() == "\x1b]xrp;lease;usb;u1\x07"
    assert console.current_lease()["transport"] == "usb"
    assert fresh._session is None


def test_wifi_vs_usb_holder(fresh, stdout):
    assert console.claim("u1", "usb", False) == '{"r": "granted", "t": "usb"}'
    s, _ = connect("w1")
    assert close_code(s.out) == 4001
    s2, _ = connect("w1", takeover=1)
    assert not s2.closed and console.current_lease()["transport"] == "wifi"
    assert stdout.getvalue() == "\x1b]xrp;lease;wifi;w1\x07"


def test_release_rules_and_detach(fresh, stdout):
    console.claim("u1", "usb", False)
    console.release("other")
    assert console.current_lease()["client_id"] == "u1"
    console.release("u1")
    assert console.current_lease() is None
    # a Wi-Fi holder is not released by release()
    s, c = connect("w1")
    console.release("w1")
    assert console.current_lease()["client_id"] == "w1"
    # a detached socket does not release a lease USB took over (same id)
    console.claim("w1", "usb", True)
    fresh._detach(c.handler)
    assert console.current_lease()["transport"] == "usb"


def test_claim_invalid_id(fresh):
    assert console.claim("bad id", "usb", False) == '{"r":"busy","t":null}'
