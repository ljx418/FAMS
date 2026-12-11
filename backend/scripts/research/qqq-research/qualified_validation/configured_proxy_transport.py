"""Fixed unauthenticated environment proxy, inside research namespace only."""
import json,hashlib,ssl,time,os,re
from urllib.parse import urlsplit
from urllib.request import ProxyHandler,HTTPSHandler,HTTPRedirectHandler,Request,build_opener
from urllib.error import HTTPError
from tls_transport import deadline

def need(v,c):
 if not v:raise ValueError(c)
def origin_hash(u):return hashlib.sha256((u.scheme+'://'+(u.hostname or '')+':'+str(u.port or 80)).encode()).hexdigest()
class NoRedirect(HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):return None
class FixedProxy(ProxyHandler):
 def __init__(self,proxy,target):self.fixed_proxy=proxy;self.fixed_target=target;super().__init__({'https':proxy})
 def proxy_open(self,req,proxy,type):
  need(proxy==self.fixed_proxy and req.full_url==self.fixed_target and req.type=='https' and req.get_method()=='GET','FIXED_PROXY_TARGET')
  # Request.set_proxy preserves HTTPS and records original host as tunnel target.
  # Deliberately do not consult NO_PROXY or invoke ProxyHandler.proxy_open.
  req.set_proxy(urlsplit(proxy).netloc,'http');need(req._tunnel_host=='huggingface.co','TUNNEL_TARGET');return None
class ConfiguredProxyTransport:
 def __init__(self,request,config,expected_hash,*,context=None,opener_factory=None):
  need(isinstance(config,bytes) and len(config)<=4096,'PROXY_CONFIG_SIZE');proxy=config.decode('ascii').strip();u=urlsplit(proxy);v=urlsplit(request['url'])
  need(u.scheme=='http' and bool(u.hostname) and u.port==10808 and u.username is None and u.password is None and u.path in ('','/') and not u.query and not u.fragment,'PROXY_SCOPE')
  need(origin_hash(u)==expected_hash,'PROXY_ORIGIN_HASH');need(request['method']=='GET' and v.scheme=='https' and v.hostname=='huggingface.co' and v.port is None and not v.username and not v.fragment,'DESTINATION_SCOPE')
  self.context=context or ssl.create_default_context();need(self.context.check_hostname and self.context.verify_mode==ssl.CERT_REQUIRED,'TLS_REQUIRED');self.request=request;self.used=False;self.response=None
  self.audit=[{'route':'CONFIGURED_HTTPS_CONNECT_PROXY','proxyOriginSHA256':expected_hash,'tunnelTarget':'huggingface.co:443','authenticationUsed':False,'targetTLSVerificationEnabled':True,'stage':'configured'}]
  self.opener=(opener_factory or build_opener)(FixedProxy(proxy,request['url']),HTTPSHandler(context=self.context),NoRedirect())
 def __call__(self,request):
  need(not self.used and request==self.request,'PROXY_SINGLE_REQUEST');self.used=True;start=time.monotonic();entry=self.audit[0];entry['stage']='proxy_open'
  try:
   with deadline(30):
    try:self.response=self.opener.open(Request(request['url'],method='GET',headers={'Accept':'application/json,text/html,*/*','Accept-Encoding':'identity','User-Agent':'fams-qqq-supplement-documents/1'}),timeout=30)
    except HTTPError as exc:self.response=exc
   entry.update(stage='response_headers',httpStatus=self.response.status);status=self.response.status;headers={k.lower():v for k,v in self.response.headers.items()}
  except Exception as exc:
   reason=str(getattr(exc,'reason',exc));entry['stage']='proxy_or_tls_failed'
   if re.search(r'Tunnel connection failed:\s*429\b',reason):raise RuntimeError('PROXY_RATE_LIMIT_429') from None
   raise RuntimeError('CONFIGURED_PROXY_'+type(exc).__name__) from None
  def chunks():
   try:
    remaining=30-(time.monotonic()-start);need(remaining>0,'PROXY_BODY_TIMEOUT')
    with deadline(remaining):
     while True:
      b=self.response.read(65536)
      if not b:break
      yield b
    entry['stage']='body_complete'
   finally:self.close()
  return status,headers,chunks()
 def close(self):
  if self.response is not None:self.response.close();self.response=None
  self.opener=None

def fixture(request):
 proxy=b'http://127.0.0.1:10808';h=origin_hash(urlsplit(proxy.decode()));checks=[]
 class Response:
  status=200;headers={'Content-Length':'2'}
  def __init__(self):self.body=b'{}'
  def read(self,n):b=self.body;self.body=b'';return b
  def close(self):pass
 class Opener:
  def open(self,req,timeout):need(req.full_url==request['url'] and timeout==30,'FIXTURE_GET');return Response()
 factory=lambda *args:Opener()
 t=ConfiguredProxyTransport(request,proxy,h,opener_factory=factory);status,headers,chunks=t(request);need(status==200 and b''.join(chunks)==b'{}','PROXY_POSITIVE');checks.append('fixed proxy positive')
 try:t(request)
 except ValueError:checks.append('second request rejected')
 else:raise ValueError('REPLAY_ACCEPTED')
 for bad,pin in [(proxy,'0'*64),(b'http://u:p@127.0.0.1:10808',h),(b'http://127.0.0.1:10808/path',h),(b'http://127.0.0.1:10809',h)]:
  try:ConfiguredProxyTransport(request,bad,pin,opener_factory=factory)
  except ValueError:checks.append('invalid proxy scope rejected')
  else:raise ValueError('BAD_PROXY_ACCEPTED')
 old=os.environ.get('NO_PROXY');os.environ['NO_PROXY']='*'
 try:
  req=Request(request['url']);FixedProxy(proxy.decode(),request['url']).proxy_open(req,proxy.decode(),'https');need(req._tunnel_host=='huggingface.co' and req.host=='127.0.0.1:10808','NO_PROXY_BYPASS');checks.append('NO_PROXY cannot cause direct route')
 finally:
  if old is None:os.environ.pop('NO_PROXY',None)
  else:os.environ['NO_PROXY']=old
 for url in ('https://huggingface.co/not-the-fixed-path','https://127.0.0.1/'):
  try:FixedProxy(proxy.decode(),request['url']).proxy_open(Request(url),proxy.decode(),'https')
  except ValueError:checks.append('wrong target/path rejected')
  else:raise ValueError('WRONG_TARGET_ACCEPTED')
 need(NoRedirect().redirect_request(None,None,None,None,None,None) is None,'REDIRECT_FOLLOW');checks.append('no automatic redirect')
 class BadTLS:
  check_hostname=False;verify_mode=ssl.CERT_NONE
 try:ConfiguredProxyTransport(request,proxy,h,context=BadTLS(),opener_factory=factory)
 except ValueError:checks.append('unverified TLS rejected')
 else:raise ValueError('BAD_TLS_ACCEPTED')
 return checks
