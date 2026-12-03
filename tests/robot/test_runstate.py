import sys
import types

import pytest

from xrpcode import runstate


class Clock:
    t = 1000


@pytest.fixture(autouse=True)
def fake(monkeypatch):
    clock = Clock()
    clock.t = 1000
    monkeypatch.setattr(runstate, "_now", lambda: clock.t)
    monkeypatch.setattr(runstate, "_last_idle", None)
    monkeypatch.setattr(runstate, "_last_interrupt", None)
    scheduled = []
    monkeypatch.setattr(runstate.micropython, "schedule", lambda f, a: scheduled.append(f))
    sink = []
    monkeypatch.setattr(runstate, "input_sink", sink.append)
    monkeypatch.delitem(sys.modules, "XRPLib.puppet", raising=False)
    return clock, scheduled, sink


def test_running_follows_idle_reads(fake):
    clock, _, _ = fake
    assert runstate.running() is True  # before the first idle read
    runstate.note_idle_read()
    assert runstate.running() is False
    clock.t += 60
    assert runstate.running() is False
    clock.t += 1  # 61 ms without an idle read
    assert runstate.running() is True
    runstate.note_idle_read()
    assert runstate.running() is False


def test_interrupt_while_running(fake, monkeypatch):
    clock, scheduled, sink = fake
    stopped = []

    class Puppet:
        _DEFAULT_PUPPET_INSTANCE = types.SimpleNamespace(stop=lambda: stopped.append(1))

    monkeypatch.setitem(sys.modules, "XRPLib.puppet", types.SimpleNamespace(Puppet=Puppet))
    runstate.note_idle_read()
    clock.t += 200  # running
    runstate.interrupt()
    assert stopped == [1] and scheduled == [runstate._raise_kbd] and sink == []
    clock.t += 50
    runstate.interrupt()  # within 100 ms: ignored
    assert stopped == [1] and len(scheduled) == 1
    clock.t += 100
    runstate.interrupt()
    assert len(scheduled) == 2
    with pytest.raises(KeyboardInterrupt):
        scheduled[0](None)


def test_interrupt_while_idle_puts_ctrl_c(fake):
    _, scheduled, sink = fake
    runstate.note_idle_read()
    runstate.interrupt()
    assert sink == [b"\x03"] and scheduled == []
