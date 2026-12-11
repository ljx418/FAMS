"""720 one frozen request under dedicated namespace; fixtures never read real key."""
import sys,os,json,time,hashlib,copy
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from transport import scope,wire,BoundTLS,receive,fixture_boundary
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from eodhd_free_capture import EodSecretFD
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research')
def main():
 rid,mode=sys.argv[1:];assert mode in ('fixture','live') and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-paper-runtime-fetch-v1'
 p=json.loads((DOC/'722_PAPER_RUNTIME_REQUEST_POLICY.json').read_text());assert p['stage']=='QQQ-PAPER-RUNTIME-720' and p['owner']=='root' and not p['halted429'];req=p['requests'][rid];assert req['id']==rid
 for rel,h in p['sourceIdentities'].items():assert hashlib.sha256(Path('/repo',rel).read_bytes()).hexdigest()==h
 if req['kind'].startswith('hf_'):
  from hf_fetch import run
  return run(p,req,mode)
 scope(req)
 if mode=='live':
  assert p['state']=='LIVE_AUTHORIZED' and p['fixturePassed'] and p['reservation']=={'id':rid,'jobId':os.environ['FAMS_QQQ_PUBLIC_JOB']}
  assert sum(x['id']==rid for x in p['attempts'])==1 and p['totals']['http']+1<=p['maxHTTP'] and p['totals']['bytes']+req['maxBytes']<=p['maxBytes'] and p['totals']['seconds']<p['maxSeconds'];assert req['end']<=p['frozenLatestCompletedSession']
 (ROOT/'consumed.json').open('x').write(json.dumps({'id':rid,'request':req,'mode':mode}))
 result={'id':rid,'request':req,'mode':mode,'actualHTTP':0,'halted429':False,'receivedBytes':0,'secretLoaded':False,'state':'FAILED'};secret=None;start=time.monotonic()
 try:
  if mode=='fixture':
   assert not Path('/proc/net/route').read_text().splitlines()[1:] and not Path('/repo/backend/prisma').exists()
   class Synthetic:
    _value=bytearray(b'synthetic.runtime.fixture_only_1234')
    def reflected(self,b):return bytes(self._value) in b
   secret=Synthetic();from urllib.parse import urlsplit
   u=urlsplit(req['url']);sample=f'GET {u.path}?{u.query} HTTP/1.1\r\nHost: eodhd.com\r\n\r\n'.encode();assert wire(sample,secret,req).count(b'api_token=')==1
   negatives=0
   for wrong in [dict(req,symbol='AAPL'),dict(req,url='http://127.0.0.1/')]:
    try:scope(wrong)
    except AssertionError:negatives+=1
   assert negatives==2
   result.update(state='FIXTURE_PASSED',namespaceNetworkOff=True,negativeScopeRejected=2,boundary=fixture_boundary(req,secret,ROOT/'fixture.raw'));return result
  secret=EodSecretFD(0);binding=json.loads((DOC/'EODHD_FREE_CREDENTIAL_BINDING.json').read_text());assert hashlib.sha256(secret._value).hexdigest()==binding['fingerprint'];result['secretLoaded']=True
  transport=BoundTLS(req,secret);result['httpAttemptBudgetConsumed']=1;result.update(receive(req,transport,secret,ROOT/'response.raw'));result['transportAudit']=transport.audit;result['actualHTTP']=int(result['httpStatus'] is not None)
 except Exception:result.update(state='FAILED',errorCode='RUNTIME_CAPTURE_REJECTED')
 finally:
  if secret is not None and hasattr(secret,'close'):secret.close()
  result['elapsedSeconds']=round(time.monotonic()-start,4);b=json.dumps(result,indent=2)+'\n';(ROOT/'result.json').write_text(b);(ROOT/'stdout.log').write_text(b);(ROOT/'stderr.log').write_text('');print(b,flush=True)
 return result
if __name__=='__main__':
 r=main();raise SystemExit(0 if r['state'] in ('FIXTURE_PASSED','RAW_CAPTURED_UNQUALIFIED') else 3)
