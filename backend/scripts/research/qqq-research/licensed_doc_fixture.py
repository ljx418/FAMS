"""Synthetic Lnnn entry fixture; all network is disabled by the fixed launcher."""
import argparse
import json
import os
from pathlib import Path
from licensed_doc_authority import batch_paths,verify
from licensed_doc_capture import capture
from source_capture import write_once

parser=argparse.ArgumentParser();parser.add_argument('--batch',required=True);args=parser.parse_args()
root=Path('/work');paths=batch_paths(args.batch)
job_id=json.loads((Path('/repo')/paths['GATE']).read_text())['jobId']
receipt=verify('/repo',args.batch,job_id,root,fixture=True)
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-licensed-doc-fixture-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
assert Path('/proc/self/status').read_text().split('CapEff:\t')[1].splitlines()[0]=='0000000000000000'
for key in ('ANTHROPIC_API_KEY','OPENAI_API_KEY','HTTP_PROXY','HTTPS_PROXY'):assert key not in os.environ
assert not Path('/repo/backend/prisma/dev.db').exists()
for name in ('/repo/probe-write','/work/snapshot/probe-write'):
    try:Path(name).write_text('reject')
    except OSError:pass
    else:raise AssertionError('writable source alias')
write_once(root/'.egress-consumed',job_id.encode())
result=capture(root/'capture',receipt['requests'],
               lambda r:(200,{'content-type':'application/octet-stream'},iter([b'synthetic-document-bytes'])),args.batch)
assert result['status']=='captured' and len(result['requests'])==len(receipt['requests'])
write_once(root/'fixture-completed.json',json.dumps({'synthetic':True,'status':'passed',
            'batchId':args.batch,'requests':len(receipt['requests'])}).encode())
