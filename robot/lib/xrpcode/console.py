"""WsConsole: the os.dupterm stream backed by the console WebSocket."""

import io
import json
import os
import sys
import time

from xrpcode import httpd
from xrpcode import lease as _lease
from xrpcode import runstate
from xrpcode import ws

CONSOLE_TX_BUF = 8192
RX_BUF_MAX = 4096
CHUNK = 1024                 # bytes per outgoing frame
DROP_MARK = b"\r\n[output dropped]\r\n"
MP_STREAM_POLL = 3
MP_STREAM_POLL_RD = 1
MP_STREAM_POLL_WR = 4

_lease_state = _lease.Lease()
_console = None   # the singleton, set by install()


def _ms():
    try:
        return time.ticks_ms()
    except AttributeError:  # pragma: no cover (CPython)
        return int(time.time() * 1000)


class _Session:
    """One accepted console WebSocket."""

    def __init__(self, console, conn, client_id):
        self.console = console
        self.conn = conn
        self.client_id = client_id
        self.parser = ws.FrameParser()
        self.dead = False

    # called by httpd.Conn
    def on_data(self, data):
        try:
            frames = self.parser.feed(data)
        except ws.ProtocolError as e:
            self.console._finish(self, e.code, "protocol error")
            return
        for f in frames:
            if self.dead:
                return
            if f.opcode == ws.BINARY:
                self.console._rx_add(f.payload)
            elif f.opcode == ws.TEXT:
                if f.payload == b"I":
                    runstate.interrupt()
            elif f.opcode == ws.PING:
                self.conn.send(ws.encode(ws.PONG, f.payload))
            elif f.opcode == ws.CLOSE:
                self.console._finish(self, 1000, "")

    def on_close(self):
        self.console._detach(self)

    def on_drained(self):
        self.console._pump()

    def pump(self):
        self.console._pump()

    def has_output(self):
        return self.console._session is self and len(self.console._out) > 0


class WsConsole(io.IOBase):
    def __init__(self):
        self._rx = b""    # console input from the client
        self._out = b""   # console output not yet framed
        self._session = None

    # ---- dupterm stream interface ------------------------------------
    def readinto(self, buf):
        if not self._rx:
            runstate.note_idle_read()
            return None  # non-blocking; 0 would mean EOF and detach us
        n = min(len(buf), len(self._rx))
        buf[:n] = self._rx[:n]
        self._rx = self._rx[n:]
        return n

    def write(self, buf):
        n = len(buf)
        s = self._session
        if s is None:
            return n  # nobody attached: drop
        if len(self._out) + n > CONSOLE_TX_BUF:
            # Slow down the program instead of growing memory: flush for up to 1 s.
            t0 = _ms()
            while len(self._out) + n > CONSOLE_TX_BUF and (_ms() - t0) & 0x3FFFFFFF < 1000:
                s.conn.flush()
                self._pump()
            if len(self._out) + n > CONSOLE_TX_BUF:
                keep = max(0, CONSOLE_TX_BUF - n - len(DROP_MARK))
                self._out = self._out[len(self._out) - keep:] + DROP_MARK
        self._out += bytes(buf)
        self._pump()
        if self._out:
            httpd.kick()
        return n

    def ioctl(self, op, arg):
        if op == MP_STREAM_POLL:
            # Polls are not idle reads (XPP polls every 20 ms while a program runs).
            return (MP_STREAM_POLL_RD if self._rx else 0) & arg | (MP_STREAM_POLL_WR & arg)
        return 0

    # ---- internals ----------------------------------------------------
    def _rx_add(self, data):
        room = RX_BUF_MAX - len(self._rx)
        if room > 0:
            self._rx += bytes(data[:room])

    def _pump(self):
        """Move queued output into the connection as frames while tx is empty."""
        s = self._session
        if s is None or s.dead:
            return
        try:
            while self._out and not s.conn.tx:
                chunk = self._out[:CHUNK]
                self._out = self._out[CHUNK:]
                s.conn.send(ws.encode(ws.BINARY, chunk))
        except Exception:
            pass

    def _detach(self, session):
        """Socket gone: release the lease and drop output until the next client."""
        session.dead = True
        if self._session is session:
            self._session = None
            self._out = b""
            # Only a Wi-Fi lease belongs to a socket: if USB/Bluetooth took the
            # lease over (same or other id), this socket must not release it.
            cur = _lease_state.current(_ms())
            if cur is not None and cur["client_id"] == session.client_id \
                    and cur["transport"] == "wifi":
                _lease_state.release(session.client_id)

    def _finish(self, session, code, reason):
        """Close a session with a close frame."""
        if session.dead:
            return
        self._detach(session)
        session.conn.send(ws.close_frame(code, reason))
        session.conn.close_when_sent()

    def accept(self, conn, req):
        """Console WebSocket upgrade (called by the HTTP route)."""
        conn.send(ws.handshake_response(req))  # BadRequest propagates to the route
        cid = req.query.get("client", "")
        sess = _Session(self, conn, cid)
        conn.handler = sess
        if not _lease.valid_client_id(cid):
            sess.dead = True
            conn.send(ws.close_frame(1008, "bad client id"))
            conn.close_when_sent()
            return
        res = _lease_state.request(cid, req.query.get("takeover") == "1", _ms(), "wifi")
        if res == "busy":
            sess.dead = True
            conn.send(ws.close_frame(4001, "busy"))
            conn.close_when_sent()
            return
        old = self._session
        if old is not None:
            # Detach first so the old socket's on_close does not release the new lease.
            old.dead = True
            self._session = None
            old.conn.send(ws.close_frame(4002 if res == "taken_over" else 1000,
                                         "taken_over" if res == "taken_over" else ""))
            old.conn.close_when_sent()
        self._session = sess
        self._out = b""
        if res == "taken_over":
            announce("wifi", cid)  # tell a USB/Bluetooth terminal it lost control


