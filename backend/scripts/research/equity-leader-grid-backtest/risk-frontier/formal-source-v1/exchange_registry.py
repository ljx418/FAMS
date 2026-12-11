#!/usr/bin/env python3
"""Four exact official roster originals; reuse accepted raw transport unchanged."""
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
EXACT={'SSE-CURRENT-MAIN-A': ('https://query.sse.com.cn/sseQuery/commonExcelDd.do?sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L&type=inParams&CSRC_CODE=&STOCK_CODE=&REG_PROVINCE=&STOCK_TYPE=1&COMPANY_STATUS=2,4,5,7,8', 'quarantine_text'), 'SSE-CURRENT-STAR': ('https://query.sse.com.cn/sseQuery/commonExcelDd.do?sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L&type=inParams&CSRC_CODE=&STOCK_CODE=&REG_PROVINCE=&STOCK_TYPE=8&COMPANY_STATUS=2,4,5,7,8', 'quarantine_text'), 'SSE-TERMINATED-MAIN': ('https://query.sse.com.cn//sseQuery/commonExcelDd.do?sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_ZZGP_L&type=inParams&CSRC_CODE=&STOCK_CODE=&REG_PROVINCE=&STOCK_TYPE=1,2&COMPANY_STATUS=3', 'quarantine_text'), 'SSE-TERMINATED-STAR': ('https://query.sse.com.cn//sseQuery/commonExcelDd.do?sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_ZZGP_L&type=inParams&CSRC_CODE=&STOCK_CODE=&REG_PROVINCE=&STOCK_TYPE=8&COMPANY_STATUS=3', 'quarantine_text')}
d.EXACT=EXACT;d.GATE_NAME='PHASE33_EXCHANGE_REGISTRY_LIVE_GATE.json'
b.HOSTS={'query.sse.com.cn'};b.ACCEPTED=PINNED
b.OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/exchange_registry.py','scripts/research-phase33-exchange-registry-sandbox.sh')
BODIES=[(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1fixture','application/vnd.ms-excel'),(b'PK\x03\x04fixture-jx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),(b'PK\x03\x04fixture-js','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),(b'<html><a href="/beijing/">region fixture</a></html>','text/html')]
d.FIXTURES={v[0]:body for v,body in zip(EXACT.values(),BODIES)}
def validate_plan(p):
 d.base_validate(p)
 if [(r['id'],r['url'],r['expectedBodyKind']) for r in p['requests']]!=[(k,*v) for k,v in EXACT.items()]:raise ValueError('exact registry original set/order/kind')
 return p
b.validate_plan=validate_plan;d.validate_plan=validate_plan
base_readback=b.readback
def readback(out,mode):
 result=base_readback(out,mode)
 if [e['requestId'] for e in result['envelopes']]!=list(EXACT):raise ValueError('original order')
 return result
b.readback=readback

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=b.current_plan();checks={'plan':validate_plan(p)==p}
 for k,v in [('url','https://www.csrc.gov.cn/other'),('id','OTHER-REGISTRY'),('expectedBodyKind','json'),('method','POST')]:
  bad=json.loads(json.dumps(p));bad['requests'][0][k]=v
  try:validate_plan(bad);checks['deny_'+k]=False
  except ValueError:checks['deny_'+k]=True
 bad=json.loads(json.dumps(p));bad['requests'].reverse()
 try:validate_plan(bad);checks['deny_order']=False
 except ValueError:checks['deny_order']=True
 bad=json.loads(json.dumps(p));bad['limits']['attempts']=99
 try:validate_plan(bad);checks['deny_budget']=False
 except ValueError:checks['deny_budget']=True
 try:b.capture(p,'live',out/'denied');checks['no_gate']=False
 except ValueError:checks['no_gate']=not (out/'denied').exists()
 s=b.capture(p,'fixture',out/'fixture',native=False)
 checks['four_quarantined_originals']=len(s['envelopes'])==4 and all(e['outcome']=='QUARANTINED' and not e['complete'] and d.raw_eligible(e) for e in s['envelopes'])
 checks['exact_fixture_bytes']=all((out/'fixture'/Path(e['bodyPath']).name).read_bytes()==d.FIXTURES[e['url']][0] for e in s['envelopes'])
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=30)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr);checks['new_process_readback']=proc.returncode==0
 for kind in ('body','envelope','order'):
  directory=out/('bad-'+kind);shutil.copytree(out/'fixture',directory);e=s['envelopes'][0]
  if kind=='order':
   v=json.loads((directory/'summary.json').read_bytes());v['envelopes'].reverse();(directory/'summary.json').write_bytes(b.common.canonical_bytes(v))
  else:(directory/(Path(e['bodyPath']).name if kind=='body' else e['requestId']+'.envelope.json')).write_bytes(b'tampered')
  try:readback(directory,'fixture');checks['deny_tampered_'+kind]=False
  except ValueError:checks['deny_tampered_'+kind]=True
 gate=dict(schemaVersion='elg.phase33.source-batch-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_SOURCE_BATCH',jobId=p['liveJob'],planSha256=sha,sourceClosure=b.closure(),sourceClosureSha256=b.digest(b.common.canonical_bytes(b.closure())),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(EXACT),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 checks['bound_gate']=b.validate_gate(gate,p,sha)==gate
 bad=dict(gate,sourceClosureSha256='0'*64)
 try:b.validate_gate(bad,p,sha);checks['deny_source_drift']=False
 except ValueError:checks['deny_source_drift']=True
 launcher=REPO/b.OWN[1];checks['launcher_syntax']=subprocess.run(['bash','-n',str(launcher)],capture_output=True).returncode==0
 proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=30)
 (out/'launcher-denial.stdout').write_text(proc.stdout);(out/'launcher-denial.stderr').write_text(proc.stderr);checks['outer_no_gate']=proc.returncode==2 and 'NO_BATCH_GATE' in proc.stderr
 result=dict(checks=checks,passed=all(checks.values()),sourceClosure=b.closure(),planSha256=sha,networkRequests=0,fixtureIsValidExcel=False,formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 (out/'verify.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0 if result['passed'] else 3

d.verify=verify
if __name__=='__main__':
 try:sys.exit(d.main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('REGISTRY_ORIGINAL_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
