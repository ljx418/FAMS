"""697 fixed public GET; raw bytes never execute, no credentials or retries."""
import sys,os,json,hashlib,time,ssl
from pathlib import Path
from urllib.parse import urlsplit
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from closure_capture import PublicTransport
ROOT=Path('/repo'); WORK=Path('/work')
DOC=ROOT/'docs/audits/qqq-research'
def sha(b): return hashlib.sha256(b).hexdigest()
def need(ok,msg):
 if not ok: raise ValueError(msg)
def authority(m,l,rid,mode,job):
 need(m['stage']=='QQQ-CURRENT-PAPER-697' and m['owner']=='root','MANIFEST_OWNER')
 need(l['state']=='C0_IMPLEMENTING' and not l['haltedClaude429'],'STAGE_AUTHORITY')
 req=m['requests'][rid]; u=urlsplit(req['url'])
 need(req['method']=='GET' and u.scheme=='https' and u.hostname in ('api.nasdaq.com','query1.finance.yahoo.com','www.hsbc.com.hk','www.nasdaq.com','www.sec.gov') and not u.username and not u.password and u.port is None and not u.fragment,'URL_SCOPE')
 need(set(req)=={'id','method','url','class','symbol','maxBodyBytes'} and req['id']==rid and 0<req['maxBodyBytes']<=2097152,'REQUEST_SCOPE')
 need(l['manifestSHA256']==sha((DOC/'698_CURRENT_PAPER_REQUEST_MANIFEST.json').read_bytes()),'MANIFEST_PIN')
 for path,h in m['sourceIdentities'].items():need(sha((ROOT/path).read_bytes())==h,'SOURCE_DRIFT')
 if mode=='live':
  a=l['attempts']; need(l['reservation']=={'id':rid,'jobId':job} and sum(x['id']==rid for x in a)==1,'RESERVATION')
  need(next(x for x in a if x['id']==rid)['jobId']==job,'JOB_ID')
  need(sum(x['class']=='MARKET' for x in a)<=4 and sum(x['class']=='DOCUMENT' for x in a)<=4,'COUNT_BUDGET')
  need(sum(x.get('bytes',0) for x in a if x['class']=='MARKET')<=8388608 and sum(x.get('elapsedSeconds',0) for x in a if x['class']=='MARKET')<240,'GLOBAL_BUDGET')
  need(u.hostname not in l['closedHosts'],'SOURCE_CLOSED')
 return req
def run():
 rid,mode=sys.argv[1:];need(mode in ('fixture','live'),'MODE')
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-current-paper-v1','SANDBOX')
 m=json.loads((DOC/'698_CURRENT_PAPER_REQUEST_MANIFEST.json').read_bytes());l=json.loads((DOC/'699_CURRENT_PAPER_ATTEMPT_LEDGER.json').read_bytes())
 req=authority(m,l,rid,mode,os.environ.get('FAMS_QQQ_PUBLIC_JOB'))
 need(ssl.create_default_context().get_ca_certs(),'TRUST_STORE')
 result={'id':rid,'url':req['url'],'class':req['class'],'mode':mode,'state':'FAILED','httpStatus':None,'bytes':0,'asOfSession':'2026-11-20','startedUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'logicalAttemptConsumed':int(mode=='live'),'credentialsLoaded':False,'redirectFollowed':False}
 (WORK/'consumed.json').open('x').write(json.dumps(result))
 transport=None;chunks=None;start=time.monotonic();raw=bytearray()
 try:
  if mode=='fixture':
   need(not Path('/proc/net/route').read_text().splitlines()[1:],'NETWORK_ROUTE')
   need(not Path('/repo/backend/prisma').exists() and not Path('/home/administrator').exists(),'HOST_HIDDEN')
   try:(ROOT/'AGENTS.md').open('ab')
   except OSError:pass
   else:raise ValueError('SOURCE_WRITABLE')
   import copy
   probes=0
   for altered in ('owner','url','pin','reserve'):
    mm,ll=copy.deepcopy(m),copy.deepcopy(l)
    if altered=='owner':mm['owner']='foreign'
    if altered=='url':mm['requests'][rid]['url']='http://127.0.0.1/'
    if altered=='pin':ll['manifestSHA256']='0'*64
    if altered=='reserve':ll['reservation']=None
    try:authority(mm,ll,rid,'live','wrong-job')
    except (ValueError,KeyError,TypeError):probes+=1
    else:raise ValueError('NEGATIVE_AUTHORITY')
   result['fixtureGuardsRejected']=probes
   status,headers,chunks=200,{'content-type':'application/json'},iter([b'{}'])
  else:
   transport=PublicTransport(req);result['networkDispatchAttempted']=True
   status,headers,chunks=transport(req)
  result['httpStatus']=status
  need(headers.get('content-encoding','identity').lower() in ('identity',''),'ENCODING_REJECTED')
  if headers.get('content-length'):need(int(headers['content-length'])<=req['maxBodyBytes'],'DECLARED_BODY_LIMIT')
  with (WORK/'response.raw').open('xb') as out:
   for b in chunks:
    need(time.monotonic()-start<=45,'WALL_DEADLINE')
    need(len(raw)+len(b)<=req['maxBodyBytes'],'BODY_LIMIT');raw.extend(b);out.write(b)
  result.update(state='RAW_CAPTURED_UNQUALIFIED' if status==200 else 'PROVIDER_NON200',headers={k:v for k,v in headers.items() if k in ('content-type','content-length','location','etag')})
 except Exception as e:result.update(errorType=type(e).__name__,error=str(e)[:350])
 finally:
  if chunks is not None and hasattr(chunks,'close'):chunks.close()
  if transport:transport.close();result['transportAudit']=transport.audit
  result.update(bytes=len(raw),sha256=sha(raw),elapsedSeconds=round(time.monotonic()-start,4))
  (WORK/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result),flush=True)
 return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
if __name__=='__main__':raise SystemExit(run())
