"""Pure controller lease: at most one Wi-Fi client id controls the robot."""

ID_CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"


def valid_client_id(cid):
    """1-64 characters of [0-9a-zA-Z_-]."""
    if not cid or len(cid) > 64:
        return False
    for ch in cid:
        if ch not in ID_CHARS:
            return False
    return True


class Lease:
    def __init__(self):
        self._holder = None
        self._since = 0

    def request(self, client_id, takeover, now_ms):
        """Returns "granted", "replaced_same", "taken_over" or "busy"."""
        if self._holder is None:
            result = "granted"
        elif self._holder == client_id:
            result = "replaced_same"
        elif takeover:
            result = "taken_over"
        else:
            return "busy"
        if result != "replaced_same":
            self._since = now_ms
        self._holder = client_id
        return result

    def release(self, client_id):
        if self._holder == client_id:
            self._holder = None

    def current(self, now_ms):
        if self._holder is None:
            return None
        # ticks wrap at 2**30 on MicroPython
        return {"client_id": self._holder,
                "since_ms": (now_ms - self._since) & 0x3FFFFFFF}
