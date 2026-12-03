"""Is user code running? Decided without hooks in user programs.

The waiting REPL keeps reading the console stream (WsConsole.readinto on an
empty buffer, ~32000 times per second); a running program never does.
"""

import sys
import time

try:
    _now = time.ticks_ms
    _diff = time.ticks_diff
except AttributeError:  # CPython (tests replace _now anyway)
    def _now():
        return int(time.time() * 1000)

    def _diff(a, b):
        return a - b

try:
    import micropython
except ImportError:  # pragma: no cover
    micropython = None

IDLE_POLL_MS = 60       # no idle read for this long means "running"
DEBOUNCE_MS = 100       # repeated interrupt requests inside this window are ignored

_last_idle = None       # ticks of the last idle read; None before the first
_last_interrupt = None
input_sink = None       # set by console: callable(bytes) -> puts bytes into the console input


def install():
    """Nothing to set up; exists so start.py documents the order."""


def note_idle_read():
    """Called by WsConsole.readinto when it finds its buffer empty (cheap)."""
    global _last_idle
    _last_idle = _now()


def running():
    """True while user code (or the official main.py) is executing."""
    if _last_idle is None:
        return True  # before the first REPL poll main.py may still be running
    return _diff(_now(), _last_idle) > IDLE_POLL_MS


def _raise_kbd(_):
    # An exception raised in a scheduled callback propagates into the
    # interrupted program.
    raise KeyboardInterrupt()


def _stop_puppet():
    """Stop XPP stdin polling (turns Ctrl-C back on) if the library is loaded."""
    try:
        mod = sys.modules.get("XRPLib.puppet")
        if mod is None:
            return
        inst = getattr(mod.Puppet, "_DEFAULT_PUPPET_INSTANCE", None)
        if inst is not None:
            inst.stop()
    except Exception:
        pass


def interrupt():
    """Handle the Wi-Fi console's "I" text frame."""
    global _last_interrupt
    if running():
        now = _now()
        if _last_interrupt is not None and _diff(now, _last_interrupt) < DEBOUNCE_MS:
            return
        _last_interrupt = now
        _stop_puppet()
        try:
            micropython.schedule(_raise_kbd, None)
        except Exception:
            pass
    elif input_sink is not None:
        input_sink(b"\x03")  # the REPL or input() handles it as Ctrl-C
