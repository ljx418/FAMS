#!/usr/bin/env python3
"""Second and last archive path: exact CDX metadata, no snapshot body requests."""
from __future__ import annotations
import hashlib,json,os,re,sys,subprocess,shutil
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
REPO=Path(__file__).resolve().parents[6]
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/archive_availability.py': (15641, 'e7eeb90cb82808fc63249a0e546aa6194c7bcbe0a9b85f80546cd6b3729912b6'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/batch.py': (19399, '611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-archive-availability-sandbox.sh': (11491, 'd1d8f50bedc2864c8209f27ea27bfa00b98183b35969b52909a9c64877545077'), 'scripts/research-phase33-batch-sandbox.sh': (11551, '4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339')}
digest=lambda raw:hashlib.sha256(raw).hexdigest()
for name,(size,h) in PINNED.items():
 raw=(REPO/name).read_bytes()
 if len(raw)!=size or digest(raw)!=h:raise RuntimeError('accepted source drift:'+name)
sys.path.insert(0,str(Path(__file__).parent))
import archive_availability as a
b=a.b
a.PLAN_NAME='688_PHASE_3_3_ARCHIVE_CDX_EXACT_PLAN.json'
a.GATE_NAME='692_PHASE_3_3_ARCHIVE_CDX_LIVE_GATE.json'
a.EXPECTED={'schemaVersion': 'elg.phase33.source-batch.v1', 'batchId': 'ARCHIVE-CDX-THREE-02', 'owner': 'Codex', 'fixtureJob': 'elg-phase33-archive-cdx-fixture-20261112', 'liveJob': 'elg-phase33-archive-cdx-live-20261112', 'requests': [{'id': 'ARCHIVE-CDX-CAPCO-2025H1-ORIGINAL82', 'url': 'https://web.archive.org/cdx/search/cdx?url=https%3A%2F%2Fsp.capco.org.cn%3A82%2Ffile%2F202603%2Fhangyefenlei%2F2025shangban%2Fhangyefenleigupiaodaima.pdf&matchType=exact&output=json&fl=timestamp%2Coriginal%2Cstatuscode%2Cdigest&filter=statuscode%3A200&to=20261026000000&limit=20&gzip=false', 'method': 'GET', 'expectedBodyKind': 'json', 'maxResponseBytes': 1048576, 'timeoutSeconds': 25, 'headers': {'User-Agent': 'FAMS-isolated-research/1.0', 'Accept': 'application/json', 'Referer': 'https://archive.org/help/wayback_api.php'}}, {'id': 'ARCHIVE-CDX-CAPCO-2025H2-ORIGINAL82', 'url': 'https://web.archive.org/cdx/search/cdx?url=https%3A%2F%2Fsp.capco.org.cn%3A82%2Ffile%2F202604%2Fhangyefenlei%2F2025xiaban%2F2025xiabangupiaodaima.pdf&matchType=exact&output=json&fl=timestamp%2Coriginal%2Cstatuscode%2Cdigest&filter=statuscode%3A200&to=20261026000000&limit=20&gzip=false', 'method': 'GET', 'expectedBodyKind': 'json', 'maxResponseBytes': 1048576, 'timeoutSeconds': 25, 'headers': {'User-Agent': 'FAMS-isolated-research/1.0', 'Accept': 'application/json', 'Referer': 'https://archive.org/help/wayback_api.php'}}, {'id': 'ARCHIVE-CDX-CAPCO-2026H1-ORIGINAL82', 'url': 'https://web.archive.org/cdx/search/cdx?url=https%3A%2F%2Fsp.capco.org.cn%3A82%2Ffile%2F202609%2Fgwfile%2F2026shangbangupiaodaima.pdf&matchType=exact&output=json&fl=timestamp%2Coriginal%2Cstatuscode%2Cdigest&filter=statuscode%3A200&to=20261026000000&limit=20&gzip=false', 'method': 'GET', 'expectedBodyKind': 'json', 'maxResponseBytes': 1048576, 'timeoutSeconds': 25, 'headers': {'User-Agent': 'FAMS-isolated-research/1.0', 'Accept': 'application/json', 'Referer': 'https://archive.org/help/wayback_api.php'}}], 'limits': {'attempts': 3, 'aggregateBodyBytes': 3145728, 'jobSeconds': 300, 'retries': 0, 'redirectFollows': 0}, 'formalDataAccepted': False, 'performanceAuthorized': False, 'productionAuthorized': False}
a.ORIGINALS=[(e['id'],parse_qs(urlsplit(e['url']).query,strict_parsing=True)['url'][0]) for e in a.EXPECTED['requests']]
b.ACCEPTED=PINNED
b.OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/archive_cdx.py','scripts/research-phase33-archive-cdx-sandbox.sh')
b.HOSTS={'web.archive.org'}
HEADER=['timestamp','original','statuscode','digest']

