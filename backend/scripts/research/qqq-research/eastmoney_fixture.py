"""Synthetic fixed-entry boundary fixture; always network-isolated."""
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from eastmoney_authority import GATE, fixed_requests, verify
from eastmoney_capture import capture
from source_capture import write_once

root = Path('/work')
job_id = json.loads((Path('/repo') / GATE).read_text())['jobId']
verify('/repo', job_id, root, fixture=True)
assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'qqq-eastmoney-fixture-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
assert Path('/proc/self/status').read_text().split('CapEff:\t')[1].splitlines()[0] == '0000000000000000'
for key in ('ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'HTTP_PROXY', 'HTTPS_PROXY'):
    assert key not in os.environ
assert not Path('/repo/backend/prisma/dev.db').exists()
for name in ('/repo/probe-write', '/work/snapshot/probe-write'):
    try:
        Path(name).write_text('reject')
    except OSError:
        pass
    else:
        raise AssertionError('writable source alias')
write_once(root / '.egress-consumed', job_id.encode())
def synthetic_transport(request):
    if job_id.endswith('-timeout'):
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        child = subprocess.Popen([sys.executable, '-c',
                                  'import signal,time; signal.signal(signal.SIGTERM,signal.SIG_IGN); time.sleep(60)'],
                                 start_new_session=True)
        write_once(root / 'timeout-fixture-started.json',
                   json.dumps({'synthetic': True, 'childNamespacePid': child.pid,
                               'requestId': request['id'], 'ignoresTERM': True}).encode())
        time.sleep(60)
        raise AssertionError('timeout fixture survived deadline')
    return 200, {'content-type': 'application/json'}, iter([b'{"synthetic":true}'])

result = capture(root / 'capture', fixed_requests(), synthetic_transport)
assert result['status'] == 'captured' and len(result['requests']) == 2
write_once(root / 'fixture-completed.json', json.dumps({'synthetic': True, 'status': 'passed', 'requests': 2}).encode())
