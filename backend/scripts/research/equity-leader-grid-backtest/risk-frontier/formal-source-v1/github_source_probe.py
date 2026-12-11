#!/usr/bin/env python3
"""Four source-backed probes; immutable accepted transport, no strategy or full-package claims."""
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
b.OWN=(SOURCE+'github_source_probe.py','scripts/research-phase33-github-source-probe-sandbox.sh')
b.HOSTS={'datacenter-web.eastmoney.com','query.sse.com.cn','www.szse.cn','web.ifzq.gtimg.cn'}
PLAN='749_GITHUB_SOURCE_PROBE_EXACT_PLAN.json'
PLAN_SHA='c0bdb70f88d618705014d82a2d516412550d842fc31593b587b23b297b7ea8de'
GATE='751_GITHUB_SOURCE_PROBE_LIVE_GATE.json'
ENGINEERING='750_GITHUB_PROBE_ENGINEERING_RECEIPT.json'
RAW_POLICY='RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED'

def fields():
 text=(REPO/DOC/'CURRENT_STAGE_CHECKPOINT.md').read_text()
 if text.count('## 当前GitHub替代源与Eastmoney诊断')!=1:raise ValueError('unique native authority section')
 block=text.split('## 当前GitHub替代源与Eastmoney诊断',1)[1].split('\n## ',1)[0]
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
 if f.get('githubProbePlan')!=PLAN or f.get('githubProbePlanSha256')!=PLAN_SHA or digest(raw)!=PLAN_SHA:raise ValueError('native plan closed/drift')
 return validate_plan(b.strict_json(raw)),PLAN,PLAN_SHA
b.current_plan=current_plan

def read_gate(p):
 current,_,sha=current_plan();f=fields()
 if current!=p or f.get('githubProbeReceipt')!=GATE:raise ValueError('NO_GITHUB_PROBE_GATE')
 path=REPO/DOC/GATE;b.common.reject_symlink_ancestors(str(path));raw=path.read_bytes()
 if digest(raw)!=f.get('githubProbeReceiptSha256'):raise ValueError('native gate hash')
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
 result={'state':'BODY_UNINTERPRETED','formalQualified':False,'PITAccepted':False,'fullSetProven':False,'historicalAvailabilityKnown':False}
 if index==2:
  import io,zipfile
  try:
   with zipfile.ZipFile(io.BytesIO(raw)) as z:
    names=z.namelist()
    if len(names)>1024 or 'xl/workbook.xml' not in names or '[Content_Types].xml' not in names:raise ValueError('xlsx structure')
    return dict(result,state='XLSX_CONTAINER_OBSERVED_UNPARSED',containerEntries=len(names),rowCount=None,dependencySupport='current roster container only;rows/type/date/industry not yetverified')
  except (ValueError,OSError,zipfile.BadZipFile):return dict(result,state='NOT_VALID_XLSX_CONTAINER')
 try:
  j=b.strict_json(raw.decode('utf-8'))
  if type(j) is not dict:raise ValueError('JSON object')
  result['topLevelFields']=sorted(j)[:40]
  if index==0:
   node=j.get('result');rows=node.get('data') if isinstance(node,dict) else None
   if j.get('success') is False or not isinstance(rows,list):return dict(result,state='API_ERROR_OR_SCHEMA_UNEXPECTED',providerMessage=str(j.get('message',''))[:200],providerCode=j.get('code'))
   return dict(result,state='SCHEMA_OBSERVED',rowCount=len(rows),observedRowFields=sorted({k for r in rows[:3] if isinstance(r,dict) for k in r})[:80],reportedPages=node.get('pages'),reportedCount=node.get('count'),dependencySupport='D5 thirdparty corporate-action sample;empty not no-event')
  if index==1:
   rows=j.get('result')
   if not isinstance(rows,list):return dict(result,state='API_ERROR_OR_SCHEMA_UNEXPECTED')
   return dict(result,state='SCHEMA_OBSERVED',rowCount=len(rows),observedRowFields=sorted({k for r in rows[:3] if isinstance(r,dict) for k in r})[:80],pageHelp=j.get('pageHelp'),dependencySupport='D1 mixed-market delisted sample;DELIST_DATE not yetsemantic-qualified')
  node=j.get('data',{}).get('sh600519',{});rows=node.get('day')
  if not isinstance(rows,list):return dict(result,state='API_ERROR_OR_SCHEMA_UNEXPECTED',providerCode=j.get('code'))
  if any(not isinstance(r,list) or len(r)<6 or not isinstance(r[0],str) or not '2026-10-27'<=r[0]<='2026-10-28' for r in rows):return dict(result,state='MARKET_ROWS_OUTSIDE_EXACT_REQUEST_OR_MALFORMED')
  return dict(result,state='SCHEMA_OBSERVED',rowCount=len(rows),observedDates=[r[0] for r in rows],observedRowWidths=sorted({len(r) for r in rows}),dependencySupport='D4 two raw daily rows only;price/volume/basis/availability not yetqualified')
 except (ValueError,TypeError,UnicodeError,AttributeError):
  text=raw[:400].decode('utf-8',errors='replace')
  return dict(result,state='NON_JSON_OR_INVALID_JSON',bodyPrefix=text)

