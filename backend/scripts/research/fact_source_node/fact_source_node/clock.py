"""Injectable clock.  Tests never wait for real time."""

import datetime
import time


class SystemClock:
    def now(self):
        return time.time()

    def now_iso(self):
        return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

    def sleep(self, seconds):
        if seconds > 0:
            time.sleep(seconds)


class ManualClock:
    """A deterministic clock; sleeping advances the virtual time instead."""

    def __init__(self, start=1700000000.0):
        self._now = float(start)
        self.sleeps = []

    def now(self):
        return self._now

    def now_iso(self):
        return datetime.datetime.fromtimestamp(self._now, datetime.timezone.utc).strftime(
            '%Y-%m-%dT%H:%M:%SZ')

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self._now += float(seconds)

    def advance(self, seconds):
        self._now += float(seconds)
