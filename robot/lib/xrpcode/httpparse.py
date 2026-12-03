"""Pure HTTP request parsing (runs on MicroPython and CPython).

Incremental: feed() the bytes as they arrive; a Request is returned once the
header block and the Content-Length body are complete.
"""

MAX_HEADER = 2048  # bytes of request line + headers
MAX_BODY = 1024    # bytes of request body


class BadRequest(Exception):
    pass


class Request:
    def __init__(self, method, path, query, headers, body):
        self.method = method    # "GET", "POST", ...
        self.path = path        # without the query string
        self.query = query      # dict[str, str], URL-decoded
        self.headers = headers  # dict, lowercase keys
        self.body = body        # bytes


def _hexval(c):
    """Value of one hex digit (int byte), or -1."""
    if 48 <= c <= 57:
        return c - 48
    if 65 <= c <= 70:
        return c - 55
    if 97 <= c <= 102:
        return c - 87
    return -1


def unquote(s):
    """URL-decode a str: %XX (UTF-8) and '+' -> space."""
    raw = s.encode()
    out = bytearray()
    i = 0
    n = len(raw)
    while i < n:
        c = raw[i]
        if c == 43:  # '+'
            out.append(32)
        elif c == 37 and i + 2 < n and _hexval(raw[i + 1]) >= 0 and _hexval(raw[i + 2]) >= 0:
            out.append(_hexval(raw[i + 1]) * 16 + _hexval(raw[i + 2]))
            i += 2
        else:
            out.append(c)
        i += 1
    return bytes(out).decode()


def parse_query(qs):
    q = {}
    for part in qs.split("&"):
        if not part:
            continue
        k, _, v = part.partition("=")
        q[unquote(k)] = unquote(v)
    return q


class RequestParser:
    def __init__(self):
        self._buf = b""
        self._head = None  # (method, path, query, headers) once parsed
        self._need = 0     # body bytes still expected

    def feed(self, data):
        """Add bytes; return a Request when complete, else None."""
        self._buf += data
        if self._head is None:
            end = self._buf.find(b"\r\n\r\n")
            if end < 0:
                if len(self._buf) > MAX_HEADER:
                    raise BadRequest("header too large")
                return None
            if end > MAX_HEADER:
                raise BadRequest("header too large")
            self._head = self._parse_head(self._buf[:end])
            self._buf = self._buf[end + 4:]
            try:
                self._need = int(self._head[3].get("content-length", "0"))
            except ValueError:
                raise BadRequest("bad content-length")
            if self._need < 0 or self._need > MAX_BODY:
                raise BadRequest("body too large")
        if len(self._buf) < self._need:
            return None
        method, path, query, headers = self._head
        return Request(method, path, query, headers, self._buf[:self._need])

    @staticmethod
    def _parse_head(block):
        try:
            lines = block.decode().split("\r\n")
        except Exception:
            raise BadRequest("not text")
        parts = lines[0].split(" ")
        if len(parts) != 3 or not parts[2].startswith("HTTP/") or not parts[1].startswith("/"):
            raise BadRequest("bad request line")
        target = parts[1]
        path, _, qs = target.partition("?")
        headers = {}
        for line in lines[1:]:
            k, sep, v = line.partition(":")
            if not sep:
                raise BadRequest("bad header")
            headers[k.strip().lower()] = v.strip()
        return (parts[0], path, parse_query(qs), headers)

    def leftover(self):
        """Bytes received after the request (e.g. early WebSocket data)."""
        return self._buf[self._need:]


_REASONS = {200: "OK", 101: "Switching Protocols", 204: "No Content",
            400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed"}


def response(status, headers, body):
    """HTTP/1.1 response bytes with Content-Length and Connection: close."""
    lines = ["HTTP/1.1 %d %s" % (status, _REASONS.get(status, "OK"))]
    for k, v in headers.items():
        lines.append("%s: %s" % (k, v))
    lines.append("Content-Length: %d" % len(body))
    lines.append("Connection: close")
    return ("\r\n".join(lines) + "\r\n\r\n").encode() + body