def classify(raw,original):
 result={'state':'UNKNOWN_CDX_METADATA','originalUrl':original,'formalQualified':False,'historicalConsumptionCutoffsVerified':False,'indexComplete':False,'possiblyCapped':False,'rows':[]}
 try:
  rows=b.strict_json(raw)
  if rows==[]:return dict(result,state='NO_CDX_ROWS_REPORTED')
  if type(rows) is not list or rows[0]!=HEADER or len(rows)>21:raise ValueError('CDX header/cap')
  values=[]
  for row in rows[1:]:
   if type(row) is not list or len(row)!=4 or any(type(x) is not str for x in row):raise ValueError('CDX row')
   t,u,status,reported_digest=row
   if not re.fullmatch('[0-9]{14}',t):raise ValueError('CDX timestamp')
   datetime.strptime(t,'%Y%m%d%H%M%S')
   if t>'20261026000000' or u!=original or status!='200' or not reported_digest or len(reported_digest)>200:raise ValueError('CDX row time/original/status/digest')
   values.append({'captureTime':t,'originalUrl':u,'statuscode':status,'reportedArchiveDigest':reported_digest,'digestAlgorithm':'UNPROVEN_NOT_SHA256_CONTENT_PROOF'})
  return dict(result,state='CDX_ROWS_REPORTED_NOT_QUALIFIED' if values else 'NO_CDX_ROWS_REPORTED',rows=values,possiblyCapped=len(values)==20)
 except (ValueError,KeyError,TypeError,UnicodeError):return result

a.classify=classify

def fixture_body(url):
 original=parse_qs(urlsplit(url).query,strict_parsing=True)['url'][0]
 if original==a.ORIGINALS[2][1]:return b'[]'
 stamp='20261025000000' if original==a.ORIGINALS[0][1] else '20261101000000'
 return b.common.canonical_bytes([HEADER,[stamp,original,'200','SYNTHETIC-CDX-DIGEST']])
class CdxFixture(a.BaseFixture):
 def fetch(self,address,host,path,query,headers,reader_limit):
  body=fixture_body('https://'+host+path+'?'+query)
  self.script={host:{'status':200,'headers':[('Content-Type','application/json'),('Content-Length',str(len(body)))],'bodyChunks':[body]}}
  return super().fetch(address,host,path,query,headers,reader_limit)
