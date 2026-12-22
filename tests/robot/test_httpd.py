"""httpd accept/receive with fake sockets (#203)."""
import pytest

from xrpcode import httpd


class FakeSock:
    """Non-blocking socket whose receive callback never fires."""

    def __init__(self, *chunks):
        self.inbox, self.out, self.closed = list(chunks), b"", False

    def setblocking(self, b): pass
    def setsockopt(self, *a): pass
    def recv(self, n):
        if not self.inbox:
            raise OSError(11)
        return self.inbox.pop(0)
    def write(self, b):
        self.out += bytes(b)
        return len(b)
    def close(self): self.closed = True


class FakeListener:
    def __init__(self, *socks): self.socks = list(socks)
    def accept(self):
        if not self.socks:
            raise OSError(11)
        return self.socks.pop(0), ("10.0.0.2", 1)


@pytest.fixture(autouse=True)
def server(monkeypatch):
    monkeypatch.setattr(httpd, "_routes", lambda conn, req: b"OK")
    httpd._conns.clear()
    yield
    httpd._conns.clear()


def accept(monkeypatch, sock):
    monkeypatch.setattr(httpd, "_listener", FakeListener(sock))
    httpd._accept(None)


def test_request_that_arrived_before_the_handler_is_answered(monkeypatch):
    s = FakeSock(b"GET /xrp/status HTTP/1.1\r\n", b"Host: x\r\n\r\n")
    accept(monkeypatch, s)
    assert s.out == b"OK" and s.closed and not httpd._conns


def test_missed_callback_is_found_by_the_timer(monkeypatch):
    s = FakeSock()
    accept(monkeypatch, s)
    assert httpd._conns and not s.closed
    s.inbox.append(b"GET / HTTP/1.1\r\n\r\n")
    httpd._tick(None)
    assert s.out == b"OK" and s.closed
