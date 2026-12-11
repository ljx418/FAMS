"""Exact 1321 final-round document adapter; 1316 snapshots remain immutable.
No SDK, application, database, finance parser, or strategy import.
"""
import fcntl, hashlib, http.client, importlib.util, json, os, re, signal, socket, ssl, sys, time
from pathlib import Path
from urllib.parse import urlsplit
STAGE='POLICY_INPUT_ADMISSION_20261120'
PREFIX='policy-input-admission-20261120-'
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
SELF='backend/scripts/research/policy-cycle-leader/admission/document_capture.py'
WRAPPER='scripts/research-policy-input-documents-sandbox.sh'
ENGINE='backend/scripts/research/policy-cycle-leader/feasibility/capture.py'
SOURCES=[SELF,WRAPPER,ENGINE]
CONTRACT=DOC+'1310_RESEARCH_INPUT_ADMISSION_CONTRACT.md'
PLAN=DOC+'1321_FINAL_KNOWN_GAP_ORIGINAL_REQUEST_PLAN.json'
STAGE_ROOT=Path.home()/'.local/share/fams-research/documents/policy-input-admission-20261120'

def need(ok,reason):
 if not ok:raise ValueError(reason)
def sha(b):return hashlib.sha256(b).hexdigest()
def pairs(items):
 d={}
 for k,v in items:need(k not in d,'duplicate_json_key');d[k]=v
 return d
def read(p):return json.loads(raw(p),object_pairs_hook=pairs)
def raw(p):
 p=Path(p);need(p.is_file() and not any(x.is_symlink() for x in (p,*p.parents)),'plain_file:'+p.name);return p.read_bytes()
