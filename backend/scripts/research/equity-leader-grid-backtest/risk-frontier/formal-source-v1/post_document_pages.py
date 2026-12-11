#!/usr/bin/env python3
"""Exact published markdown pages; immutable accepted POST engine reused."""
import hashlib,json,os,sys,subprocess,shutil
from pathlib import Path
from urllib.parse import urlsplit
REPO=Path(__file__).resolve().parents[6]
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/batch.py': (19399, '611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/post_documents.py': (23150, '760d86aa7fc2b2c09fd26f9642545229aebad33eb994c63f01ef6ce40805a34e'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-batch-sandbox.sh': (11551, '4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339'), 'scripts/research-phase33-post-documents-sandbox.sh': (11460, '61a86f2cbd219b1f8a2f0e891efeee6d8fc8e3a1d8fa9a8ee22f992b1b57e545')}
for path,(size,sha) in PINNED.items():
 raw=(REPO/path).read_bytes()
 if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=sha:raise RuntimeError('accepted source drift:'+path)
sys.path.insert(0,str(Path(__file__).parent))
import post_documents as d
d.FROZEN_PLAN={'schemaVersion': 'elg.phase33.readonly-post-plan.v1', 'planId': 'PUBLIC-DOCUMENT-PAGES-03', 'owner': 'Codex', 'fixtureJob': 'elg-phase33-doc-pages-native-20261112', 'liveJob': 'elg-phase33-doc-pages-live-20261112', 'requests': [{'id': 'BAOSTOCK-BASIC-DOC', 'url': 'https://www.baostock.com/helpdocs/api/markdown/stockBasic.md', 'method': 'POST', 'bodyHex': '7b7d', 'bodyBytes': 2, 'bodySha256': '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.baostock.com/', 'Content-Type': 'application/json', 'Content-Length': '2'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}, {'id': 'BAOSTOCK-META-DOC', 'url': 'https://www.baostock.com/helpdocs/api/markdown/StockBasicInfoAPI.md', 'method': 'POST', 'bodyHex': '7b7d', 'bodyBytes': 2, 'bodySha256': '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.baostock.com/', 'Content-Type': 'application/json', 'Content-Length': '2'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}, {'id': 'BAOSTOCK-FACTOR-DOC', 'url': 'https://www.baostock.com/helpdocs/api/markdown/factorInfo.md', 'method': 'POST', 'bodyHex': '7b7d', 'bodyBytes': 2, 'bodySha256': '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.baostock.com/', 'Content-Type': 'application/json', 'Content-Length': '2'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}, {'id': 'BAOSTOCK-KLINE-DOC', 'url': 'https://www.baostock.com/helpdocs/api/markdown/stockKData.md', 'method': 'POST', 'bodyHex': '7b7d', 'bodyBytes': 2, 'bodySha256': '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.baostock.com/', 'Content-Type': 'application/json', 'Content-Length': '2'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}], 'limits': {'attempts': 4, 'aggregateBodyBytes': 33554432, 'jobSeconds': 900, 'retries': 0, 'redirectFollows': 0}, 'formalDataAccepted': False, 'performanceAuthorized': False, 'productionAuthorized': False}
d.GATE_NAME='PHASE33_DOCUMENT_PAGES_LIVE_GATE.json'
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/post_document_pages.py','scripts/research-phase33-post-document-pages-sandbox.sh')
d.OWN=OWN;d.b.OWN=OWN;d.b.ACCEPTED=PINNED
b=d.b;t=d.t;c=d.c
canonical=d.canonical;digest=d.digest;CaptureError=d.CaptureError
validate_plan=d.validate_plan;current_plan=d.current_plan;capture=d.capture;readback=d.readback
validate_envelope=d.validate_envelope;validate_gate=d.validate_gate
raw_eligible=d.raw_eligible;request_wire_bytes=d.request_wire_bytes;transport_request=d.transport_request;FixturePostTransport=d.FixturePostTransport

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline only')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=current_plan();checks={}
 checks['fixed_plan']=validate_plan(p)==p
 for label,change in [('url',lambda q:q['requests'][0].update(url='https://www.baostock.com/private')),('method',lambda q:q['requests'][0].update(method='GET')),('header',lambda q:q['requests'][0]['headers'].update(Authorization='forbidden')),('body',lambda q:q['requests'][1].update(bodyHex='00')),('order',lambda q:q['requests'].reverse()),('budget',lambda q:q['limits'].update(attempts=3))]:
  bad=json.loads(json.dumps(p));change(bad)
  try:validate_plan(bad);checks['deny_'+label]=False
  except ValueError:checks['deny_'+label]=True
 try:capture(p,'live',out/'denied',native=False);checks['no_gate_before_output']=False
 except ValueError:checks['no_gate_before_output']=not (out/'denied').exists()
 s=capture(p,'fixture',out/'fixture',native=False)
 checks['real_fetch_raw_records']=len(s['envelopes'])==4 and all(raw_eligible(e) for e in s['envelopes'])
 for spec in p['requests']:
  u=urlsplit(spec['url']);target=u.path+('?' + u.query if u.query else '')
  expected=request_wire_bytes(spec)
  wire=(out/'fixture'/(spec['id']+'.wire')).read_bytes();checks['exact_POST_wire_'+spec['id']]=wire==expected
  e=next(e for e in s['envelopes'] if e['requestId']==spec['id']);checks['separate_spec_and_actual_wire_SHA_'+spec['id']]=e['requestSpecificationSha256']==digest(canonical(spec)) and e['requestWireSha256']==digest(wire) and e['requestWireBytes']==len(wire) and e['requestSpecificationSha256']!=e['requestWireSha256']
  with (out/(spec['id']+'.expected-wire')).open('xb') as f:f.write(expected)
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=30)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr);checks['new_process_readback']=proc.returncode==0
 d=out/'bad-order';shutil.copytree(out/'fixture',d);bad=b.strict_json((d/'summary.json').read_bytes());bad['envelopes'].reverse();(d/'summary.json').write_bytes(canonical(bad))
 order_proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(d),'--expected=fixture'],capture_output=True,text=True,timeout=30)
 (out/'order-negative.stdout').write_text(order_proc.stdout);(out/'order-negative.stderr').write_text(order_proc.stderr);checks['new_process_reversed_order_denied']=order_proc.returncode==2 and 'POST readback ordered set' in order_proc.stderr
 e=json.loads(json.dumps(s['envelopes'][0]));e['requestWireSha256']='0'*64
 try:validate_envelope(e,p['requests'][0]);checks['forged_wire_SHA_denied']=False
 except ValueError:checks['forged_wire_SHA_denied']=True
 for kind in ('body','envelope'):
  d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);e=s['envelopes'][0]
  path=d/(Path(e['bodyPath']).name if kind=='body' else e['requestId']+'.envelope.json');path.write_bytes(b'tampered')
  try:readback(d,'fixture');checks['deny_tampered_'+kind]=False
  except (ValueError,c.ContractError):checks['deny_tampered_'+kind]=True
 g=dict(schemaVersion='elg.phase33.readonly-post-live.v1',planId=p['planId'],owner='Codex',mode='FIXED_READONLY_POST',jobId=p['liveJob'],planSha256=sha,sourceClosure=b.closure(),sourceClosureSha256=digest(canonical(b.closure())),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(r['id'] for r in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 checks['valid_exact_gate']=validate_gate(g,p,sha)==g
 bad=dict(g,sourceClosureSha256='0'*64)
 try:validate_gate(bad,p,sha);checks['source_drift_denied']=False
 except ValueError:checks['source_drift_denied']=True
 launcher=REPO/OWN[1];checks['launcher_syntax']=subprocess.run(['bash','-n',str(launcher)],capture_output=True).returncode==0
 proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=30);(out/'launcher-denial.stdout').write_text(proc.stdout);(out/'launcher-denial.stderr').write_text(proc.stderr);checks['outer_no_gate']=proc.returncode==2 and 'NO_POST_GATE' in proc.stderr
 try:t.capture_request(transport_request(p['requests'][0]),str(out/'fixture'),FixturePostTransport(p['requests'][0],out/'fixture'),t.Budget(),str(out/'duplicate.log'));checks['duplicate_unit_denied']=False
 except CaptureError:checks['duplicate_unit_denied']=True
 result=dict(checks=checks,passed=all(checks.values()),sourceClosure=b.closure(),planSha256=sha,networkRequests=0,formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 (out/'verify.json').write_bytes(canonical(result));print(json.dumps(result));return 0 if result['passed'] else 3

d.verify=verify
if __name__=='__main__':
 try:sys.exit(d.main())
 except (ValueError,AssertionError,RuntimeError,OSError,c.ContractError,StopIteration) as e:print('DOCUMENT_PAGES_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