b.transport.FixtureTransport=CdxFixture

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline required')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=a.current_plan();checks={}
 checks['fixed_CDX_plan_positive']=a.validate_plan(p)==p
 changes=[('host',lambda q:q['requests'][0].update(url=q['requests'][0]['url'].replace('web.archive.org','localhost'))),('method',lambda q:q['requests'][0].update(method='POST')),('query_scope',lambda q:q['requests'][0].update(url=q['requests'][0]['url'].replace('matchType=exact','matchType=prefix'))),('gzip',lambda q:q['requests'][0].update(url=q['requests'][0]['url'].replace('gzip=false','gzip=true'))),('old_8MiB',lambda q:q['requests'][0].update(maxResponseBytes=8388608)),('old_900s',lambda q:q['limits'].update(jobSeconds=900)),('extra_request',lambda q:q['requests'].append(dict(q['requests'][0])))]
 for name,fn in changes:
  q=json.loads(json.dumps(p));fn(q)
  try:a.validate_plan(q);checks['reject_'+name]=False
  except ValueError:checks['reject_'+name]=True
 try:b.capture(p,'live',out/'denied');checks['missing_gate_before_directory']=False
 except ValueError as e:checks['missing_gate_before_directory']='NO_ARCHIVE_GATE' in str(e) and not (out/'denied').exists()
 proc=subprocess.run(['bash',str(REPO/b.OWN[1]),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=20)
 checks['host_missing_gate_before_job']=proc.returncode==2 and 'NO_ARCHIVE_GATE' in proc.stderr
 s=b.capture(p,'fixture',out/'fixture',native=False);checks['three_real_framed_fixture_captures']=len(s['envelopes'])==3 and all(e['complete'] for e in s['envelopes'])
 orig=a.ORIGINALS[0][1];valid=[HEADER,['20261025000000',orig,'200','SYNTHETIC-CDX-DIGEST']]
 c=classify(b.common.canonical_bytes(valid),orig);checks['valid_metadata_not_PIT']=c['state']=='CDX_ROWS_REPORTED_NOT_QUALIFIED' and c['formalQualified'] is False
 checks['empty_not_absence']=classify(b'[]',orig)['state']=='NO_CDX_ROWS_REPORTED'
 checks['header_only_not_absence']=classify(b.common.canonical_bytes([HEADER]),orig)['state']=='NO_CDX_ROWS_REPORTED'
 c=classify(b.common.canonical_bytes([HEADER]+valid[1:]*20),orig);checks['twenty_rows_not_complete']=c['possiblyCapped'] and c['indexComplete'] is False
 for name,col,value in [('future',0,'20261101000000'),('invalid_date',0,'20261301000000'),('original_port',1,orig.replace(':82',':443')),('original_scheme',1,orig.replace('https:','http:')),('numeric_status',2,200),('bad_status',2,'404'),('missing_digest',3,'')]:
  q=json.loads(json.dumps(valid));q[1][col]=value
  checks['reject_'+name]=classify(b.common.canonical_bytes(q),orig)['state']=='UNKNOWN_CDX_METADATA'
 q=json.loads(json.dumps(valid));q[0]=list(reversed(HEADER));checks['reject_header']=classify(b.common.canonical_bytes(q),orig)['state']=='UNKNOWN_CDX_METADATA'
 q=json.loads(json.dumps(valid));q[1].pop();checks['reject_columns']=classify(b.common.canonical_bytes(q),orig)['state']=='UNKNOWN_CDX_METADATA'
 q=json.loads(json.dumps(valid));q.append(['20261101000000',orig,'200','future']);checks['one_bad_row_blocks_whole']=classify(b.common.canonical_bytes(q),orig)['rows']==[]
 for label,path in [('positive',out/'fixture'),('reordered',out/'reordered')]:
  if label=='reordered':
   shutil.copytree(out/'fixture',path);j=b.strict_json((path/'summary.json').read_bytes());j['envelopes'].reverse();(path/'summary.json').write_bytes(b.common.canonical_bytes(j))
  proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(path),'--expected=fixture'],capture_output=True,text=True,timeout=20)
  (out/(label+'.stdout')).write_text(proc.stdout);(out/(label+'.stderr')).write_text(proc.stderr)
  checks[label+'_fresh_readback']=proc.returncode==0 if label=='positive' else proc.returncode==2 and 'archive envelope order differs' in proc.stderr
 rows=a.interpret_envelopes(list(reversed(s['envelopes'])),out/'fixture');checks['ID_bound_interpretation']=all(x['requestId']==k and x['originalUrl']==u for x,(k,u) in zip(rows,a.ORIGINALS))
 result={'checks':checks,'passed':all(checks.values()),'sourceClosure':b.closure(),'planSha256':sha,'networkRequests':0,'formalDataAccepted':False,'productionAuthorized':False}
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
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' and os.environ.get('FAMS_PHASE33_SANDBOX') not in ('fixture','live'):raise ValueError('isolated readback')
  b.readback(out,args['expected']);print('{"readback":true}');return 0
 if set(args)!={'mode','job','out'} or mode not in ('fixture','live') or str(out)!='/work/batch/capture':raise ValueError('fixed args')
 p,_,_=a.current_plan()
 if args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed job')
 s=b.capture(p,mode,out)
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out),'--expected='+mode],capture_output=True,text=True,timeout=20)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr)
 if proc.returncode:raise ValueError('fresh process CDX readback failed')
 result={'mode':mode,'interpretation':a.interpret_envelopes(s['envelopes'],out),'attempts':s['attempts'],'bodyBytes':s['bodyBytes'],'formalDataAccepted':False,'PITAccepted':False,'productionAuthorized':False}
 (out/'lookup-evidence.json').write_bytes(b.common.canonical_bytes(result));print(json.dumps(result));return 0
if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,AssertionError,RuntimeError,OSError) as e:print('ARCHIVE_CDX_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
