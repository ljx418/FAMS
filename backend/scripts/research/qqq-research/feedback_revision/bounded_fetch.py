"""One manifest-pinned public metadata request with accepted TLS transport; no credentials."""
import os,sys,json,hashlib,stat,io
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from closure_capture import PublicTransport
root=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest()
def need(x,m):
 if not x:raise ValueError(m)
def validate(req):
 from urllib.parse import urlsplit
 u=urlsplit(req['url']);need(u.scheme=='https' and u.hostname in ('huggingface.co','marilux.dev') and not u.username and u.port is None and not u.fragment,'PUBLIC_URL')
 need(0<req['maxBodyBytes']<=1048576,'REQUEST_SCOPE')
 if req['method']=='POST':need(req['url']=='https://marilux.dev/api/datasets/quote' and req.get('bodyJSON')=={'tickers':['QQQ'],'freq':'day','from':'1999-03-10','to':'2003-09-09','adj':'none','sess':'ext','tz':'et'},'EXACT_EARLY_QUOTE')
 else:need(req['method']=='GET' and u.hostname=='huggingface.co','REQUEST_SCOPE');need('authorization' not in req and 'cookie' not in req,'NO_CREDENTIAL')
def run():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-feedback-bounded-v1','SANDBOX');import ssl
 need(len(ssl.create_default_context().get_ca_certs())>0,'TRUST_STORE_REQUIRED')
 id,mode,expected=sys.argv[1:];need(mode in ('fixture','live'),'MODE');doc=Path('/repo/docs/audits/qqq-research/553_BOUNDED_PUBLIC_METADATA_MANIFEST.json');mb=doc.read_bytes();m=json.loads(mb);need(sha(mb)==expected,'MANIFEST_PIN')
 req=m['requests'][id];validate(req);need(m['owner']=='root' and not m['halted429'],'AUTHORITY')
 for rel,item in m['sourceIdentities'].items():need(sha(Path('/repo',rel).read_bytes())==item,'SOURCE_DRIFT')
 if mode=='live':need(m['reserved']=={'id':id,'jobId':root.name if root.name!='work' else os.environ.get('FAMS_QQQ_PUBLIC_JOB')},'LIVE_RESERVATION')
 result={'id':id,'request':req,'state':'FAILED','httpStatus':None,'bytes':0,'halted429':False,'credentialLoaded':False,'logicalAttemptConsumed':0 if mode=='fixture' else 1,'networkDispatchAttempted':False};out=root/'response.raw';transport=None;raw=bytearray()
 try:
  (root/'attempt.json').write_text(json.dumps({'id':id,'mode':mode,'manifestSHA256':sha(mb),'url':req['url']})+'\n')
  if mode=='fixture':
   need(not Path('/proc/net/route').read_text().splitlines()[1:],'FIXTURE_NETWORK');status,headers,chunks=200,{'content-type':'application/json','content-length':'2'},[b'{}']
   if req['method']=='POST':
    import closure_capture
    sys.modules['public_capture_accepted']=closure_capture
    import marilux_quote_capture as accepted_quote
    accepted_quote.fixed=lambda batch:req if batch==req['id'] else None
    probe=accepted_quote.QuoteTransport(req)
    wire=b'GET /api/datasets/quote HTTP/1.1\r\nHost: marilux.dev\r\nAccept: text/html,application/pdf,application/json,*/*\r\nAccept-Encoding: identity\r\nUser-Agent: fams-qqq-supplement-documents/1\r\nConnection: close\r\n\r\n'
    transformed=accepted_quote.post_wire(req,wire);need(transformed.startswith(b'POST ') and b'1999-03-10' in transformed and b'Cookie:' not in transformed,'POST_WIRE');probe.close()
   try:validate(dict(req,url='http://127.0.0.1/'))
   except ValueError:pass
   else:raise ValueError('NEGATIVE_INTERNAL_URL')
  else:
   if req['method']=='POST':
    import closure_capture
    sys.modules['public_capture_accepted']=closure_capture
    import marilux_quote_capture as accepted_quote
    accepted_quote.fixed=lambda batch:req if batch==req['id'] else None
    transport=accepted_quote.QuoteTransport(req)
   else:transport=PublicTransport(req)
   result['networkDispatchAttempted']=True
   status,headers,chunks=transport(req)
  result['httpStatus']=status;result['halted429']=status==429;need(headers.get('content-encoding','identity').lower() in ('identity',''),'CONTENT_ENCODING')
  # Persist all bounded response bytes, including refusal/error bodies. Never follow redirects.
  with out.open('xb') as f:
   for b in chunks:
    need(len(raw)+len(b)<=req['maxBodyBytes'],'BODY_LIMIT');raw.extend(b);f.write(b)
  result.update(bytes=len(raw),sha256=sha(raw),state='RAW_CAPTURED_UNQUALIFIED' if status==200 else 'PROVIDER_NON200',responseHeaders={k:v for k,v in headers.items() if k in ('content-type','content-length','location','etag')})
 except Exception as e:result['errorType']=type(e).__name__;result['error']=str(e)[:250];result.update(bytes=len(raw),sha256=sha(raw))
 finally:
  if transport:transport.close();result['transportAudit']=transport.audit
  (root/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result),flush=True)
 return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
if __name__=='__main__':raise SystemExit(run())
