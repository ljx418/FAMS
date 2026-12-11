"""One exact public primary document; accepted TLS/isolation, raw bytes only."""
import sys,os,json,hashlib,time,ssl
from pathlib import Path
from urllib.parse import urlsplit
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from closure_capture import PublicTransport
from source_capture import public_address
R=Path('/work');M=Path('/repo/docs/audits/qqq-research/578_QUALIFICATION_PRIMARY_DOCUMENT_REQUESTS.json')
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,s):
 if not v:raise ValueError(s)
def validate(req):
 u=urlsplit(req['url']);need(u.scheme=='https' and u.hostname in ('www.invesco.com','finance.sina.com.cn','home.sina.com.cn','www.sina.com.cn','corp.sina.com.cn','www.sec.gov','www.findx.com','huggingface.co') and u.port is None and not u.username and not u.fragment,'URL_SCOPE');need(req['method']=='GET' and req['maxBodyBytes']==4194304,'METHOD_LIMIT')
def consume(status,headers,chunks,limit,clock=time.monotonic,output=None):
 start=clock();raw=bytearray();result={'httpStatus':status,'halted429':status==429,'state':'FAILED'}
 try:
  need(headers.get('content-encoding','identity').lower() in ('','identity'),'ENCODING')
  for b in chunks:
   need(clock()-start<30,'BODY_TIMEOUT');need(isinstance(b,bytes) and len(raw)+len(b)<=limit,'BODY_LIMIT');raw.extend(b)
   if output is not None:output.write(b);output.flush()
  need(clock()-start<30,'BODY_TIMEOUT');result['state']='RAW_CAPTURED_UNQUALIFIED' if status==200 else 'PROVIDER_NON200'
 except Exception as e:
  result['error']=type(e).__name__+':'+str(e)
  if str(e)=='PROXY_RATE_LIMIT_429':result['halted429']=True
 finally:
  close=getattr(chunks,'close',None)
  if close:close()
 result.update(bytes=len(raw),sha256=sha(raw));return result

def main():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-feedback-bounded-v1','SANDBOX');id,mode,pin=sys.argv[1:];need(mode in ('fixture','live'),'MODE');doc=Path('/repo/docs/audits/qqq-research/588_SOURCE_RESEARCH_MINIMUM_CAPTURE_MANIFEST.json') if id.startswith('R') else M if id not in ('D005','D006','D007','D008') else Path('/repo/docs/audits/qqq-research/583_SINA_CANONICAL_COPYRIGHT_REQUEST.json');b=doc.read_bytes();need(sha(b)==pin,'MANIFEST_HASH');m=json.loads(b);need(m['owner']=='root' and not m['halted429'],'AUTHORITY');req=m['requests'][id];validate(req)
 for rel,h in m['sourceIdentities'].items():need(sha(Path('/repo',rel).read_bytes())==h,'SOURCE_HASH:'+rel)
 if mode=='live':need(m['state']=='ENGINEERING_ACCEPTED_RESERVED' and m['reserved']=={'id':id,'jobId':os.environ['FAMS_QQQ_PUBLIC_JOB']} and not any(a['id']==id for a in m['attempts']) and len(m['attempts'])<m['maxRawRequests'],'RESERVATION_OR_ALREADY_CONSUMED')
 (R/'attempt.json').write_text(json.dumps({'id':id,'mode':mode,'url':req['url'],'manifestSHA256':pin,'logicalAttemptConsumed':int(mode=='live')})+'\n');transport=None
 if mode=='fixture':
  need(not Path('/proc/net/route').read_text().splitlines()[1:],'FIXTURE_NETWORK');checks=[]
  for label,fn in [('wrong-url',lambda:validate(dict(req,url='https://127.0.0.1/'))),('private-ip',lambda:public_address('127.0.0.1')),('wrong-manifest',lambda:need(sha(b)=='0'*64,'MANIFEST_HASH'))]:
   try:fn()
   except ValueError:checks.append(label)
   else:raise ValueError('NEGATIVE_ACCEPTED:'+label)
  for status in (200,302,403,429):
   v=consume(status,{},iter([b'{}']),4194304);need(v['state']==('RAW_CAPTURED_UNQUALIFIED' if status==200 else 'PROVIDER_NON200') and v['halted429']==(status==429),'STATUS_GUARD');checks.append('http'+str(status))
  need(consume(200,{},iter([b'abc']),2)['state']=='FAILED','SIZE_GUARD');checks.append('size')
  ts=iter([0,31]);need(consume(200,{},iter([b'a']),4,clock=lambda:next(ts))['state']=='FAILED','TIME_GUARD');checks.append('timeout')
  
  if req.get('transport')=='CONFIGURED_HTTPS_CONNECT_PROXY':
   from qualified_validation.configured_proxy_transport import fixture
   checks+=fixture(req)
  (R/'fixture-receipt.json').write_text(json.dumps({'state':'PASSED','controls':checks,'liveDispatches':0})+'\n');print(json.dumps({'state':'PASSED','mode':mode,'controls':len(checks)}));return 0
 result={'state':'FAILED','httpStatus':None,'halted429':False,'bytes':0,'sha256':sha(b'')}
 try:
  need(len(ssl.create_default_context().get_ca_certs())>0,'CA_STORE');
  if req.get('transport')=='CONFIGURED_HTTPS_CONNECT_PROXY':
   from qualified_validation.configured_proxy_transport import ConfiguredProxyTransport
   config=os.read(0,4097);os.close(0);transport=ConfiguredProxyTransport(req,config,m['proxyScope']['originIdentitySHA256']);config=None
  else:transport=PublicTransport(req)
  status,headers,chunks=transport(req)
  with (R/'response.raw').open('xb') as f:result=consume(status,headers,chunks,req['maxBodyBytes'],output=f)
  result['responseHeaders']={k:v for k,v in headers.items() if k in ('content-type','content-length','location','etag')}
 except Exception as e:
  result['error']=type(e).__name__+':'+str(e)
  if str(e)=='PROXY_RATE_LIMIT_429':result['halted429']=True
 finally:
  if transport:transport.close();result['transportAudit']=transport.audit
  result.update(id=id,manifestSHA256=pin,url=req['url'],credentialLoaded=False,remoteBodyParsed=False,logicalAttemptConsumed=1);(R/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result),flush=True)
 return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
if __name__=='__main__':raise SystemExit(main())