def install():
    """Create the singleton and attach it as dupterm slot 0."""
    global _console
    _console = WsConsole()
    os.dupterm(_console, 0)
    runstate.input_sink = _console._rx_add
    return _console


def accept(conn, req):
    """Route handler for GET /xrp/console. Returns None (connection taken over)."""
    if _console is None:
        # Bluetooth owns the console slot: accept, then refuse with 4003.
        conn.send(ws.handshake_response(req))
        conn.handler = _Refuse()
        conn.send(ws.close_frame(4003, "bluetooth_console"))
        conn.close_when_sent()
        return None
    _console.accept(conn, req)
    return None


def announce(transport, client_id):
    """Write the lease-change notice (an OSC escape) to stdout (USB + wireless console)."""
    try:
        sys.stdout.write("\x1b]xrp;lease;%s;%s\x07" % (transport, client_id))
    except Exception:
        pass


def claim(client_id, transport, takeover):
    """Claim the lease over USB/Bluetooth (REPL snippet). Returns a JSON string."""
    if not _lease.valid_client_id(client_id):
        return '{"r":"busy","t":null}'
    res = _lease_state.request(client_id, bool(takeover), _ms(), transport)
    if res == "taken_over":
        if _lease_state.previous_transport == "wifi" and _console is not None:
            old = _console._session
            if old is not None:
                # Detach first so the old socket does not release the new lease.
                old.dead = True
                _console._session = None
                _console._out = b""
                old.conn.send(ws.close_frame(4002, "taken_over"))
                old.conn.close_when_sent()
        announce(transport, client_id)
    cur = _lease_state.current(_ms())
    return json.dumps({"r": res, "t": cur["transport"] if cur else None})


def release(client_id):
    """Release the lease if client_id holds it over USB or Bluetooth."""
    cur = _lease_state.current(_ms())
    if cur is not None and cur["client_id"] == client_id and cur["transport"] != "wifi":
        _lease_state.release(client_id)


def current_lease():
    """Controller info for /xrp/status."""
    return _lease_state.current(_ms())


class _Refuse:
    """Handler of a socket that is only waiting to be closed."""

    def on_data(self, data):
        pass

    def on_close(self):
        pass

    def on_drained(self):
        pass

    def pump(self):
        pass

    def has_output(self):
        return False
