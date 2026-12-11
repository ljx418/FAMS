#!/usr/bin/env python3
"""Two exact native Common Crawl queries; immutable accepted transport, no WARC fetch."""
import hashlib,json,os,re,shutil,subprocess,sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
SOURCE='backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/'
PINNED={
 SOURCE+'collector.py':(40787,'d7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 SOURCE+'contracts.py':(44494,'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 SOURCE+'tests.py':(67502,'058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'),
 'scripts/research-formal-source-sandbox.sh':(8108,'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
 SOURCE+'batch.py':(19399,'611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'),
 'scripts/research-phase33-batch-sandbox.sh':(11551,'4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339')}
digest=lambda raw:hashlib.sha256(raw).hexdigest()
for relative,(size,sha) in PINNED.items():
 raw=(REPO/relative).read_bytes()
 if len(raw)!=size or digest(raw)!=sha:raise RuntimeError('accepted source drift:'+relative)
sys.path.insert(0,str(Path(__file__).parent))
import batch as b
b.ACCEPTED=PINNED
b.OWN=(SOURCE+'commoncrawl_metadata.py','scripts/research-phase33-commoncrawl-sandbox.sh')
b.HOSTS={'index.commoncrawl.org'}
PLAN='740_COMMONCRAWL_NATIVE_EXACT_PLAN.json'
PLAN_SHA='8eefed2e3945f6e28f0eb1f28d115232a8b98ecc1dff5c20d2188d5b49d62025'
GATE='743_COMMONCRAWL_NATIVE_LIVE_GATE.json'
ENGINEERING='742_COMMONCRAWL_NATIVE_ENGINEERING_RECEIPT.json'
ORIGINALS=(
 'https://sp.capco.org.cn:82/file/202603/hangyefenlei/2025shangban/hangyefenleigupiaodaima.pdf',
 'https://sp.capco.org.cn:82/file/202604/hangyefenlei/2025xiaban/2025xiabangupiaodaima.pdf',
 'https://sp.capco.org.cn:82/file/202609/gwfile/2026shangbangupiaodaima.pdf')
RANGES=(('20260206181458','20260219112733'),('20261005105623','20261018053447'))
RAW_POLICY='RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED'

def fields():
 text=(REPO/DOC/'CURRENT_STAGE_CHECKPOINT.md').read_text()
 if text.count('## 当前738原生最小验证')!=1:raise ValueError('unique native authority section')
 block=text.split('## 当前738原生最小验证',1)[1].split('\n## ',1)[0]
 result={}
 for k,v in re.findall(r'^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$',block,re.M):
  if k in result:raise ValueError('duplicate authority')
  result[k]=v
 return result

def validate_plan(p):
 raw=(REPO/DOC/PLAN).read_bytes()
 if digest(raw)!=PLAN_SHA:raise ValueError('frozen native plan drift')
 if b.common.canonical_bytes(p)!=b.common.canonical_bytes(b.strict_json(raw)):raise ValueError('exact native plan differs')
 return p
b.validate_plan=validate_plan

def current_plan():
 f=fields();path=REPO/DOC/PLAN;b.common.reject_symlink_ancestors(str(path))
 raw=path.read_bytes()
 if f.get('ccNativePlan')!=PLAN or f.get('ccNativePlanSha256')!=PLAN_SHA or digest(raw)!=PLAN_SHA:raise ValueError('native plan closed/drift')
 return validate_plan(b.strict_json(raw)),PLAN,PLAN_SHA
b.current_plan=current_plan

def read_gate(p):
 current,_,sha=current_plan();f=fields()
 if current!=p or f.get('ccNativeReceipt')!=GATE:raise ValueError('NO_CC_NATIVE_GATE')
 path=REPO/DOC/GATE;b.common.reject_symlink_ancestors(str(path));raw=path.read_bytes()
 if digest(raw)!=f.get('ccNativeReceiptSha256'):raise ValueError('native gate hash')
 gate=b.validate_gate(b.strict_json(raw),p,sha)
 proof_path=REPO/DOC/ENGINEERING;b.common.reject_symlink_ancestors(str(proof_path));proof_raw=proof_path.read_bytes();proof=b.strict_json(proof_raw)
 if (gate['engineeringReceiptSha256']!=digest(proof_raw) or gate['nativeReceiptSha256']!=digest(proof_raw)
     or proof.get('passed') is not True or proof.get('sourceClosure')!=b.closure()
     or proof.get('nativeFixturePassed') is not True):raise ValueError('native engineering evidence mismatch')
 return gate
b.read_gate=read_gate

# This binding is private to this process. Old envelopes/transport files are unchanged.
base_detect=b.transport.detect_body_kind
def raw_policy(body,headers,expected):
 if expected is None:return None,RAW_POLICY
 return base_detect(body,headers,expected)
b.transport.detect_body_kind=raw_policy

def raw_eligible(e):
 enc=[v.strip().lower() for k,v in e.get('responseHeaders',[]) if k.lower()=='content-encoding']
 return (e.get('httpStatus')==200 and e.get('bodyBytes',0)>0 and not e.get('error')
         and e.get('outcome')=='QUARANTINED' and e.get('complete') is False
         and e.get('quarantineReason')==RAW_POLICY and all(v in ('','identity') for v in enc))

def classify(raw,index):
 result={'state':'UNKNOWN_CDXJ','candidateOnly':True,'formalQualified':False,'PITAccepted':False,'indexComplete':False,'candidateRows':[]}
 try:
  lines=raw.decode('utf-8').splitlines()
  if not lines or len(lines)>10000:raise ValueError('line count')
  rows=[]
  for line in lines:
   if not line.strip():continue
   row=b.strict_json(line)
   if type(row) is not dict:raise ValueError('CDXJ object')
   rows.append(row)
  if not rows:raise ValueError('empty CDXJ')
  candidates=[]
  for row in rows:
   if row.get('url') not in ORIGINALS:continue
   t=row.get('timestamp');filename=row.get('filename');offset=row.get('offset');length=row.get('length');reported_digest=row.get('digest')
   if not isinstance(t,str) or not re.fullmatch('[0-9]{14}',t):raise ValueError('timestamp')
   datetime.strptime(t,'%Y%m%d%H%M%S')
   if not RANGES[index][0]<=t<=RANGES[index][1] or t>'20261027090000' or row.get('status')!='200':raise ValueError('capture time/status')
   collection=('CC-MAIN-2026-08','CC-MAIN-2026-43')[index]
   if not isinstance(filename,str) or not re.fullmatch(r'crawl-data/'+collection+r'/segments/[0-9.]+/warc/[A-Za-z0-9._-]+\.warc\.gz',filename):raise ValueError('WARC filename')
   for x in (offset,length):
    if not isinstance(x,str) or not re.fullmatch(r'0|[1-9][0-9]*',x) or len(x)>19:raise ValueError('WARC integer')
   if int(offset)>2**63-1 or not 0<int(length)<=5242880:raise ValueError('WARC range bounds')
   if not isinstance(reported_digest,str) or not 1<=len(reported_digest)<=200:raise ValueError('digest')
   candidates.append(dict(row,reportedDigestAlgorithm='SHA1_per_official_CDXJ_definition',rawBodySha256NotThisDigest=True))
  return dict(result,state='EXACT_CAPTURE_METADATA_ONLY' if candidates else 'NO_USABLE_EXACT_CAPTURE_REPORTED',parsedRowCount=len(rows),candidateRows=candidates)
 except (ValueError,TypeError,UnicodeError):return result

base_readback=b.readback
def readback(out,mode):
 s=base_readback(out,mode);p,_,_=current_plan()
 if [e['requestId'] for e in s['envelopes']]!=[r['id'] for r in p['requests']]:raise ValueError('native envelope order')
 return s
b.readback=readback

def interpret(s,out):
 rows=[]
 for i,e in enumerate(s['envelopes']):
  c=classify((out/Path(e['bodyPath']).name).read_bytes(),i) if raw_eligible(e) else {'state':'RAW_RESPONSE_NOT_ELIGIBLE','candidateRows':[],'formalQualified':False,'PITAccepted':False}
  rows.append(dict(c,requestId=e['requestId'],httpStatus=e['httpStatus'],error=e['error']))
 candidates=sum(len(r['candidateRows']) for r in rows)
 terminal='METADATA_CANDIDATE_REQUIRES_SEPARATE_WARC_GATE' if candidates else ('TRANSPORT_OK_NO_USABLE_CAPTURE' if any(e['httpStatus'] is not None for e in s['envelopes']) else 'TRANSPORT_UNAVAILABLE')
 return {'terminal':terminal,'requests':rows,'candidateCount':candidates,'originalUrlExactSet':list(ORIGINALS),'bodyFetchAuthorized':False,'formalDataAccepted':False,'PITAccepted':False}

def fixture_body(url):
 index=0 if '2026-08-index' in url else 1
 row={'url':'https://unrelated.example/item','timestamp':'20260210120000'} if index==0 else {'url':ORIGINALS[0],'timestamp':'20261007120000','status':'200','filename':'crawl-data/CC-MAIN-2026-43/segments/123.45/warc/fixture.warc.gz','offset':'100','length':'200','digest':'FIXTURE-NOT-REAL-CONTENT'}
 return b.common.canonical_bytes(row)+b'\n'
BaseFixture=b.transport.FixtureTransport
class CcFixture(BaseFixture):
 def fetch(self,address,host,path,query,headers,reader_limit):
  body=fixture_body('https://'+host+path+'?'+query)
  self.script={host:{'status':200,'headers':[('Content-Type','application/x-ndjson'),('Content-Length',str(len(body)))],'bodyChunks':[body]}}
  return super().fetch(address,host,path,query,headers,reader_limit)
b.transport.FixtureTransport=CcFixture

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=current_plan();checks={'exact_plan':validate_plan(p)==p}
 for name,edit in [('host',lambda q:q['requests'][0].update(url='https://localhost/')),('method',lambda q:q['requests'][0].update(method='POST')),('query',lambda q:q['requests'][0].update(url=q['requests'][0]['url']+'&page=1')),('response_limit',lambda q:q['requests'][0].update(maxResponseBytes=2097152)),('budget',lambda q:q['limits'].update(attempts=3)),('redirect_budget',lambda q:q['limits'].update(redirectFollows=1))]:
  q=json.loads(json.dumps(p));edit(q)
  try:validate_plan(q);checks['deny_'+name]=False
  except ValueError:checks['deny_'+name]=True
 try:b.capture(p,'live',out/'denied');checks['no_gate_before_output']=False
 except ValueError as e:checks['no_gate_before_output']='NO_CC_NATIVE_GATE' in str(e) and not (out/'denied').exists()
 s=b.capture(p,'fixture',out/'fixture',native=False)
 checks['two_raw_captures']=len(s['envelopes'])==2 and all(raw_eligible(e) for e in s['envelopes'])
 checks['positive_exact_candidate']=len(classify(fixture_body(p['requests'][1]['url']),1)['candidateRows'])==1
 row=b.strict_json(fixture_body(p['requests'][1]['url']))
 for name,key,value in [('different_port','url',ORIGINALS[0].replace(':82',':443')),('future','timestamp','20261101120000'),('bad_date','timestamp','20261301120000'),('path','filename','../elsewhere'),('oversize','length','999999999'),('bad_status','status','302')]:
  q=dict(row);q[key]=value;checks['no_candidate_'+name]=not classify(b.common.canonical_bytes(q),1)['candidateRows']
 for name,raw in [('empty',b''),('html',b'<html>challenge</html>'),('invalid_line',b.common.canonical_bytes(row)+b'\nBAD'),('duplicate_key',b'{"url":"a","url":"b"}'),('NaN',b'{"a":NaN}')]:checks['reject_'+name]=classify(raw,1)['state']=='UNKNOWN_CDXJ'
 # The same eligibility predicate governs redirects, framing and capped streams.
 for name,status,declared,body in [('redirect',302,2,b'{}'),('truncated',200,50,b'{}'),('over_limit',200,1048577,b'x'*1048577)]:
  d=out/name;d.mkdir();r=p['requests'][0];active=BaseFixture({'index.commoncrawl.org':{'status':status,'headers':[('Content-Type','application/x-ndjson'),('Content-Length',str(declared))],'bodyChunks':[body]}})
  e=b.transport.capture_request(dict(r,expectedBodyKind=None),str(d),active,b.transport.Budget(),str(d/'collector.log'))
  checks['transport_refuse_'+name]=not raw_eligible(e) and active.connect_calls==0
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=25)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr);checks['fresh_process_readback']=proc.returncode==0
 for kind in ('body','order'):
  d=out/('tamper-'+kind);shutil.copytree(out/'fixture',d)
  if kind=='body':(d/Path(s['envelopes'][0]['bodyPath']).name).write_bytes(b'changed')
  else:
   q=b.strict_json((d/'summary.json').read_bytes());q['envelopes'].reverse();(d/'summary.json').write_bytes(b.common.canonical_bytes(q))
  try:readback(d,'fixture');checks['deny_'+kind+'_tamper']=False
  except ValueError:checks['deny_'+kind+'_tamper']=True
 checks['public_IP']=b.common.select_address(['93.184.216.34'])=='93.184.216.34'
 for name,addresses in [('private',['127.0.0.1']),('mixed',['93.184.216.34','127.0.0.1'])]:
  try:b.common.select_address(addresses);checks['deny_'+name+'_DNS']=False
  except b.common.ContractError:checks['deny_'+name+'_DNS']=True
 launcher=REPO/b.OWN[1]
 proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=25)
 (out/'launcher-denial.stdout').write_text(proc.stdout);(out/'launcher-denial.stderr').write_text(proc.stderr);checks['launcher_gate_before_job']=proc.returncode==2 and 'NO_CC_NATIVE_GATE' in proc.stderr
 result={'passed':all(checks.values()),'checks':checks,'planSha256':sha,'sourceClosure':b.closure(),'networkRequests':0,'formalDataAccepted':False}
 (out/'verify.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps({'passed':result['passed'],'checks':len(checks),'failed':[k for k,v in checks.items() if not v]}));return 0 if result['passed'] else 3

def main():
 args={}
 for arg in sys.argv[1:]:
  if not arg.startswith('--') or '=' not in arg:raise ValueError('arguments')
  k,v=arg[2:].split('=',1)
  if k in args:raise ValueError('duplicate argument')
  args[k]=v
 out=Path(args.get('out',''));mode=args.get('mode')
 if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
 if mode=='verify' and set(args)=={'mode','out'}:return verify(out)
 if mode=='readback' and set(args)=={'mode','out','expected'}:
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' and os.environ.get('FAMS_PHASE33_SANDBOX') not in ('fixture','live'):raise ValueError('isolated readback')
  readback(out,args['expected']);print('{"readback":true}');return 0
 if set(args)!={'mode','job','out'} or mode not in ('fixture','live') or str(out)!='/work/batch/capture':raise ValueError('fixed capture args')
 p,_,_=current_plan()
 if args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed job')
 s=b.capture(p,mode,out)
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out),'--expected='+mode],capture_output=True,text=True,timeout=25)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr)
 if proc.returncode:raise ValueError('fresh process readback failed')
 result=interpret(s,out);(out/'lookup-evidence.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0

if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('CC_NATIVE_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
