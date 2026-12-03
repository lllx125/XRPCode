"""Blink the on-board LED so a user can find a robot."""

import machine

_timer = None
_count = 0
_restore = 0
_led = None


def _tick(_):
    global _count, _timer
    _count -= 1
    if _count <= 0:
        _timer.deinit()  # timers only run while needed
        _timer = None
        _led.value(_restore)
    else:
        _led.value(1 - _led.value())


def blink(ms=3000):
    """Toggle the LED every 250 ms for `ms`, then restore it. Returns at once."""
    global _timer, _count, _restore, _led
    if _timer is not None:  # already blinking: just extend
        _count = ms // 250
        return
    _led = machine.Pin("LED", machine.Pin.OUT)
    _restore = _led.value()
    _count = ms // 250
    _timer = machine.Timer(-1)
    _timer.init(period=250, mode=machine.Timer.PERIODIC, callback=_tick)
