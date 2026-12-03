"""CPython stand-in for MicroPython's `micropython` module (pure-module tests)."""


def const(x):
    return x


def schedule(func, arg):
    """On the robot this runs func later; here immediately."""
    func(arg)
