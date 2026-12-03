import os
import struct

import pytest

from xrpcode import ws
from xrpcode.httpparse import BadRequest, Request


def masked(opcode, payload, fin=True):
    """Client-side masked frame."""
    n = len(payload)
    b0 = (0x80 if fin else 0) | opcode
    if n < 126:
        head = struct.pack("BB", b0, 0x80 | n)
    elif n < 65536:
        head = struct.pack(">BBH", b0, 0x80 | 126, n)
    else:
        head = struct.pack(">BBQ", b0, 0x80 | 127, n)
    mask = os.urandom(4)
    return head + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(payload))


def decode(data):
    """Test-side decoder of an unmasked server frame -> (opcode, payload)."""
    op = data[0] & 0x0F
    n = data[1]
    pos = 2
    if n == 126:
        n = struct.unpack(">H", data[2:4])[0]
        pos = 4
    elif n == 127:
        n = struct.unpack(">Q", data[2:10])[0]
        pos = 10
    assert len(data) == pos + n
    return op, data[pos:]


def test_accept_key_rfc_example():
    assert ws.accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="


def test_handshake():
    hdr = {"upgrade": "websocket", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
           "sec-websocket-version": "13"}
    out = ws.handshake_response(Request("GET", "/xrp/console", {}, hdr, b""))
    assert out.startswith(b"HTTP/1.1 101") and b"s3pPLMBiTxaQ9kYGzzhZRbK+xOo=" in out
    bad = dict(hdr, **{"sec-websocket-version": "8"})
    with pytest.raises(BadRequest):
        ws.handshake_response(Request("GET", "/", {}, bad, b""))
    with pytest.raises(BadRequest):
        ws.handshake_response(Request("GET", "/", {}, {}, b""))


@pytest.mark.parametrize("n", [0, 125, 126, 4096])
def test_masked_frames_parse(n):
    payload = bytes(i % 251 for i in range(n))
    frames = ws.FrameParser().feed(masked(ws.BINARY, payload))
    assert len(frames) == 1 and frames[0].opcode == ws.BINARY and frames[0].payload == payload


def test_too_large():
    with pytest.raises(ws.ProtocolError) as e:
        ws.FrameParser().feed(masked(ws.BINARY, b"x" * 4097))
    assert e.value.code == 1009


def test_split_at_every_byte_boundary():
    data = masked(ws.TEXT, b"I") + masked(ws.BINARY, b"x" * 200)
    p = ws.FrameParser()
    got = []
    for i in range(len(data)):
        got += p.feed(data[i:i + 1])
    assert [(f.opcode, len(f.payload)) for f in got] == [(ws.TEXT, 1), (ws.BINARY, 200)]


def test_fragmentation_and_unmasked_rejected():
    data = masked(ws.BINARY, b"ab", fin=False) + masked(0, b"cd")
    f = ws.FrameParser().feed(data)
    assert f[0].payload == b"abcd" and f[0].opcode == ws.BINARY
    with pytest.raises(ws.ProtocolError):
        ws.FrameParser().feed(b"\x82\x01x")


@pytest.mark.parametrize("n", [0, 125, 126, 65535, 70000])
def test_encode_roundtrip(n):
    payload = bytes(i % 256 for i in range(n))
    assert decode(ws.encode(ws.BINARY, payload)) == (ws.BINARY, payload)


def test_close_frame():
    op, p = decode(ws.close_frame(4001, "busy"))
    assert op == ws.CLOSE and struct.unpack(">H", p[:2])[0] == 4001 and p[2:] == b"busy"
