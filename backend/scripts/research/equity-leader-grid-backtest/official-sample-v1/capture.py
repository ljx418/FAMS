"""One exact public document request. Root controls admission; no financial parsing."""
from pathlib import Path
import hashlib, http.client, importlib.util, json, os, re, socket, ssl, time
from urllib.parse import urlsplit
SCOPE='LEADER_POLICY_BASELINE_20261116'
WIRE='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/capture.py'
WIRE_SHA='c8eef1115fcab83e797b34065c159dcf143a20e3d21dc49d5289d39e0c0844f0'
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,s):
 if not v:raise ValueError(s)
def read(p):
 def pairs(xs):
  d={}
  for k,v in xs:need(k not in d,'duplicate_json_key');d[k]=v
  return d
 return json.loads(Path(p).read_bytes(),object_pairs_hook=pairs)
def once(p,v):
 with Path(p).open('xb') as f:f.write((json.dumps(v,ensure_ascii=False,sort_keys=True)+'\n').encode());f.flush();os.fsync(f.fileno())
def wire_module():
 p=Path('/repo')/WIRE;need(sha(p.read_bytes())==WIRE_SHA,'accepted_wire_drift');s=importlib.util.spec_from_file_location('accepted_sample_wire',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
wire=wire_module()
def validate(s,plan):
 need(isinstance(s,dict),'request_object')
 if s.get('method')=='POST':need(s==plan['request'],'exact_post_specification')
 else:
  need(set(s)=={'id','symbol','exDate','method','url','bodyHex','bodySha256','headers','maxBodyBytes','timeoutSeconds'},'pdf_spec_keys')
  need(s['method']=='GET' and s['id'] in ('SAMPLE_PDF_1','SAMPLE_PDF_2') and s['symbol']=='600482' and s['exDate']=='2024-11-22','pdf_identity')
  u=urlsplit(s['url']);need(u.scheme=='https' and u.netloc=='static.cninfo.com.cn' and re.fullmatch(plan['pdfSelection']['pathRegex'],u.path) and not u.query and not u.fragment,'exact_pdf_uri')
  need(s['bodyHex']=='' and s['maxBodyBytes']==2097152,'pdf_body_limit')
  need(s['headers']=={'User-Agent':'fams-leader-evidence-sample/1','Accept':'application/pdf','Accept-Encoding':'identity','Connection':'close'},'pdf_headers')
 u=urlsplit(s['url']);need(u.scheme=='https' and u.port in (None,443) and u.username is None and u.password is None and not u.query and not u.fragment and '%' not in u.path and '..' not in u.path,'uri_shape')
 body=bytes.fromhex(s['bodyHex']);need(sha(body)==s['bodySha256'] and s['timeoutSeconds']==30,'body_digest_deadline')
 need(all(k.isascii() and v.isascii() and not any(c in k+v for c in '\r\n') for k,v in s['headers'].items()),'header_injection')
 return u,body
def serialize(s,plan):
 u,body=validate(s,plan)
 return (s['method']+' '+u.path+' HTTP/1.1\r\nHost: '+u.hostname+'\r\n'+''.join(k+': '+v+'\r\n' for k,v in sorted(s['headers'].items()))+'\r\n').encode('ascii')+body
class Transport:
 def __init__(self,spec,plan,resolver=socket.getaddrinfo,make_socket=socket.socket,context=None):
  self.spec=spec;self.plan=plan;validate(spec,plan);self.resolver=resolver;self.make_socket=make_socket;self.context=context or ssl.create_default_context(cafile='/etc/ssl/certs/ca-certificates.crt');self.audit=[]
  need(self.context.check_hostname and self.context.verify_mode==ssl.CERT_REQUIRED,'tls_verification_required')
 def stream(self,request,provider):
  need(request==self.spec and provider=='official','transport_exact_request');u,_=validate(request,self.plan);handles=[];began=time.monotonic();log={'dns':0,'tcp':0,'httpRequests':0,'startedAtEpoch':time.time()};self.audit.append(log)
  try:
   with wire.deadline(30):
    log['dns']=1;addresses=self.resolver(u.hostname,443,type=socket.SOCK_STREAM);need(bool(addresses),'empty_dns')
    for family,kind,proto,_,addr in addresses:
     need(family in (socket.AF_INET,socket.AF_INET6) and kind==socket.SOCK_STREAM and addr[1]==443,'dns_shape');wire.public_address(addr[0])
    family,kind,proto,_,addr=addresses[0];log.update(tcp=1,address=addr[0]);raw=self.make_socket(family,kind,proto);handles.append(raw);raw.settimeout(30);raw.connect(addr)
    secure=self.context.wrap_socket(raw,server_hostname=u.hostname);handles.append(secure);log.update(tls=secure.version(),sni=u.hostname)
    message=serialize(request,self.plan);secure.sendall(message);log.update(httpRequests=1,serializedRequestSha256=sha(message),serializedRequestBytes=len(message))
    response=http.client.HTTPResponse(secure);handles.append(response);response.begin();headers={}
    for k,v in response.getheaders():
     k=k.lower();need(k not in headers or k not in ('content-length','transfer-encoding','content-encoding'),'ambiguous_headers')
     if k!='set-cookie':headers[k]=v
    need(not ('content-length' in headers and 'transfer-encoding' in headers),'ambiguous_framing')
    need(headers.get('transfer-encoding','').lower() in ('','chunked'),'unsupported_transfer_encoding')
    log['httpStatus']=response.status
   def chunks():
    try:
     left=30-(time.monotonic()-began);need(left>0,'attempt_deadline')
     with wire.deadline(left):
      while True:
       b=response.read(65536)
       if not b:break
       yield b
    finally:
     for h in reversed(handles):h.close()
   return response.status,headers,chunks()
  except BaseException as e:
   log['error']=type(e).__name__+':'+str(e)
   for h in reversed(handles):h.close()
   raise

def validate_gate(g,r,cb,now):
 need(g['authorized'] is True and g['request']==r['request'] and g['sourceHashes']==r['sourceHashes'] and g['planSha256']==r['planSha256'] and g['nativeIdentity']==r['nativeIdentity'] and g['jobId']==r['jobId'] and now<=g['expiresAtEpoch'],'live_gate')
 c=json.loads(cb);need(sha(cb)==r['consumptionSha256'] and c['request']==r['request'] and c['nativeIdentity']==r['nativeIdentity'],'pre_dns_consumption')
 return True

def check(work=Path('/work')):
 r=read(work/'receipt.json');need(r['scopeId']==SCOPE and r['mode'] in ('fixture','live'),'scope_mode');need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='leader-official-sample-'+r['mode']+'-v1','isolated_entry')
 st=work.stat();need(r['nativeIdentity']=={'device':str(st.st_dev),'inode':str(st.st_ino)},'native_identity')
 for rel,pin in r['sourceHashes'].items():need(sha((Path('/repo')/rel).read_bytes())==pin,'source_drift')
 pb=Path('/repo/plan.json').read_bytes();need(sha(pb)==r['planSha256'],'plan_drift');plan=json.loads(pb);validate(r['request'],plan)
 if r['mode']=='live':
  gb=Path('/repo/gate.json').read_bytes();need(sha(gb)==r['gateSha256'],'gate_file_drift');validate_gate(json.loads(gb),r,(work/'consumed.json').read_bytes(),time.time())
 return r,plan

def main():
 r,p=check()
 if r['mode']=='fixture':
  import importlib.util
  s=importlib.util.spec_from_file_location('sample_tests',Path(__file__).with_name('tests.py'));t=importlib.util.module_from_spec(s);s.loader.exec_module(t);return t.run(r,p)
 t=Transport(r['request'],p)
 try:
  result=wire.capture_one({'scopeId':SCOPE,'batchId':r['request']['id'],'provider':'official','mode':'live','request':r['request'],'maxBodyBytes':r['request']['maxBodyBytes']},Path('/work'),t.stream)
 finally:once('/work/transport-audit.json',t.audit)
 once('/work/sample-envelope.json',{'scopeId':SCOPE,'request':r['request'],'receiptSha256':sha(Path('/work/receipt.json').read_bytes()),'captureSha256':sha(Path('/work/capture.json').read_bytes()),'rawSha256':result['sha256'],'rawBytes':result['bytes'],'sourceHashes':r['sourceHashes'],'state':result['state'],'remoteBodyParsed':False,'economicReady':False})
 print(json.dumps({'state':result['state'],'bytes':result['bytes'],'httpStatus':result.get('httpStatus'),'error':result.get('error')}),flush=True);return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1
if __name__=='__main__':raise SystemExit(main())
