"""Offline full transport failure controls; no credentials or network access."""
import sys,json,io,socket,ssl,http.client
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from transport import BoundTLS,receive
checks=[]
class Secret:
 _value=bytearray(b'synthetic_boundary_secret')
 def reflected(self,b):return bytes(self._value) in b
class Socket:
 def __init__(self,*a):pass
 def settimeout(self,n):pass
 def connect(self,a):assert a==('8.8.8.8',443)
 def sendall(self,b):assert b.count(b'api_token=')==1
 def version(self):return 'SYNTHETIC_TLS'
 def close(self):pass
class Context:
 check_hostname=True;verify_mode=ssl.CERT_REQUIRED
 def wrap_socket(self,s,server_hostname):assert server_hostname=='eodhd.com';return s
def case(name,body,cap,status=200,partial=False,headers_error=False,length=True):
 req={'id':name,'method':'GET','symbol':'SPY','kind':'price','begin':'2026-11-20','end':'2026-11-20','maxBytes':cap,'url':'https://eodhd.com/api/eod/SPY.US?from=2026-11-20&to=2026-11-20&period=d&fmt=json'}
 reads=[]
 class Response:
  def __init__(self,s):self.status=status;self.b=io.BytesIO(body)
  def begin(self):
   if headers_error:raise ValueError('synthetic header failure')
  def getheaders(self):return [('Content-Length',str(len(body)))] if length else []
  def read(self,n):
   reads.append(n)
   if partial:raise http.client.IncompleteRead(self.b.read(min(3,n)),len(body))
   return self.b.read(n)
  def close(self):pass
 t=BoundTLS(req,Secret(),resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],socket_factory=Socket,context=Context(),response_factory=Response)
 dest=Path('/work')/(name+'.raw');r=receive(req,t,Secret(),dest)
 assert not t.handles and all(n<=cap for n in reads)
 return r,dest
r,p=case('positive',b'[]',2);assert r['bodyPersisted'] and r['receivedBytes']==2;checks.append('exact_cap_positive')
r,p=case('oversize',b'12345',4);assert not p.exists() and r['receivedBytes']==4 and r['rawSHA256'] is None;checks.append('oversize_not_retained_or_hashed')
r,p=case('no_eof',b'1234',4,length=False);assert not p.exists() and r['receivedBytes']==4;checks.append('cap_requires_eof_proof')
r,p=case('partial',b'123456',10,partial=True);assert not p.exists() and r['receivedBytes']==3;checks.append('partial_failure_bytes_counted')
r,p=case('reflected',bytes(Secret._value),100);assert not p.exists() and r['rawSHA256'] is None and r['receivedBytes']==len(Secret._value);checks.append('reflected_secret_not_retained_or_hashed')
r,p=case('rate_limit',b'busy',20,status=429);assert r['halted429'] and r['state']=='HALTED429_WAITING_HUMAN';checks.append('synthetic_429_halts')
r,p=case('rate_limit_headers',b'',20,status=429,headers_error=True);assert r['halted429'] and not p.exists();checks.append('synthetic_429_header_failure_halts')
out={'state':'PASSED_TRANSPORT_FAILURE_CONTROLS','checks':checks,'realNetworkCalls':0,'real429':False,'syntheticOnly':True}
Path('/work/verification.json').write_text(json.dumps(out,sort_keys=True)+'\n');print(json.dumps(out))
