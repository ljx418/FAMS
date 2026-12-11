"""Actual fixed-launcher offline probe; never imports a network transport."""
import ctypes
import hashlib
import json
import os
import signal
import time
from pathlib import Path
from source_capture import capture_fixture, fixed_requests, write_once

root=Path('/work')
gate=json.loads(Path('/repo/docs/audits/qqq-research/51_QUERY2_SOURCE_GATE.json').read_text())
assert gate['status']=='OFFLINE_FIXTURE_ONLY'
assert os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-fixed-fixture-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
for key in ('ANTHROPIC_API_KEY','OPENAI_API_KEY','HTTP_PROXY','HTTPS_PROXY'):
    assert key not in os.environ
assert not Path('/repo/backend/prisma/dev.db').exists()
assert Path('/proc/self/status').read_text().split('CapEff:\t')[1].splitlines()[0]=='0000000000000000'
for directory in ('/repo','/work/snapshot'):
    try:Path(directory,'probe-write').write_text('must fail')
    except OSError:pass
    else:raise AssertionError('writable source alias')
write_once(root/'fixture-boundary.json',json.dumps({'status':'isolated','synthetic':True,'jobId':gate['jobId']}).encode())
if gate['jobId'].endswith('-timeout'):
    ctypes.CDLL(None).prctl(15,b'qqq-fx-parent',0,0,0)
    pid=os.fork()
    if pid==0:
        ctypes.CDLL(None).prctl(15,b'qqq-fx-child',0,0,0)
        signal.signal(signal.SIGTERM,signal.SIG_IGN)
    while True:time.sleep(1)

def transport(request):return 200,{'content-type':'application/json'},iter([b'{"synthetic":true}'])
capture_fixture(root/'capture',fixed_requests(),transport)
for i in range(2):
    raw=(root/'capture'/f'{i}.raw').read_bytes()
    progress=json.loads((root/'capture/capture.json').read_text())['requests'][i]
    assert hashlib.sha256(raw).hexdigest()==progress['sha256']
write_once(root/'fixture-completed.json',b'{"synthetic":true,"status":"passed"}')
