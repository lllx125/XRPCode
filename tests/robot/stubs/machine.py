"""CPython stand-in for `machine` (httpd/console tests): timers never fire."""


class Timer:
    PERIODIC = 1

    def __init__(self, *a):
        self.running = False

    def init(self, **kw):
        self.running = True

    def deinit(self):
        self.running = False
