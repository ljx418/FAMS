#!/usr/bin/env python3
"""Fixed static documents, accepted worker/transport reused without edits."""
import hashlib,json,os,sys,subprocess,shutil
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/batch.py': (19399, '611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/dependency_documents.py': (9586, 'e19725563db3a987ebc54aca9c16ec3132a1ff9ec7210074d06074b26ce3ffc0'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-batch-sandbox.sh': (11551, '4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339'), 'scripts/research-phase33-dependency-documents-sandbox.sh': (12506, '01e7e56cf0af7baa327f318719cfe473856e9e15d68d9b6f5353b686525147fe')}
for path,(size,sha) in PINNED.items():
 raw=(REPO/path).read_bytes()
 if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=sha:raise RuntimeError('accepted source drift:'+path)
sys.path.insert(0,str(Path(__file__).parent))
import dependency_documents as d
b=d.b
EXACT={'BAOSTOCK-DOC-APP': ('https://www.baostock.com/assets/index-TB8we0qD.js', 'quarantine_text'), 'CNINFO-STOCK-NEWS-APP': ('https://static.cninfo.com.cn/new/js/app/data/person-stock-news.js?v=20260710082532', 'quarantine_text'), 'SSE-TABLE-CONFIG': ('https://www.sse.com.cn/xhtml/js/common/table_config.js?v=V3.8.1_20260819', 'quarantine_text'), 'SSE-COMMON-TABLE': ('https://www.sse.com.cn/xhtml/js/common/common_table.js?v=V3.6.1_20250626', 'quarantine_text')}
d.EXACT=EXACT
d.GATE_NAME='PHASE33_STATIC_DOCUMENT_LIVE_GATE.json'
b.HOSTS={'www.baostock.com','static.cninfo.com.cn','www.sse.com.cn'}
b.ACCEPTED=PINNED
b.OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/static_documents.py','scripts/research-phase33-static-documents-sandbox.sh')
FIXTURES={'https://www.baostock.com/assets/index-TB8we0qD.js': (b'/* inert source fixture; NOT executed */ const documentPath="/docs/basic.md";', 'application/javascript'), 'https://static.cninfo.com.cn/new/js/app/data/person-stock-news.js?v=20260710082532': (b'/* inert source fixture; NOT executed */ const documentPath="/docs/basic.md";', 'application/javascript'), 'https://www.sse.com.cn/xhtml/js/common/table_config.js?v=V3.8.1_20260819': (b'/* inert source fixture; NOT executed */ const documentPath="/docs/basic.md";', 'application/javascript'), 'https://www.sse.com.cn/xhtml/js/common/common_table.js?v=V3.6.1_20250626': (b'/* inert source fixture; NOT executed */ const documentPath="/docs/basic.md";', 'application/javascript')}
d.FIXTURES=FIXTURES
validate_plan=d.validate_plan
raw_eligible=d.raw_eligible
BaseFixture=d.BaseFixture

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=b.current_plan();checks={}
 checks['plan']=validate_plan(p)==p
 bad=json.loads(json.dumps(p));bad['requests'].reverse()
 try:validate_plan(bad);checks['deny_order']=False
 except ValueError:checks['deny_order']=True
 for key,value in [('url','https://www.szse.cn/other'),('expectedBodyKind','json'),('id','OTHER')]:
  bad=json.loads(json.dumps(p));bad['requests'][0][key]=value
  try:validate_plan(bad);checks['deny_'+key]=False
  except ValueError:checks['deny_'+key]=True
 try:b.strict_json('{"a":1,"a":2}');checks['duplicate_json']=False
 except ValueError:checks['duplicate_json']=True
 try:b.capture(p,'live',out/'denied');checks['no_live_gate']=False
 except ValueError:checks['no_live_gate']=not (out/'denied').exists()
 summary=b.capture(p,'fixture',out/'fixture',native=False)
 es=summary['envelopes'];checks['four_static_quarantine_rows']=len(es)==4 and all(not e['complete'] and e['outcome']=='QUARANTINED' for e in es)
 for e in es:
  raw=(out/'fixture'/Path(e['bodyPath']).name).read_bytes()
  checks['exact_fixture_'+e['requestId']]=raw==FIXTURES[e['url']][0]
 checks['raw_eligibility_positive']=all(raw_eligible(e) for e in es)
 gate=dict(schemaVersion='elg.phase33.source-batch-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_SOURCE_BATCH',jobId=p['liveJob'],planSha256=sha,sourceClosure=b.closure(),sourceClosureSha256=b.digest(b.common.canonical_bytes(b.closure())),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(EXACT),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 checks['valid_bound_gate']=b.validate_gate(gate,p,sha)==gate
 bad=dict(gate,sourceClosureSha256='0'*64)
 try:b.validate_gate(bad,p,sha);checks['source_drift_denied']=False
 except ValueError:checks['source_drift_denied']=True
 launcher=REPO/b.OWN[1]
 checks['launcher_syntax']=subprocess.run(['bash','-n',str(launcher)],capture_output=True).returncode==0
 denied=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=20)
 checks['outer_no_live_gate']=denied.returncode==2 and 'NO_BATCH_GATE' in denied.stderr
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr)
 checks['new_process_readback']=proc.returncode==0
 for kind in ('body','url','envelope'):
  d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);s=b.strict_json((d/'summary.json').read_bytes());e=s['envelopes'][0]
  if kind=='body':(d/Path(e['bodyPath']).name).write_bytes(b'tampered')
  elif kind=='url':e['url']='https://www.szse.cn/other'
  else:(d/(e['requestId']+'.envelope.json')).write_bytes(b'{}')
  (d/'summary.json').write_bytes(b.common.canonical_bytes(s))
  try:b.readback(d,'fixture');checks['readback_denies_'+kind]=False
  except ValueError:checks['readback_denies_'+kind]=True
 # Exercise the accepted collector's real worker/framing with the private content policy.
 for failure,status,length_delta in [('non200',404,0),('redirect',302,0),('framing',200,5)]:
  d=out/failure;d.mkdir();r=dict(p['requests'][1]);r['expectedBodyKind']=None
  body=b'<html>failure fixture</html>';active=BaseFixture({'static.cninfo.com.cn':{'status':status,'headers':[('Content-Type','text/html'),('Content-Length',str(len(body)+length_delta))],'bodyChunks':[body]}})
  e=b.transport.capture_request(r,str(d),active,b.transport.Budget(),str(d/'collector.log'))
  checks['real_'+failure+'_ineligible']=not raw_eligible(e) and e['complete'] is False
 result={'checks':checks,'passed':all(checks.values()),'sourceClosure':b.closure(),'planSha256':sha,'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
 (out/'verify.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0 if result['passed'] else 3

d.verify=verify
if __name__=='__main__':
 try:sys.exit(d.main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('STATIC_DOCUMENT_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
