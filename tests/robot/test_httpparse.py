import pytest

from xrpcode.httpparse import BadRequest, RequestParser, response

RAW = (b"POST /xrp/console?client=a%2Db&takeover=1 HTTP/1.1\r\n"
       b"Host: x\r\nContent-Length: 3\r\nUpgrade: websocket\r\n\r\nabc")


def parse_all(chunks):
    p = RequestParser()
    req = None
    for c in chunks:
        req = p.feed(c) or req
    return req


def test_one_byte_chunks_equal_single_chunk():
    whole = parse_all([RAW])
    split = parse_all([RAW[i:i + 1] for i in range(len(RAW))])
    for r in (whole, split):
        assert r.method == "POST" and r.path == "/xrp/console"
        assert r.body == b"abc" and r.headers["upgrade"] == "websocket"
        assert r.query == {"client": "a-b", "takeover": "1"}
    assert vars(whole) == vars(split)


def test_incomplete_returns_none():
    assert RequestParser().feed(RAW[:-1]) is None


def test_plus_and_percent_utf8():
    r = parse_all([b"GET /p?n=a+b%C3%A9 HTTP/1.1\r\n\r\n"])
    assert r.query["n"] == "a bé"


def test_header_too_large():
    with pytest.raises(BadRequest):
        RequestParser().feed(b"GET / HTTP/1.1\r\nX: " + b"a" * 3000 + b"\r\n\r\n")
    with pytest.raises(BadRequest):  # no terminator yet, already too long
        RequestParser().feed(b"GET / HTTP/1.1\r\nX: " + b"a" * 3000)


def test_body_too_large_and_bad_line():
    with pytest.raises(BadRequest):
        RequestParser().feed(b"POST / HTTP/1.1\r\nContent-Length: 2000\r\n\r\n")
    with pytest.raises(BadRequest):
        RequestParser().feed(b"nonsense\r\n\r\n")


def test_response():
    out = response(204, {}, b"")
    assert out.startswith(b"HTTP/1.1 204") and b"Content-Length: 0" in out
    assert b"Connection: close" in out


def test_leftover_after_request():
    p = RequestParser()
    assert p.feed(b"GET / HTTP/1.1\r\n\r\n\x81\x00") is not None
    assert p.leftover() == b"\x81\x00"
