#!/usr/bin/env python3
"""Three fixed Wayback metadata lookups; reuse accepted TLS/raw transport unchanged."""
from __future__ import annotations
import hashlib,json,os,re,sys,subprocess,shutil
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit,urlencode,parse_qs

REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
SOURCE='backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/'
PINNED={
 SOURCE+'collector.py':(40787,'d7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 SOURCE+'contracts.py':(44494,'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 SOURCE+'tests.py':(67502,'058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'),
 'scripts/research-formal-source-sandbox.sh':(8108,'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
 SOURCE+'batch.py':(19399,'611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'),
 'scripts/research-phase33-batch-sandbox.sh':(11551,'4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339'),
}
PLAN_NAME='674_PHASE_3_3_ARCHIVE_LOOKUP_EXACT_PLAN.json'
GATE_NAME='678_PHASE_3_3_ARCHIVE_LOOKUP_LIVE_GATE.json'
ORIGINALS=[
 ('ARCHIVE-AVAILABLE-CAPCO-2025H1-ORIGINAL82','https://sp.capco.org.cn:82/file/202603/hangyefenlei/2025shangban/hangyefenleigupiaodaima.pdf'),
 ('ARCHIVE-AVAILABLE-CAPCO-2025H2-ORIGINAL82','https://sp.capco.org.cn:82/file/202604/hangyefenlei/2025xiaban/2025xiabangupiaodaima.pdf'),
 ('ARCHIVE-AVAILABLE-CAPCO-2026H1-ORIGINAL82','https://sp.capco.org.cn:82/file/202609/gwfile/2026shangbangupiaodaima.pdf')]
EXPECTED={'schemaVersion':'elg.phase33.source-batch.v1','batchId':'ARCHIVE-AVAILABLE-THREE-01','owner':'Codex','fixtureJob':'elg-phase33-archive-availability-fixture-20261112','liveJob':'elg-phase33-archive-availability-live-20261112','requests':[{'id':k,'url':'https://archive.org/wayback/available?'+urlencode({'url':u,'timestamp':'20261026000000'}),'method':'GET','expectedBodyKind':'json','maxResponseBytes':1048576,'timeoutSeconds':25,'headers':{'User-Agent':'FAMS-isolated-research/1.0','Accept':'application/json','Referer':'https://archive.org/help/wayback_api.php'}} for k,u in ORIGINALS],'limits':{'attempts':3,'aggregateBodyBytes':3145728,'jobSeconds':300,'retries':0,'redirectFollows':0},'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
digest=lambda raw:hashlib.sha256(raw).hexdigest()
for relative,(size,h) in PINNED.items():
 raw=(REPO/relative).read_bytes()
 if len(raw)!=size or digest(raw)!=h:raise RuntimeError('accepted source drift:'+relative)
sys.path.insert(0,str(Path(__file__).parent))
import batch as b
b.ACCEPTED=PINNED
b.OWN=(SOURCE+'archive_availability.py','scripts/research-phase33-archive-availability-sandbox.sh')
b.HOSTS={'archive.org'}

def fields():
 text=(REPO/DOC/'CURRENT_STAGE_CHECKPOINT.md').read_text()
 block=text.split('## 当前663 Campaign接续',1)[1].split('\n## ',1)[0]
 result={}
 for k,v in re.findall(r'^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$',block,re.M):
  if k in result:raise ValueError('duplicate current field')
  result[k]=v
 return result

def validate_plan(p):
 if b.common.canonical_bytes(p)!=b.common.canonical_bytes(EXPECTED):raise ValueError('fixed archive plan differs')
 return p
b.validate_plan=validate_plan

def current_plan():
 f=fields()
 if f.get('activeArchivePlan')!=PLAN_NAME:raise ValueError('archive plan closed')
 path=REPO/DOC/PLAN_NAME;b.common.reject_symlink_ancestors(str(path));raw=path.read_bytes()
 if len(raw)>524288 or digest(raw)!=f.get('activeArchivePlanSha256'):raise ValueError('archive plan hash')
 return validate_plan(b.strict_json(raw)),PLAN_NAME,digest(raw)
b.current_plan=current_plan

def read_gate(p):
 current,_,h=current_plan()
 if current!=p:raise ValueError('archive plan changed')
 f=fields()
 if f.get('activeArchiveReceipt')!=GATE_NAME:raise ValueError('NO_ARCHIVE_GATE')
 path=REPO/DOC/GATE_NAME;b.common.reject_symlink_ancestors(str(path));raw=path.read_bytes()
 if digest(raw)!=f.get('activeArchiveReceiptSha256'):raise ValueError('archive gate hash')
 return b.validate_gate(b.strict_json(raw),p,h)
b.read_gate=read_gate

base_readback=b.readback
def readback(out,expected_mode):
 data=base_readback(out,expected_mode)
 if [e['requestId'] for e in data['envelopes']]!=[k for k,_ in ORIGINALS]:raise ValueError('archive envelope order differs')
 return data
b.readback=readback

# Same injected raw-framing transport, with three deliberately different metadata cases.
def fixture_body(url):
 orig=parse_qs(urlsplit(url).query,strict_parsing=True)['url'][0]
 if orig==ORIGINALS[2][1]:return b'{"archived_snapshots":{}}'
 stamp='20261025000000' if orig==ORIGINALS[0][1] else '20261101000000'
 return b.common.canonical_bytes({'archived_snapshots':{'closest':{'available':True,'url':'https://web.archive.org/web/'+stamp+'/'+orig,'timestamp':stamp,'status':'200'}}})
BaseFixture=b.transport.FixtureTransport
class ArchiveFixture(BaseFixture):
 def fetch(self,address,host,path,query,headers,reader_limit):
  url='https://'+host+path+('?' + query if query else '');body=fixture_body(url)
  self.script={host:{'status':200,'headers':[('Content-Type','application/json'),('Content-Length',str(len(body)))],'bodyChunks':[body]}}
  return super().fetch(address,host,path,query,headers,reader_limit)
b.transport.FixtureTransport=ArchiveFixture

def classify(raw,original):
 """Only candidate metadata, never content/version/PIT acceptance or a fetch instruction."""
 result={'state':'UNKNOWN_METADATA','originalUrl':original,'candidateOnly':True,'formalQualified':False,'captureTime':None,'captureUrl':None,'historicalConsumptionCutoffsVerified':False}
 try:
  j=b.strict_json(raw);snap=j['archived_snapshots']
  if type(snap) is not dict:raise ValueError('snapshot object')
  if not snap:return dict(result,state='NO_ACCESSIBLE_CAPTURE_REPORTED')
  c=snap['closest'];t=c['timestamp'];url=c['url']
  if type(c.get('available')) is not bool or c['available'] is not True or c.get('status')!='200':raise ValueError('not available success')
  if not isinstance(t,str) or not re.fullmatch(r'[0-9]{14}',t):raise ValueError('timestamp')
  datetime.strptime(t,'%Y%m%d%H%M%S')
  if not isinstance(url,str):raise ValueError('capture URL')
  u=urlsplit(url)
  expected='/web/'+t+'/'+original
  if u.scheme not in ('https','http') or u.netloc!='web.archive.org' or u.path!=expected or u.query or u.fragment:raise ValueError('capture original/time identity')
  if 'url' in j and j['url']!=original:raise ValueError('metadata original differs')
  result.update(captureTime=t,captureUrl=url)
  return dict(result,state='FUTURE_CLOSEST_NOT_CANDIDATE' if t>'20261026000000' else 'PRIOR_CAPTURE_METADATA_ONLY')
 except (ValueError,KeyError,TypeError,UnicodeError):return result

def interpret_envelopes(envelopes,out):
 by_id={e['requestId']:e for e in envelopes}
 if len(by_id)!=len(envelopes) or set(by_id)!={k for k,_ in ORIGINALS}:raise ValueError('archive interpretation IDs')
 rows=[]
 for request_id,original in ORIGINALS:
  e=by_id[request_id]
  if e['complete']:row=classify((out/Path(e['bodyPath']).name).read_bytes(),original)
  else:row={'state':'TRANSPORT_UNAVAILABLE_NOT_ARCHIVE_ABSENCE','originalUrl':original,'formalQualified':False}
  rows.append(dict(row,requestId=request_id,httpStatus=e['httpStatus'],error=e['error']))
 return rows

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=current_plan();checks={}
 checks['exact_plan_positive']=validate_plan(p)==p
 variants=[('host',lambda q:q['requests'][0].update(url='https://localhost/private')),('method',lambda q:q['requests'][0].update(method='POST')),('query',lambda q:q['requests'][0].update(url=q['requests'][0]['url']+'&callback=x')),('old_8MiB',lambda q:q['requests'][0].update(maxResponseBytes=8388608)),('old_900s',lambda q:q['limits'].update(jobSeconds=900)),('redirect_budget',lambda q:q['limits'].update(redirectFollows=1)),('extra_request',lambda q:q['requests'].append(dict(q['requests'][0])))]
 for name,fn in variants:
  q=json.loads(json.dumps(p));fn(q)
  try:validate_plan(q);checks['reject_'+name]=False
  except ValueError:checks['reject_'+name]=True
 try:b.capture(p,'live',out/'denied');checks['missing_gate_before_output']=False
 except ValueError as e:checks['missing_gate_before_output']='NO_ARCHIVE_GATE' in str(e) and not (out/'denied').exists()
 proc=subprocess.run(['bash',str(REPO/b.OWN[1]),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=20)
 checks['host_missing_gate_before_job']=proc.returncode==2 and 'NO_ARCHIVE_GATE' in proc.stderr
 summary=b.capture(p,'fixture',out/'fixture',native=False)
 checks['actual_three_json_captures']=len(summary['envelopes'])==3 and all(e['complete'] for e in summary['envelopes'])
 for e in summary['envelopes']:checks['exact_fixture_'+e['requestId']]=(out/'fixture'/Path(e['bodyPath']).name).read_bytes()==fixture_body(e['url'])
 c=[classify(fixture_body(x['url']),orig) for x,(_,orig) in zip(p['requests'],ORIGINALS)]
 checks['prior_metadata_only']=c[0]['state']=='PRIOR_CAPTURE_METADATA_ONLY' and c[0]['formalQualified'] is False
 checks['future_rejected']=c[1]['state']=='FUTURE_CLOSEST_NOT_CANDIDATE'
 checks['empty_not_absence_proof']=c[2]['state']=='NO_ACCESSIBLE_CAPTURE_REPORTED'
 j=b.strict_json(fixture_body(p['requests'][0]['url']))
 for name,key,value in [('bool_type','available',1),('timestamp_invalid','timestamp','20261325000000'),('URL_time','url',j['archived_snapshots']['closest']['url'].replace('20261025','20261024')),('original_port','url',j['archived_snapshots']['closest']['url'].replace(':82',':443'))]:
  q=json.loads(json.dumps(j));q['archived_snapshots']['closest'][key]=value
  checks['reject_metadata_'+name]=classify(b.common.canonical_bytes(q),ORIGINALS[0][1])['state']=='UNKNOWN_METADATA'
 for status in [302,404]:
  d=out/('status'+str(status));d.mkdir();r=p['requests'][0];body=b'{}';t=BaseFixture({'archive.org':{'status':status,'headers':[('Content-Type','application/json'),('Content-Length','2')],'bodyChunks':[body]}})
  e=b.transport.capture_request(r,str(d),t,b.transport.Budget(),str(d/'collector.log'));checks['actual_status_'+str(status)+'_ineligible']=e['complete'] is False
 d=out/'truncated';d.mkdir();e=b.transport.capture_request(p['requests'][0],str(d),BaseFixture({'archive.org':{'status':200,'headers':[('Content-Type','application/json'),('Content-Length','20')],'bodyChunks':[b'{}']}}),b.transport.Budget(),str(d/'collector.log'));checks['actual_truncation_ineligible']=e['complete'] is False
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr);checks['fresh_process_readback']=proc.returncode==0
 d=out/'tampered';shutil.copytree(out/'fixture',d);e=summary['envelopes'][0];(d/Path(e['bodyPath']).name).write_bytes(b'tamper')
 try:b.readback(d,'fixture');checks['body_tamper_refused']=False
 except ValueError:checks['body_tamper_refused']=True
 d=out/'reordered';shutil.copytree(out/'fixture',d);q=b.strict_json((d/'summary.json').read_bytes());q['envelopes'].reverse();(d/'summary.json').write_bytes(b.common.canonical_bytes(q))
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(d),'--expected=fixture'],capture_output=True,text=True,timeout=20)
 (out/'reorder-readback.stdout').write_text(proc.stdout);(out/'reorder-readback.stderr').write_text(proc.stderr)
 checks['new_process_reordered_summary_refused']=proc.returncode==2 and 'archive envelope order differs' in proc.stderr
 positive=interpret_envelopes(list(reversed(summary['envelopes'])),out/'fixture')
 checks['interpretation_bound_by_request_ID']=all(x['requestId']==k and x['originalUrl']==u for x,(k,u) in zip(positive,ORIGINALS)) and positive[2]['state']=='NO_ACCESSIBLE_CAPTURE_REPORTED'
 gate=dict(schemaVersion='elg.phase33.source-batch-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_SOURCE_BATCH',jobId=p['liveJob'],planSha256=sha,sourceClosure=b.closure(),sourceClosureSha256=digest(b.common.canonical_bytes(b.closure())),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(x['id'] for x in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 checks['bound_gate_positive']=b.validate_gate(gate,p,sha)==gate
 gate['sourceClosureSha256']='0'*64
 try:b.validate_gate(gate,p,sha);checks['source_drift_refused']=False
 except ValueError:checks['source_drift_refused']=True
 saved_fields=globals()['fields'];old_fields=dict(saved_fields());old_fields.update(activeBatchReceipt=GATE_NAME,activeBatchReceiptSha256='a'*64,activeArchiveReceipt='none')
 globals()['fields']=lambda:old_fields
 try:
  try:b.capture(p,'live',out/'old-batch-denied');checks['old_batch_gate_not_authority']=False
  except ValueError as e:checks['old_batch_gate_not_authority']='NO_ARCHIVE_GATE' in str(e) and not (out/'old-batch-denied').exists()
 finally:globals()['fields']=saved_fields
 result={'checks':checks,'passed':all(checks.values()),'sourceClosure':b.closure(),'planSha256':sha,'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
 (out/'verify.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps({'passed':result['passed'],'checks':len(checks),'failed':[k for k,v in checks.items() if not v]}));return 0 if result['passed'] else 3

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
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' and os.environ.get('FAMS_PHASE33_SANDBOX') not in ('fixture','live'):raise ValueError('isolated readback required')
  b.readback(out,args['expected']);print('{"readback":true}');return 0
 if set(args)!={'mode','job','out'} or mode not in ('fixture','live') or str(out)!='/work/batch/capture':raise ValueError('fixed args')
 p,_,_=current_plan()
 if args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed job')
 s=b.capture(p,mode,out)
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out),'--expected='+mode],capture_output=True,text=True,timeout=20)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr)
 if proc.returncode:raise ValueError('fresh process raw readback failed')
 interpreted=interpret_envelopes(s['envelopes'],out)
 result={'mode':mode,'interpretation':interpreted,'attempts':s['attempts'],'bodyBytes':s['bodyBytes'],'formalDataAccepted':False,'PITAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
 (out/'lookup-evidence.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0

if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('ARCHIVE_LOOKUP_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
