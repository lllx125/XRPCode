"""Stand-in for ble.blerepl in Wi-Fi mode.

Stops the official XRPLib from starting the Bluetooth console on top of the
Wi-Fi console (the real blerepl would call os.dupterm(stream, 0)).
"""

import sys


class _NoBle:
    _connections = ()  # empty: Puppet in AUTO mode picks USB_STDIO (our console)

    def set_data_callback(self, cb):
        pass

    def write_data(self, data):
        pass

    def is_connected(self):
        return False


class _Shim:
    """Module-like object; plain attribute holder."""

    def __init__(self):
        self.uart = _NoBle()


def install():
    if "ble.blerepl" in sys.modules:
        return
    shim = _Shim()
    sys.modules["ble.blerepl"] = shim
    if "ble" not in sys.modules:
        sys.modules["ble"] = _Shim()