def once(p,value,binary=False):
 b=value if binary else (json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
 with Path(p).open('xb') as f:f.write(b);f.flush();os.fsync(f.fileno())
 return sha(b)
def identity(p):
 s=Path(p).stat();return {'device':str(s.st_dev),'inode':str(s.st_ino)}
def size(p):return sum(f.stat().st_size for f in p.rglob('*') if f.is_file() and not f.is_symlink()) if p.exists() else 0

def validate_request(r,plan):
 need(r in plan['requests'] and len([x for x in plan['requests'] if x['id']==r['id']])==1,'exact_request')
 need(r['method']=='GET' and r['attempt']==1 and r['round']==2,'method_round_attempt')
 u=r['url'];need(u.isascii() and len(u)<2048 and not any(ord(x)<33 for x in u) and '\\' not in u,'url_text')
 p=urlsplit(u);need(p.scheme=='https' and p.port in (443,None) and p.username is None and p.password is None and not p.query and not p.fragment and '%' not in p.path and '..' not in p.path,'url_form')
 need(p.hostname in {'static.cninfo.com.cn','www.csrc.gov.cn','oss-ch.csindex.com.cn','www.sge.com.cn'},'exact_hosts')
 need(r['maxBodyBytes']==8388608 and r['timeoutSeconds']==30 and r['domain'] in ('annual','benchmark','taxonomy'),'request_limits')
 need(r.get('budgetBucket')==r['domain'] or (r.get('budgetBucket')=='known_gap_reserve' and r['domain']=='taxonomy'),'budget_bucket')
 return p

def request_budget(entries,r):
 need(len(entries)<24,'request_cap')
 need(sum(e['request']['round']==2 for e in entries)<10,'round2_cap')
 caps={'annual':4,'benchmark':2,'taxonomy':2,'known_gap_reserve':2}
 bucket=r['budgetBucket']
 need(sum(e['request'].get('budgetBucket',e['request']['domain'])==bucket and e['request']['round']==2 for e in entries)<caps[bucket],'round2_bucket_cap')
 need(not any(e['request']['url']==r['url'] or e['request']['id']==r['id'] for e in entries),'duplicate_original')

def headers_checked(items):
 d={}
 for k,v in items:
  k=k.lower();need(k not in d or k not in ('content-length','transfer-encoding','content-encoding'),'ambiguous_headers');d[k]=v
 need(not ('content-length' in d and 'transfer-encoding' in d),'ambiguous_framing')
 need(d.get('transfer-encoding','').lower() in ('','chunked'),'transfer_encoding')
 return d

def engine_module(root):
 spec=importlib.util.spec_from_file_location('accepted_policy_opaque',Path(root)/ENGINE)
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

class DocumentTLS:
 def __init__(self,engine,request,plan):
  self.engine=engine;self.request=request;self.plan=plan;self.audit=[]
  self.context=ssl.create_default_context(cafile='/etc/ssl/certs/ca-certificates.crt')
  need(self.context.check_hostname and self.context.verify_mode==ssl.CERT_REQUIRED,'tls_verification')
 def stream(self,request):
  need(request==self.request,'transport_request_changed');p=validate_request(request,self.plan)
  handles=[];began=time.monotonic();log={'host':p.hostname,'dns':0,'tcp':0,'httpRequests':0,'redirectFollowed':False};self.audit.append(log)
  try:
   with self.engine.deadline(30):
    log['dns']=1;addresses=socket.getaddrinfo(p.hostname,443,type=socket.SOCK_STREAM);need(addresses,'dns_empty')
    for af,kind,proto,_,addr in addresses:
     need(af in (socket.AF_INET,socket.AF_INET6) and kind==socket.SOCK_STREAM and addr[1]==443,'dns_shape');self.engine.public_address(addr[0])
    af,kind,proto,_,addr=addresses[0];log.update(tcp=1,address=addr[0]);s=socket.socket(af,kind,proto);handles.append(s);s.settimeout(30);s.connect(addr)
    tls=self.context.wrap_socket(s,server_hostname=p.hostname);handles.append(tls);log['tls']=tls.version()
    message=('GET '+p.path+' HTTP/1.1\r\nHost: '+p.hostname+'\r\nAccept: application/pdf,text/html\r\nAccept-Encoding: identity\r\nUser-Agent: fams-policy-input-docs/1\r\nConnection: close\r\n\r\n').encode('ascii')
    tls.sendall(message);log['httpRequests']=1;log['requestSha256']=sha(message)
    response=http.client.HTTPResponse(tls);handles.append(response);response.begin();headers=headers_checked(response.getheaders());log['httpStatus']=response.status
   def chunks():
    try:
     left=30-(time.monotonic()-began);need(left>0,'request_deadline')
     with self.engine.deadline(left):
      while True:
       b=response.read(65536)
       if not b:break
       yield b
    finally:
     for h in reversed(handles):h.close()
   return response.status,headers,chunks(),self.audit
  except BaseException as e:
   log['error']=type(e).__name__+':'+str(e)
   for h in reversed(handles):h.close()
   raise

def gate_check(g,receipt,request,plan_hash,hashes,job,now):
 need(g.get('authorized') is True and g.get('stageId')==STAGE,'gate_unauthorized')
 need(g.get('sourceHashes')==hashes and g.get('contractSha256')==receipt['contractSha256'] and g.get('planSha256')==plan_hash,'gate_hashes')
 need(g.get('request')==request and g.get('jobId')==receipt.get('jobId',job.name) and g.get('nativeIdentity')==identity(job),'gate_request_identity')
 need(type(g.get('expiresAtEpoch')) in (int,float) and now<g['expiresAtEpoch']<=now+900,'gate_expiry')

def prepare(repo,job,snap,mode,rid):
 need(job.parent==STAGE_ROOT.parent.parent/'jobs' and job.name.startswith(PREFIX) and not any(x.is_symlink() for x in (job,*job.parents)),'native_job')
 need(mode in ('fixture','live') and not (job/'.launch-consumed').exists(),'mode_reuse')
 planraw=raw(repo/PLAN);plan=json.loads(planraw,object_pairs_hook=pairs);ledger=read(repo/(DOC+'1311_RESEARCH_INPUT_ADMISSION_LEDGER.json'))
 need(sha(planraw)==ledger['documentPlan']['sha256'] and plan['stageId']==STAGE,'plan_binding')
 r=next(x for x in plan['requests'] if x['id']==rid);validate_request(r,plan)
 cb=raw(repo/CONTRACT);need(sha(cb)==plan['contractSha256']==ledger['contract']['sha256'],'contract_binding')
 blobs={p:raw(repo/p) for p in SOURCES};hashes={p:sha(b) for p,b in blobs.items()}
 pinned=read(repo/(DOC+'1309_RESEARCH_INPUT_ADMISSION_INPUTS.json'))['reuseSourcePins'];need(hashes[ENGINE]==next(x['sha256'] for x in pinned if x['path']==ENGINE),'accepted_engine_pin')
 receipt={'stageId':STAGE,'mode':mode,'request':r,'jobId':job.name,'nativeIdentity':identity(job),'sourceHashes':hashes,'planSha256':sha(planraw),'contractSha256':sha(cb),'consumption':None}
 controls={CONTRACT:cb,PLAN:planraw}
 jobs=[p for p in job.parent.glob(PREFIX+'*') if p.is_dir() and not p.is_symlink()];snapshots=[p for p in (job.parent/'.admission-snapshots').glob(PREFIX+'*') if p.is_dir() and not p.is_symlink()]
 total=size(STAGE_ROOT)+sum(size(p) for p in jobs+snapshots)+sum(map(len,blobs.values()))
 need(total+12582912<=100663296,'stage_byte_reservation')
 engineering=0
 for p in jobs+snapshots:
  mr=p/'receipt.json' if p in snapshots else p/'.launch-consumed'
  if not mr.exists() or read(mr).get('mode')!='live':engineering+=size(p)
 need(engineering+(2621440 if mode=='fixture' else 0)<=12582912,'engineering_budget')
 if mode=='live':
  gate_raw=raw(STAGE_ROOT/'document-gates'/(rid+'.json'));g=json.loads(gate_raw,object_pairs_hook=pairs)
  ar=raw(STAGE_ROOT/'document-engineering-acceptance.json');a=json.loads(ar,object_pairs_hook=pairs)
  need(g.get('engineeringAcceptanceSha256')==sha(ar) and a.get('deterministicAccepted') is True and a.get('sourceHashes')==hashes and a.get('planSha256')==sha(planraw),'engineering_acceptance')
  gate_check(g,receipt,r,sha(planraw),hashes,job,time.time());controls['gate.json']=gate_raw;controls['engineering-acceptance.json']=ar
  directory=STAGE_ROOT/'document-consumed';directory.mkdir(exist_ok=True);entries=[]
  for p in sorted(directory.glob('*.json')):
   e=read(p);s=read(STAGE_ROOT/'document-settled'/p.name);need(s['consumptionSha256']==sha(raw(p)) and s['state'] in ('FAILED','RAW_CAPTURED_UNQUALIFIED'),'unsettled_document');entries.append(e)
  request_budget(entries,r)
  raw_used=sum(read(STAGE_ROOT/'document-settled'/p.name).get('bytes',0) for p in directory.glob('*.json'));need(raw_used+r['maxBodyBytes']<=67108864,'raw_budget')
  name='%04d.json'%(len(entries)+1);receipt['consumption']=name
  once(directory/name,{'request':r,'jobId':job.name,'nativeIdentity':identity(job),'atEpoch':time.time(),'mode':'live','preDns':True,'refundable':False})
 snap.mkdir(parents=True,exist_ok=False)
 for p,b in {**blobs,**controls}.items():
  target=snap/p;target.parent.mkdir(parents=True,exist_ok=True);once(target,b,True)
 once(snap/'receipt.json',receipt);once(job/'.launch-consumed',{'mode':mode,'stageId':STAGE})
 print(json.dumps({'prepared':True,'mode':mode,'requestId':rid,'consumption':receipt['consumption']}))

def fixture(engine,r,plan,work):
 checks=[]
 def yes(v,n):need(v,n);checks.append(n)
 def no(fn,n):
  try:fn()
  except (ValueError,KeyError):checks.append(n);return
  raise ValueError('negative_failed:'+n)
 yes(not Path('/mnt').exists() and not Path('/repo/backend/prisma').exists(),'business_absent')
 try:socket.create_connection(('1.1.1.1',443),.2)
 except OSError:checks.append('offline_network_denied')
 else:raise ValueError('fixture_has_network')
 def attempt(name,status=200,headers=None,body=b'%PDF-1.4 opaque synthetic fixture',raises=False):
  target=work/name;target.mkdir()
  def tr(req):
   def chunks():
    yield body
    if raises:raise OSError('known_prefix_failure')
   return status,headers if headers is not None else {'content-length':str(len(body))},chunks(),[]
  return engine.capture_one({'request':r,'mode':'fixture','jobId':work.name},target,tr)
 good=attempt('ok');yes(good['state']=='RAW_CAPTURED_UNQUALIFIED' and raw(work/'ok/response.raw').startswith(b'%PDF'),'opaque_positive')
 for name,status,headers in [('redirect',302,{'location':'https://evil.example/'}),('compressed',200,{'content-encoding':'gzip'}),('bad_length',200,{'content-length':'999'})]:yes(attempt(name,status,headers)['state']=='FAILED',name)
 yes(attempt('prefix',raises=True)['state']=='FAILED' and raw(work/'prefix/response.raw').startswith(b'%PDF'),'failure_prefix_retained')
 no(lambda:headers_checked([('Content-Length','1'),('Transfer-Encoding','chunked')]),'ambiguous_framing')
 no(lambda:headers_checked([('Transfer-Encoding','chunked'),('Transfer-Encoding','chunked')]),'duplicate_te')
 yes(headers_checked([('Transfer-Encoding','chunked')])['transfer-encoding']=='chunked','chunked_is_framing')
 for key,val in [('url','http://127.0.0.1/'),('method','POST'),('url',r['url']+'?x=1')]:
  bad=dict(r);bad[key]=val;no(lambda:validate_request(bad,plan),'exact_'+key+'_'+str(len(checks)))
 request_budget([],r);checks.append('round2_budget_positive')
 def entry(i,domain='annual',bucket='annual',round_=2):
  return {'request':{'id':'FIXTURE_'+str(i),'url':'https://static.cninfo.com.cn/fixed/'+str(i),'round':round_,'domain':domain,'budgetBucket':bucket}}
 no(lambda:request_budget([entry(i) for i in range(4)],r),'round2_annual_cap')
 reserve=dict(r,domain='taxonomy',budgetBucket='known_gap_reserve')
 no(lambda:request_budget([entry(i,'taxonomy','known_gap_reserve') for i in range(2)],reserve),'round2_reserve_cap')
 benchmark=dict(r,domain='benchmark',budgetBucket='benchmark')
 no(lambda:request_budget([entry(i,'benchmark','benchmark') for i in range(2)],benchmark),'round2_benchmark_cap')
 no(lambda:request_budget([entry(i) for i in range(24)],r),'global_request_cap')
 no(lambda:request_budget([{'request':dict(r)}],r),'same_url_no_retry')
 # Unused first-round allowance does not refill a second-round bucket.
 request_budget([entry(i,'annual','annual',1) for i in range(7)],r);checks.append('rounds_accounted_separately_no_refund')
 identity_here=identity(work);now=time.time();hs={'x':'h'};receipt={'contractSha256':'c'};g={'authorized':True,'stageId':STAGE,'sourceHashes':hs,'contractSha256':'c','planSha256':'p','request':r,'jobId':work.name,'nativeIdentity':identity_here,'expiresAtEpoch':now+60}
 gate_check(g,receipt,r,'p',hs,work,now);checks.append('gate_positive')
 for k,v in [('authorized',False),('sourceHashes',{}),('planSha256','wrong'),('nativeIdentity',{'device':'1','inode':'1'}),('expiresAtEpoch',now-1)]:
  bad=dict(g);bad[k]=v;no(lambda:gate_check(bad,receipt,r,'p',hs,work,now),'gate_'+k)
 once(work/'fixture-checks.json',{'passed':True,'checks':checks,'count':len(checks),'newNetworkRequests':0,'economicAdmission':False})
 return good

def child(mode):
 work=Path('/work');receipt=read('/repo/receipt.json');need(receipt['stageId']==STAGE and receipt['mode']==mode and receipt['nativeIdentity']==identity(work),'child_receipt')
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='policy-input-docs-'+mode+'-v1','child_namespace')
 for p,pin in receipt['sourceHashes'].items():need(sha(raw(Path('/repo')/p))==pin,'child_source_drift')
 planraw=raw(Path('/repo')/PLAN);need(sha(planraw)==receipt['planSha256'] and sha(raw(Path('/repo')/CONTRACT))==receipt['contractSha256'],'child_control_hash')
 plan=json.loads(planraw,object_pairs_hook=pairs);r=receipt['request'];validate_request(r,plan);engine=engine_module('/repo')
 if mode=='fixture':result=fixture(engine,r,plan,work)
 else:
  gate_check(read('/repo/gate.json'),receipt,r,receipt['planSha256'],receipt['sourceHashes'],work,time.time())
  t=DocumentTLS(engine,r,plan);result=engine.capture_one(receipt,work,t.stream)
 once(work/'document-envelope.json',{'stageId':STAGE,'engineComponentScopeId':result['scopeId'],'request':r,'mode':mode,'captureSha256':sha(raw(work/('ok/capture.json' if mode=='fixture' else 'capture.json'))),'state':result['state'],'rawSha256':result['sha256'],'bytes':result['bytes'],'sourceHashes':receipt['sourceHashes'],'economicAdmission':False,'factsQualified':False})
 print(json.dumps({'state':result['state'],'bytes':result['bytes'],'mode':mode}));return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1