base_readback=b.readback
def readback(out,mode):
 s=base_readback(out,mode);p,_,_=current_plan()
 if [e['requestId'] for e in s['envelopes']]!=[r['id'] for r in p['requests']]:raise ValueError('native envelope order')
 return s
b.readback=readback

def interpret(s,out):
 rows=[]
 for i,e in enumerate(s['envelopes']):
  c=classify((out/Path(e['bodyPath']).name).read_bytes(),i) if raw_eligible(e) else {'state':'RAW_RESPONSE_NOT_ELIGIBLE','formalQualified':False,'PITAccepted':False}
  rows.append(dict(c,requestId=e['requestId'],httpStatus=e['httpStatus'],error=e['error'],responseBytes=e['bodyBytes']))
 return {'terminal':'PROBE_COMPLETED','requests':rows,'httpResponsesObserved':sum(e['httpStatus'] is not None for e in s['envelopes']),'rawEligibleResponses':sum(raw_eligible(e) for e in s['envelopes']),'schemaObservedResponses':sum(r['state']=='SCHEMA_OBSERVED' for r in rows),'formalDataAccepted':False,'PITAccepted':False,'automaticFallbackAllowed':False}

FIXTURE_BODIES=(
 b'{"success":true,"result":{"data":[{"SECURITY_CODE":"000002","REPORT_DATE":"2024-12-31"}],"pages":1,"count":1}}',
 b'{"result":[{"COMPANY_CODE":"600001","LIST_DATE":"1990-01-01","DELIST_DATE":"2020-01-01"}],"pageHelp":{"total":1}}',
 None,
 b'{"code":0,"data":{"sh600519":{"day":[["2026-10-27","100","101","102","99","1000"],["2026-10-28","101","102","103","100","2000"]]}}}')
def fixture_body(url):
 p,_,_=current_plan();index=[r['url'] for r in p['requests']].index(url)
 if index!=2:return FIXTURE_BODIES[index]
 import io,zipfile
 out=io.BytesIO()
 with zipfile.ZipFile(out,'w') as z:
  z.writestr('xl/workbook.xml','<workbook/>');z.writestr('[Content_Types].xml','<Types/>')
 return out.getvalue()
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
 except ValueError as e:checks['no_gate_before_output']='NO_GITHUB_PROBE_GATE' in str(e) and not (out/'denied').exists()
 s=b.capture(p,'fixture',out/'fixture',native=False)
 checks['four_raw_captures']=len(s['envelopes'])==4 and all(raw_eligible(e) for e in s['envelopes'])
 for i,r in enumerate(p['requests']):
  c=classify(fixture_body(r['url']),i);checks['positive_schema_'+str(i)]=c['state']==('XLSX_CONTAINER_OBSERVED_UNPARSED' if i==2 else 'SCHEMA_OBSERVED') and c['formalQualified'] is False
 for name,raw in [('empty',b''),('html',b'<html>challenge</html>'),('invalid',b'BAD'),('duplicate',b'{"result":[],"result":[]}'),('NaN',b'{"a":NaN}')]:checks['reject_'+name]=classify(raw,0)['state']=='NON_JSON_OR_INVALID_JSON'
 checks['empty_result_not_no_event']=classify(b'{"success":true,"result":{"data":[],"pages":1,"count":0}}',0)['fullSetProven'] is False
 checks['provider_error_not_data']=classify(b'{"success":false,"message":"bad query"}',0)['state']=='API_ERROR_OR_SCHEMA_UNEXPECTED'
 checks['out_of_window_market']=classify(b'{"data":{"sh600519":{"day":[["2026-11-01","1","1","1","1","1"]]}}}',3)['state']=='MARKET_ROWS_OUTSIDE_EXACT_REQUEST_OR_MALFORMED'
 checks['invalid_xlsx']=classify(b'PK-not-zip',2)['state']=='NOT_VALID_XLSX_CONTAINER'
 bad=dict(s['envelopes'][0],responseHeaders=[['Content-Encoding','gzip']]);checks['encoding_not_eligible']=not raw_eligible(bad)
 # The same eligibility predicate governs redirects, framing and capped streams.
 for name,status,declared,body in [('redirect',302,2,b'{}'),('truncated',200,50,b'{}'),('over_limit',200,1048577,b'x'*1048577)]:
  d=out/name;d.mkdir();r=p['requests'][0];active=BaseFixture({'datacenter-web.eastmoney.com':{'status':status,'headers':[('Content-Type','application/x-ndjson'),('Content-Length',str(declared))],'bodyChunks':[body]}})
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
 (out/'launcher-denial.stdout').write_text(proc.stdout);(out/'launcher-denial.stderr').write_text(proc.stderr);checks['launcher_gate_before_job']=proc.returncode==2 and 'NO_GITHUB_PROBE_GATE' in proc.stderr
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
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('GITHUB_PROBE_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
