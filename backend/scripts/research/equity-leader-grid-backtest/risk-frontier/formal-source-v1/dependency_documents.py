#!/usr/bin/env python3
"""Exact official-document adapter; accepted capture/framing implementation is immutable."""
import hashlib,json,os,sys,subprocess,shutil
from pathlib import Path
from urllib.parse import urlsplit

REPO=Path(__file__).resolve().parents[6]
SOURCE='backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/'
PINNED={
 SOURCE+'collector.py':(40787,'d7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 SOURCE+'contracts.py':(44494,'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 SOURCE+'tests.py':(67502,'058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'),
 'scripts/research-formal-source-sandbox.sh':(8108,'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
 SOURCE+'batch.py':(19399,'611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'),
 'scripts/research-phase33-batch-sandbox.sh':(11551,'4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339'),
}
EXACT={'BAOSTOCK-HOME': ('https://www.baostock.com/', 'quarantine_text'), 'CNINFO-301718-PAGE': ('https://www.cninfo.com.cn/new/disclosure/stock?f002v=001001&stockCode=301718', 'quarantine_text'), 'SSE-LIST-PAGE': ('https://www.sse.com.cn/assortment/stock/list/share/', 'quarantine_text'), 'CNINFO-601091-IPO': ('https://static.cninfo.com.cn/finalpage/2026-09-01/1225538782.PDF', 'pdf')}
for relative,(size,sha) in PINNED.items():
 raw=(REPO/relative).read_bytes()
 if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=sha:raise RuntimeError('accepted source drift: '+relative)
sys.path.insert(0,str(Path(__file__).parent))
import batch as b
b.HOSTS={'www.baostock.com','www.cninfo.com.cn','www.sse.com.cn','static.cninfo.com.cn'}
b.ACCEPTED=PINNED
b.OWN=(SOURCE+'dependency_documents.py','scripts/research-phase33-dependency-documents-sandbox.sh')
base_validate=b.validate_plan
def validate_plan(p):
 base_validate(p)
 if len(p['requests'])!=4 or [(r['id'],r['url'],r['expectedBodyKind']) for r in p['requests']]!=[(k,*v) for k,v in EXACT.items()]:raise ValueError('exact document set/order/kind')
 return p
b.validate_plan=validate_plan
base_detect=b.transport.detect_body_kind
def raw_document_policy(body,headers,expected):
 if expected is None:return None,'RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED'
 return base_detect(body,headers,expected)
b.transport.detect_body_kind=raw_document_policy

GATE_NAME='PHASE33_DEPENDENCY_DOCUMENT_LIVE_GATE.json'
def read_gate(p):
 actual,_,plan_sha=b.current_plan()
 if actual!=p:raise ValueError('current batch changed')
 fields=b.common.read_authority_block((REPO/b.common.CHECKPOINT_RELATIVE_PATH).read_text())
 if fields.get('activeBatchReceipt')!=GATE_NAME:raise ValueError('NO_BATCH_GATE')
 raw=(REPO/b.DOC/GATE_NAME).read_bytes()
 if b.digest(raw)!=fields.get('activeBatchReceiptSha256'):raise ValueError('gate physical hash')
 return b.validate_gate(b.strict_json(raw),p,plan_sha)
b.read_gate=read_gate

FIXTURES={'https://www.baostock.com/': (b'<html><script src="/static/official.js"></script><a href="/official.pdf">document</a></html>', 'text/html'), 'https://www.cninfo.com.cn/new/disclosure/stock?f002v=001001&stockCode=301718': (b'<html><script src="/static/official.js"></script><a href="/official.pdf">document</a></html>', 'text/html'), 'https://www.sse.com.cn/assortment/stock/list/share/': (b'<html><script src="/static/official.js"></script><a href="/official.pdf">document</a></html>', 'text/html'), 'https://static.cninfo.com.cn/finalpage/2026-09-01/1225538782.PDF': (b'%PDF-1.4\nfixture\n', 'application/pdf')}

BaseFixture=b.transport.FixtureTransport
class DocumentFixture(BaseFixture):
 def fetch(self,address,host,path,query,headers,reader_limit):
  url='https://'+host+path+('?' + query if query else '')
  body,mime=FIXTURES[url]
  self.script={urlsplit(url).hostname:{'status':200,'headers':[('Content-Type',mime),('Content-Length',str(len(body)))],'bodyChunks':[body]}}
  return super().fetch(address,host,path,query,headers,reader_limit)
b.transport.FixtureTransport=DocumentFixture

def raw_eligible(e):
 """Transport evidence only, never instrument semantics or historical availability."""
 return (e.get('httpStatus')==200 and e.get('bodyBytes',0)>0 and not e.get('error')
         and (e.get('complete') is True or e.get('quarantineReason')=='RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED'))

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=b.current_plan();checks={}
 checks['plan']=validate_plan(p)==p
 for key,value in [('url','https://www.szse.cn/other'),('expectedBodyKind','json'),('id','OTHER')]:
  bad=json.loads(json.dumps(p));bad['requests'][0][key]=value
  try:validate_plan(bad);checks['deny_'+key]=False
  except ValueError:checks['deny_'+key]=True
 try:b.strict_json('{"a":1,"a":2}');checks['duplicate_json']=False
 except ValueError:checks['duplicate_json']=True
 try:b.capture(p,'live',out/'denied');checks['no_live_gate']=False
 except ValueError:checks['no_live_gate']=not (out/'denied').exists()
 summary=b.capture(p,'fixture',out/'fixture',native=False)
 es=summary['envelopes'];checks['four_representative_rows']=len(es)==4 and es[3]['complete'] is True and sum(e['complete'] for e in es)==1 and all(e['outcome']=='QUARANTINED' for e in es[:3])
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
 for kind in ('body','url'):
  d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);s=b.strict_json((d/'summary.json').read_bytes());e=s['envelopes'][0]
  if kind=='body':(d/Path(e['bodyPath']).name).write_bytes(b'tampered')
  else:e['url']='https://www.szse.cn/other'
  (d/'summary.json').write_bytes(b.common.canonical_bytes(s))
  try:b.readback(d,'fixture');checks['readback_denies_'+kind]=False
  except ValueError:checks['readback_denies_'+kind]=True
 # Exercise the accepted collector's real worker/framing with the private content policy.
 for failure,status,length_delta in [('non200',404,0),('redirect',302,0),('framing',200,5)]:
  d=out/failure;d.mkdir();r=dict(p['requests'][1]);r['expectedBodyKind']=None
  body=b'<html>failure fixture</html>';active=BaseFixture({'www.cninfo.com.cn':{'status':status,'headers':[('Content-Type','text/html'),('Content-Length',str(len(body)+length_delta))],'bodyChunks':[body]}})
  e=b.transport.capture_request(r,str(d),active,b.transport.Budget(),str(d/'collector.log'))
  checks['real_'+failure+'_ineligible']=not raw_eligible(e) and e['complete'] is False
 result={'checks':checks,'passed':all(checks.values()),'sourceClosure':b.closure(),'planSha256':sha,'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
 (out/'verify.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0 if result['passed'] else 3

def main():
 args={}
 for arg in sys.argv[1:]:
  if not arg.startswith('--') or '=' not in arg:raise ValueError('argument')
  k,v=arg[2:].split('=',1)
  if k in args:raise ValueError('duplicate argument')
  args[k]=v
 mode=args.get('mode');out=Path(args.get('out',''))
 if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
 if mode=='verify' and set(args)=={'mode','out'}:return verify(out)
 if mode=='readback' and set(args)=={'mode','out','expected'}:
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
  b.readback(out,args['expected']);print('{"readback":true}');return 0
 if set(args)!={'mode','job','out'} or mode not in ('fixture','live') or str(out)!='/work/batch/capture':raise ValueError('fixed args')
 p,_,_=b.current_plan()
 if args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('job')
 s=b.capture(p,mode,out);print(json.dumps({'attempts':s['attempts'],'bodyBytes':s['bodyBytes'],'complete':sum(e['complete'] for e in s['envelopes'])}));return 0

if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('DEPENDENCY_DOCUMENT_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