def settle(job,snap,mode,code):
 receipt=read(snap/'receipt.json');capture=read(job/'capture.json') if (job/'capture.json').is_file() else {'state':'FAILED','bytes':0}
 if mode=='fixture':capture={'state':'FIXTURE_PASSED' if code==0 and read(job/'fixture-checks.json')['passed'] else 'FIXTURE_FAILED','bytes':0}
 once(job/'terminal.json',{'exitCode':code,'state':capture['state'],'mode':mode})
 if mode=='live':
  n=receipt['consumption'];(STAGE_ROOT/'document-settled').mkdir(exist_ok=True)
  once(STAGE_ROOT/'document-settled'/n,{'consumptionSha256':sha(raw(STAGE_ROOT/'document-consumed'/n)),'requestId':receipt['request']['id'],'jobId':job.name,'state':capture['state'],'bytes':capture['bytes'],'rawSha256':capture.get('sha256'),'retryAllowed':False,'settledAtEpoch':time.time()})

if __name__=='__main__':
 try:
  if sys.argv[1]=='prepare':prepare(Path(sys.argv[2]),Path(sys.argv[3]),Path(sys.argv[4]),sys.argv[5],sys.argv[6]);code=0
  elif sys.argv[1]=='child':code=child(sys.argv[2])
  elif sys.argv[1]=='settle':settle(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],int(sys.argv[5]));code=0
  else:raise ValueError('unknown_mode')
 except Exception as e:print('REJECT:'+type(e).__name__+':'+str(e),file=sys.stderr);code=2
 sys.exit(code)
