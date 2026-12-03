"""Pure RFC 6455 server side: handshake and framing for the console socket."""

import binascii
import hashlib
import struct

from xrpcode.httpparse import BadRequest

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
TEXT = 1
BINARY = 2
CLOSE = 8
PING = 9
PONG = 10
MAX_PAYLOAD = 4096


class ProtocolError(Exception):
    """Bad client frame; the caller closes with 1002 (1009 when too big)."""

    def __init__(self, msg, code=1002):
        Exception.__init__(self, msg)
        self.code = code


class Frame:
    def __init__(self, opcode, payload):
        self.opcode = opcode
        self.payload = payload


def accept_key(client_key):
    digest = hashlib.sha1((client_key + GUID).encode()).digest()
    return binascii.b2a_base64(digest).decode().strip()


def handshake_response(req):
    """101 response for an upgrade Request; BadRequest if it is not valid."""
    h = req.headers
    if "websocket" not in h.get("upgrade", "").lower():
        raise BadRequest("no upgrade")
    key = h.get("sec-websocket-key")
    if not key:
        raise BadRequest("no key")
    if h.get("sec-websocket-version") != "13":
        raise BadRequest("bad version")
    return ("HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            "Sec-WebSocket-Accept: %s\r\n\r\n" % accept_key(key)).encode()


def encode(opcode, payload):
    """One unmasked, final server frame."""
    n = len(payload)
    if n < 126:
        head = struct.pack("BB", 0x80 | opcode, n)
    elif n < 65536:
        head = struct.pack(">BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack(">BBQ", 0x80 | opcode, 127, n)
    return head + payload


def close_frame(code, reason=""):
    return encode(CLOSE, struct.pack(">H", code) + reason.encode())


class FrameParser:
    """Incremental parser for masked client frames."""

    def __init__(self):
        self._buf = b""
        self._msg_op = None   # opcode of an unfinished fragmented message
        self._msg = b""

    def feed(self, data):
        """Add bytes; return the list of complete Frames (may be empty)."""
        self._buf += data
        out = []
        while True:
            f = self._one()
            if f is None:
                return out
            out.append(f)

    def _one(self):
        # Loops until a full message frame is available or data runs out.
        while True:
            b = self._buf
            if len(b) < 2:
                return None
            fin = b[0] & 0x80
            op = b[0] & 0x0F
            if not b[1] & 0x80:
                raise ProtocolError("client frame not masked")
            n = b[1] & 0x7F
            pos = 2
            if n == 126:
                if len(b) < 4:
                    return None
                n = struct.unpack(">H", b[2:4])[0]
                pos = 4
            elif n == 127:
                if len(b) < 10:
                    return None
                n = struct.unpack(">Q", b[2:10])[0]
                pos = 10
            if n > MAX_PAYLOAD:
                raise ProtocolError("frame too large", 1009)
            if len(b) < pos + 4 + n:
                return None
            mask = b[pos:pos + 4]
            payload = bytearray(b[pos + 4:pos + 4 + n])
            for i in range(n):
                payload[i] ^= mask[i & 3]
            self._buf = b[pos + 4 + n:]
            payload = bytes(payload)
            if op >= 8:  # control frames are never fragmented
                if not fin or n > 125:
                    raise ProtocolError("bad control frame")
                return Frame(op, payload)
            if op == 0:  # continuation
                if self._msg_op is None:
                    raise ProtocolError("unexpected continuation")
                self._msg += payload
            else:
                self._msg_op = op
                self._msg = payload
            if len(self._msg) > MAX_PAYLOAD:
                raise ProtocolError("message too large", 1009)
            if fin:
                f = Frame(self._msg_op, self._msg)
                self._msg_op = None
                self._msg = b""
                return f
