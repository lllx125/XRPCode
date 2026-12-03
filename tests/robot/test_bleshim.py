import sys

import pytest

from xrpcode import bleshim


@pytest.fixture(autouse=True)
def clean_modules():
    saved = {k: sys.modules.pop(k, None) for k in ("ble", "ble.blerepl")}
    yield
    for k in ("ble", "ble.blerepl"):
        sys.modules.pop(k, None)
        if saved[k] is not None:
            sys.modules[k] = saved[k]


def test_install_provides_standin():
    bleshim.install()
    from ble.blerepl import uart
    assert len(uart._connections) == 0
    uart.set_data_callback(lambda d: None)
    assert uart.write_data(b"x") is None
    assert uart.is_connected() is False


def test_install_keeps_real_module():
    real = object()
    sys.modules["ble.blerepl"] = real
    bleshim.install()
    assert sys.modules["ble.blerepl"] is real
