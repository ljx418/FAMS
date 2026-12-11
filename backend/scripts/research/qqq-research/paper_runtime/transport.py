"""720 exact EOD GET wire and owned TLS handles; no authority bypass or broker."""
import sys,ssl,socket,http.client,hashlib
from urllib.parse import urlsplit,parse_qs
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from supplement_doc_capture import DocumentTLS
from tiingo_credential_boundary import close_handles
def scope(req):
 u=urlsplit(req['url']);parts=parse_qs(u.query);sym=req['symbol'];kind=req['kind']
 assert sym in ('QQQ','SPY') and kind in ('price','split') and req['method']=='GET'
 assert isinstance(req.get('id'),str) and bool(req['id'])
 assert u.scheme=='https' and u.hostname=='eodhd.com' and u.port is None and u.username is None and u.password is None and not u.fragment
 assert u.path==f"/api/{'eod' if kind=='price' else 'splits'}/{sym}.US"
 expected={'from':[req['begin']],'to':[req['end']],'fmt':['json']}
 if kind=='price':expected['period']=['d']
 assert parts==expected and req['begin']<=req['end'] and 0<req['maxBytes']<=2097152
def wire(data,secret,req):
 scope(req);u=urlsplit(req['url']);prefix=f'GET {u.path}?{u.query} HTTP/1.1\r\nHost: eodhd.com\r\n'.encode()
 assert data.startswith(prefix) and data.count(b' HTTP/1.1\r\n')==1 and b'api_token=' not in data and b'Authorization:' not in data and secret._value
 return data.replace(b' HTTP/1.1\r\n',b'&api_token='+bytes(secret._value)+b' HTTP/1.1\r\n',1)
class BoundTLS:
 def __init__(self,req,secret,*,resolver=None,socket_factory=None,context=None,response_factory=None):
  scope(req);self.handles=[];self.receivedBytes=0;self.lastStatus=None;owner=self
  class Wire:
   def __init__(self,s):self.s=s
   def __getattr__(self,n):return getattr(self.s,n)
   def sendall(self,b):self.s.sendall(wire(b,secret,req))
  class Context:
   def __init__(self):self.ctx=context or ssl.create_default_context()
   def __getattr__(self,n):return getattr(self.ctx,n)
   def wrap_socket(self,*a,**kw):
    h=self.ctx.wrap_socket(*a,**kw);owner.handles.append(h);return Wire(h)
  def sock(*a,**kw):
   h=(socket_factory or socket.socket)(*a,**kw);owner.handles.append(h);return h
  def response(*a,**kw):
   h=(response_factory or http.client.HTTPResponse)(*a,**kw);owner.handles.append(h)
   class BudgetResponse:
    def __getattr__(self,n):return getattr(h,n)
    def begin(self):
     try:return h.begin()
     finally:owner.lastStatus=getattr(h,'status',None)
    def read(self,n):
     left=req['maxBytes']-owner.receivedBytes
     if left<=0:
      headers={k.lower():v for k,v in h.getheaders()};assert headers.get('content-length') is not None and int(headers['content-length'])==owner.receivedBytes,'BODY_CAP_WITHOUT_EOF_PROOF';return b''
     try:b=h.read(min(n,left))
     except http.client.IncompleteRead as e:owner.receivedBytes+=len(e.partial);raise
     owner.receivedBytes+=len(b);return b
   return BudgetResponse()
  self.inner=DocumentTLS([req],context=Context(),resolver=resolver or socket.getaddrinfo,make_socket=sock,response_factory=response);self.audit=self.inner.audit
 def __call__(self,req):return self.inner(req)
 def close(self):close_handles(*self.handles);self.handles=[]
def receive(req,transport,secret,destination):
 """Every received byte counts even when refusing retention, including rate limits."""
 raw=bytearray();received=0;chunks=None;status=None;persisted=False;reason=None
 try:
  status,headers,chunks=transport(req);assert headers.get('content-encoding','identity').lower() in ('','identity')
  for b in chunks:
   received+=len(b);assert received<=req['maxBytes'];raw.extend(b)
  assert not secret.reflected(raw)
  with destination.open('xb') as f:f.write(raw)
  persisted=True
 except Exception:reason='BOUND_OR_STREAM_OR_SECRET_REFLECTION_REJECTED'
 finally:
  if chunks is not None and hasattr(chunks,'close'):chunks.close()
  received=max(received,getattr(transport,'receivedBytes',0));status=status if status is not None else getattr(transport,'lastStatus',None);transport.close()
 return {'httpStatus':status,'halted429':status==429,'receivedBytes':received,'bodyPersisted':persisted,'rawSHA256':hashlib.sha256(raw).hexdigest() if persisted else None,'errorCode':reason,'state':'HALTED429_WAITING_HUMAN' if status==429 else 'RAW_CAPTURED_UNQUALIFIED' if status==200 and persisted else 'FAILED_OR_PROVIDER_REJECTED'}
def fixture_boundary(req,secret,destination):
 import io
 sent=[];dns=[]
 class Socket:
  def __init__(self,*a):pass
  def settimeout(self,n):assert 0<n<=30
  def connect(self,a):assert a==('8.8.8.8',443)
  def sendall(self,b):sent.append(b)
  def version(self):return 'SYNTHETIC_TLS_NO_NETWORK'
  def close(self):pass
 class Context:
  check_hostname=True;verify_mode=ssl.CERT_REQUIRED
  def wrap_socket(self,s,server_hostname):assert server_hostname=='eodhd.com';return s
 class Response:
  status=200
  def __init__(self,s):self.body=io.BytesIO(b'[]')
  def begin(self):pass
  def getheaders(self):return [('Content-Type','application/json'),('Content-Length','2')]
  def read(self,n):return self.body.read(n)
  def close(self):pass
 def resolver(*a,**kw):dns.append(a);return [(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))]
 t=BoundTLS(req,secret,resolver=resolver,socket_factory=Socket,context=Context(),response_factory=Response);r=receive(req,t,secret,destination)
 assert r['state']=='RAW_CAPTURED_UNQUALIFIED' and r['receivedBytes']==2 and len(dns)==1 and len(sent)==1 and sent[0].count(b'api_token=')==1
 return {'fixedWireAndTLSBoundaryExercised':True,'syntheticBodyBytes':2,'realNetworkCalls':0}
