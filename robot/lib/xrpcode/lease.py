"""Pure controller lease: at most one client id (on any transport) controls the robot."""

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
        self._transport = None
        self._since = 0
        # Holder's transport just before the last request that returned "taken_over".
        self.previous_transport = None

    def request(self, client_id, takeover, now_ms, transport="wifi"):
        """Returns "granted", "replaced_same", "taken_over" or "busy"."""
        if self._holder is None:
            result = "granted"
        elif self._holder == client_id:
            result = "replaced_same"
        elif takeover:
            result = "taken_over"
            self.previous_transport = self._transport
        else:
            return "busy"
        if result != "replaced_same":
            self._since = now_ms
        self._holder = client_id
        self._transport = transport  # a same-id request may move to another transport
        return result

    def release(self, client_id):
        if self._holder == client_id:
            self._holder = None
            self._transport = None

    def current(self, now_ms):
        if self._holder is None:
            return None
        # ticks wrap at 2**30 on MicroPython
        return {"client_id": self._holder,
                "since_ms": (now_ms - self._since) & 0x3FFFFFFF,
                "transport": self._transport}
