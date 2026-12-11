"""708 one pinned missing-tail request using existing owner FD; no secret logging."""
import os,sys,json,time,ssl,socket,http.client,hashlib
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from eodhd_free_capture import EodSecretFD
from supplement_doc_capture import DocumentTLS
from tiingo_credential_boundary import close_handles
ROOT=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest()
def need(v,m):
 if not v:raise ValueError(m)
def scope(req):
 u=urlsplit(req['url']);params=parse_qs(u.query)
 need(req['id'] in ('EOD_QQQ','EOD_SPY') and req['symbol'] in ('QQQ','SPY') and req['id']=='EOD_'+req['symbol'],'SYMBOL')
 need(u.scheme=='https' and u.hostname=='eodhd.com' and u.port is None and not u.username and not u.fragment and u.path==f"/api/eod/{req['symbol']}.US",'TARGET')
 need(params=={'from':[req['begin']],'to':['2026-11-20'],'period':['d'],'fmt':['json']} and '2026-01-01'<=req['begin']<='2026-11-20','DATE_SCOPE')
def inject(wire,secret,req):
 scope(req);u=urlsplit(req['url']);prefix=f'GET {u.path}?{u.query} HTTP/1.1\r\nHost: eodhd.com\r\n'.encode()
 need(wire.startswith(prefix) and wire.count(b' HTTP/1.1\r\n')==1 and b'api_token=' not in wire and b'Authorization:' not in wire,'WIRE_SCOPE')
 return wire.replace(b' HTTP/1.1\r\n',b'&api_token='+bytes(secret._value)+b' HTTP/1.1\r\n',1)
class BoundTLS:
 def __init__(self,req,secret):
  self.handles=[];owner=self
  class Wire:
   def __init__(self,s):self.s=s
   def __getattr__(self,n):return getattr(self.s,n)
   def sendall(self,b):self.s.sendall(inject(b,secret,req))
  class Context:
   def __init__(self):self.ctx=ssl.create_default_context()
   def __getattr__(self,n):return getattr(self.ctx,n)
   def wrap_socket(self,*a,**kw):
    s=self.ctx.wrap_socket(*a,**kw);owner.handles.append(s);return Wire(s)
  def tracked_socket(*a,**kw):
   s=socket.socket(*a,**kw);owner.handles.append(s);return s
  def tracked_response(*a,**kw):
   r=http.client.HTTPResponse(*a,**kw);owner.handles.append(r);return r
  self.inner=DocumentTLS([req],context=Context(),make_socket=tracked_socket,response_factory=tracked_response);self.audit=self.inner.audit
 def __call__(self,req):return self.inner(req)
 def close(self):close_handles(*self.handles);self.handles=[]
def run(l,req,mode):
 scope(req);need(req['slots']==1 and req['maxBytes']<=1048576,'BOUND')
 if mode=='live':
  need(l['eodFixturePassed'] and l['reservation']=={'id':req['id'],'jobId':os.environ['FAMS_QQQ_PUBLIC_JOB']},'RESERVATION')
  need(sum(a['id']==req['id'] for a in l['attempts'])==1 and sum(a['id'].startswith('EOD_') for a in l['attempts'])<=2,'DUPLICATE')
  need(l['totals']['http']+1<=20 and l['totals']['bytes']+req['maxBytes']<=16777216 and l['totals']['seconds']<900,'GLOBAL_BUDGET')
 (ROOT/'consumed.json').open('x').write(json.dumps({'id':req['id'],'request':req,'mode':mode}))
 result={'id':req['id'],'state':'FAILED','httpRequests':0,'bytes':0,'httpStatus':None,'halted429':False,'credentialsUsed':mode=='live','proxyUsed':False,'events':[],'rawSHA256':None,'bodyPersisted':False};start=time.monotonic();secret=None;transport=None;raw=bytearray();chunks=None;received_bytes=0
 try:
  if mode=='fixture':
   need(not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE_FIXTURE')
   class Synthetic:
    _value=bytearray(b'synthetic.fixture_only_1234')
   dummy=Synthetic();u=urlsplit(req['url']);wire=f'GET {u.path}?{u.query} HTTP/1.1\r\nHost: eodhd.com\r\nConnection: close\r\n\r\n'.encode();v=inject(wire,dummy,req);need(v.count(b'api_token=')==1 and bytes(dummy._value) in v,'WIRE_POSITIVE')
   rejected=0
   for bad in [dict(req,url='https://eodhd.com/api/eod/AAPL.US?fmt=json'),dict(req,begin='2016-01-01')]:
    try:scope(bad)
    except ValueError:rejected+=1
   need(rejected==2,'NEGATIVE_SCOPE');result.update(state='FIXTURE_PASSED',fixtureChecks=['exact tail wire','wrong symbol rejected','old history rejected','no network']);return result
  secret=EodSecretFD(0);binding=json.loads(Path('/repo/docs/audits/qqq-research/EODHD_FREE_CREDENTIAL_BINDING.json').read_text());need(sha(secret._value)==binding['fingerprint'] and binding['credentialRef']=='qqq-eodhd-owner-20261115a','OWNER_BINDING')
  transport=BoundTLS(req,secret);result['httpRequests']=1;status,headers,chunks=transport(req);result['httpStatus']=status;result['halted429']=status==429
  need(headers.get('content-encoding','identity').lower() in ('','identity'),'ENCODING')
  for b in chunks:
   received_bytes+=len(b)
   need(received_bytes<=req['maxBytes'],'BODY_LIMIT');raw.extend(b)
  need(not secret.reflected(raw),'SECRET_REFLECTION')
  (ROOT/'response.raw').write_bytes(raw);result.update(bodyPersisted=True,rawSHA256=sha(raw),state='RAW_CAPTURED_UNQUALIFIED' if status==200 else 'PROVIDER_NON200')
 except Exception:result['errorCode']='TAIL_CAPTURE_REJECTED'
 finally:
  if chunks is not None and hasattr(chunks,'close'):chunks.close()
  if transport:transport.close();result['events']=transport.audit
  if secret:secret.close()
  # Consumed bytes belong to the budget even if the body is unsafe to retain.
  result['bytes']=received_bytes
  if result['halted429']:result['state']='HALTED429_WAITING_HUMAN'
  result['elapsedSeconds']=round(time.monotonic()-start,4);line=json.dumps(result,indent=2);(ROOT/'result.json').write_text(line+'\n');(ROOT/'stdout.log').write_text(line+'\n');(ROOT/'stderr.log').write_text('');print(line)
 return result
