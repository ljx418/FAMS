"""Fixed document boundary fixture. No public transport imports/requests."""
import json
import os
from pathlib import Path
from official_capture import verify,capture,fixed_requests
from source_capture import write_once

root=Path('/work');gate=Path('/repo/docs/audits/qqq-research/80_NYSE_HISTORY_CALENDAR_GATE.json')
job_id=json.loads(gate.read_text())['jobId']
verify('/repo',job_id,root,fixture=True)
assert os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-official-fixture-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
assert Path('/proc/self/status').read_text().split('CapEff:\t')[1].splitlines()[0]=='0000000000000000'
for key in ('ANTHROPIC_API_KEY','OPENAI_API_KEY','HTTP_PROXY','HTTPS_PROXY'):assert key not in os.environ
assert not Path('/repo/backend/prisma/dev.db').exists()
for path in ('/repo/probe-write','/work/snapshot/probe-write'):
 try:Path(path).write_text('reject')
 except OSError:pass
 else:raise AssertionError('writable source alias')
write_once(root/'.egress-consumed',job_id.encode())
result=capture(root/'capture',fixed_requests(),lambda request:(200,{'content-type':'text/html'},iter([b'<html>synthetic</html>'])))
assert result['status']=='captured'
write_once(root/'fixture-completed.json',json.dumps({'synthetic':True,'status':'passed','documents':len(fixed_requests())}).encode())
