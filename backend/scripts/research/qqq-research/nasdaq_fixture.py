"""Fixed Nasdaq batch boundary fixture. Synthetic review never permits live."""
import json
import os
from pathlib import Path
from nasdaq_authority import batch_dir, fixed_requests, verify
from nasdaq_capture import capture
from source_capture import write_once

root = Path('/work')
batch = os.environ['FAMS_QQQ_NASDAQ_BATCH']
job_id = json.loads((Path('/repo') / (batch_dir(batch) + 'GATE.json')).read_text())['jobId']
verify('/repo', job_id, root, batch, fixture=True)
assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'qqq-nasdaq-fixture-v1'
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
requests = fixed_requests(batch)
result = capture(root / 'capture', requests,
                 lambda request: (200, {'content-type': 'application/json'}, iter([b'not-json-synthetic-raw'])), batch)
assert result['status'] == 'captured' and len(result['requests']) == len(requests)
write_once(root / 'fixture-completed.json', json.dumps({'synthetic': True, 'status': 'passed',
           'batchId': batch, 'requests': len(requests), 'usagePermit': False}).encode())
