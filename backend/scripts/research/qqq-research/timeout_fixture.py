"""Disposable sandbox timeout fixture. Never starts network/services."""
import ctypes
import json
import os
import signal
import time
from pathlib import Path


def name(value):
    ctypes.CDLL(None).prctl(15,value.encode(),0,0,0)


def stopped(signum, frame):
    Path('/work/term-received.json').write_text(json.dumps({'signal':signum,'fixture':True}))
    raise SystemExit(0)


name('qqq-c0-parent')
signal.signal(signal.SIGTERM,stopped)
child=os.fork()
if child==0:
    name('qqq-c0-child')
    signal.signal(signal.SIGTERM,signal.SIG_IGN)
    while True:time.sleep(1)
Path('/work/timeout-started.json').write_text(json.dumps({'pid':os.getpid(),'child_namespace_pid':child}))
while True:time.sleep(1)
