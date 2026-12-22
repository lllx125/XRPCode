"""Non-blocking HTTP server driven by socket callbacks (no threads, no asyncio).

MicroPython runs socket handlers (setsockopt SO_REGISTER_HANDLER = 20) as
scheduled callbacks between bytecodes of the running program, so the server
answers while user code runs. Handlers are short, never block and catch every
exception (an uncaught one would be raised inside the user's program).
"""

import socket

import machine

from xrpcode import httpparse

SO_REGISTER_HANDLER = 20
MAX_HTTP_CLIENTS = 3
REQUEST_TIMEOUT_MS = 3000   # plain connection: complete request within 3 s
TX_STALL_MS = 5000          # output that cannot drain for this long closes the conn
TICK_MS = 20                # flush timer period
MAX_READS = 4               # recv calls per callback (keeps the callback short)

try:
    from time import ticks_ms, ticks_diff
except ImportError:  # pragma: no cover
    import time

    def ticks_ms():
        return int(time.time() * 1000)

    def ticks_diff(a, b):
        return a - b

_conns = []
_listener = None
_routes = None
_timer = None


class Conn:
    """One accepted connection."""

    def __init__(self, sock):
        self.sock = sock
        self.tx = b""                 # queued output (bytes: MicroPython bytearray has no del-slice)
        self.parser = httpparse.RequestParser()
        self.handler = None            # WebSocket session: on_data(bytes), on_close()
        self.opened = ticks_ms()
        self.tx_since = None           # when tx last became non-empty / progressed
        self.close_after_send = False
        self.closed = False
        sock.setblocking(False)
        sock.setsockopt(socket.SOL_SOCKET, SO_REGISTER_HANDLER, self._on_readable)

    # ---- output -------------------------------------------------------
    def send(self, data):
        """Queue bytes and write as much as the socket accepts now."""
        if self.closed:
            return
        self.tx += data
        self.flush()

    def flush(self):
        """Write queued bytes, looping on partial writes (W3)."""
        if self.closed:
            return
        try:
            while self.tx:
                n = self.sock.write(self.tx)
                if not n:
                    break  # would block; the timer retries
                self.tx = self.tx[n:]
                self.tx_since = ticks_ms()
        except OSError:
            self.close()
            return
        if self.handler is not None:
            try:
                self.handler.on_drained()
            except Exception:
                pass
        if self.tx:
            if self.tx_since is None:
                self.tx_since = ticks_ms()
            kick()
        else:
            self.tx_since = None
            if self.close_after_send:
                self.close()

    def close_when_sent(self):
        self.close_after_send = True
        self.flush()

    def pending(self):
        """Does this connection need the flush timer?"""
        if self.tx:
            return True
        return self.handler is not None and self.handler.has_output()

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.sock.setsockopt(socket.SOL_SOCKET, SO_REGISTER_HANDLER, None)
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass
        if self in _conns:
            _conns.remove(self)
        if self.handler is not None:
            try:
                self.handler.on_close()
            except Exception:
                pass
            self.handler = None

    # ---- input --------------------------------------------------------
    def _on_readable(self, _sock):
        """Read everything that has arrived (also called without a callback, see _accept)."""
        try:
            for _ in range(MAX_READS):
                if self.closed or self.close_after_send:
                    return
                try:
                    data = self.sock.recv(1024)
                except OSError:
                    return  # EAGAIN: nothing to read
                if data is None:
                    return
                if not data:  # peer closed
                    self.close()
                    return
                self._on_input(data)
        except Exception:
            self.close()

    def _on_input(self, data):
        if self.handler is not None:
            self.handler.on_data(data)
            return
        try:
            req = self.parser.feed(data)
        except httpparse.BadRequest:
            self.send(httpparse.response(400, {}, b""))
            self.close_when_sent()
            return
        if req is not None:
            self._dispatch(req)

    def _dispatch(self, req):
        out = _routes(self, req)
        if self.handler is not None:  # upgraded to WebSocket
            rest = self.parser.leftover()
            if rest:
                self.handler.on_data(rest)
            kick()
            return
        if out is not None:
            self.send(out)
        self.close_when_sent()


def _accept(_sock):
    try:
        while True:
            try:
                res = _listener.accept()
            except OSError:
                return
            sock = res[0]
            if len(_conns) >= MAX_HTTP_CLIENTS:
                # Free a slot by dropping the oldest plain HTTP connection.
                old = [c for c in _conns if c.handler is None]
                if not old:
                    sock.close()
                    continue
                old[0].close()
            c = Conn(sock)
            _conns.append(c)
            kick()
            # The request may have arrived before the receive handler was set; such
            # data triggers no callback, so look once now (#203).
            c._on_readable(sock)
    except Exception:
        pass


def _tick(_t):
    """20 ms timer: retry blocked writes, expire stuck connections."""
    try:
        now = ticks_ms()
        for c in list(_conns):
            if c.handler is None and ticks_diff(now, c.opened) > REQUEST_TIMEOUT_MS and not c.tx:
                c.close()  # request never completed
                continue
            if c.handler is None and not c.tx:
                c._on_readable(None)  # in case a receive callback was missed (#203)
                if c.closed:
                    continue
            if c.tx or c.handler is not None:
                if c.handler is not None:
                    try:
                        c.handler.pump()  # let the console move queued output into tx
                    except Exception:
                        pass
                c.flush()
                if (not c.closed and c.tx and c.tx_since is not None
                        and ticks_diff(now, c.tx_since) > TX_STALL_MS):
                    c.close()
        if not _needs_timer():
            _stop_timer()
    except Exception:
        pass


def _needs_timer():
    for c in _conns:
        if c.handler is None or c.pending():
            return True
    return False


def kick():
    """Make sure the flush timer runs (only while something needs it)."""
    global _timer
    if _timer is None:
        _timer = machine.Timer(-1)
        _timer.init(period=TICK_MS, mode=machine.Timer.PERIODIC, callback=_tick)


def _stop_timer():
    global _timer
    if _timer is not None:
        _timer.deinit()
        _timer = None


def start(port, routes):
    """Listen on `port`; routes(conn, req) -> response bytes, or None when
    the route took the connection over (WebSocket)."""
    global _listener, _routes
    _routes = routes
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", port))
    s.listen(2)
    s.setblocking(False)
    s.setsockopt(socket.SOL_SOCKET, SO_REGISTER_HANDLER, _accept)
    _listener = s
