"""Stage3.1 fixed opaque-original bridge. No app imports, SDK or business database.
Only the root-signed exact request is visible in the chroot; no URL discovery here.
Reuse accepted public-address/deadline/stream persistence primitives verbatim by import.
"""
import hashlib, http.client, importlib.util, json, os, re, socket, ssl, sys, time
from pathlib import Path
from urllib.parse import urlsplit, unquote
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
SELF='backend/scripts/research/policy-cycle-leader/industry-trace/source_capture.py'
WRAP='scripts/research-policy-industry-trace-sandbox.sh'
ENGINE='backend/scripts/research/policy-cycle-leader/feasibility/capture.py'
STAGE='POLICY_STAGE3_1_REAL_INDUSTRY_TRACE'
N=Path.home()/'.local/share/fams-research/documents/policy-stage3-1-20261121'
def need(x,msg):
 if not x:raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def read(p):return json.loads(Path(p).read_text())
def once(p,x):
 with Path(p).open('x') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def identity(p):
 s=Path(p).stat();return {'device':str(s.st_dev),'inode':str(s.st_ino)}
def plain(p):
 p=Path(p);need(p.is_file() and not any(x.is_symlink() for x in (p,*p.parents)),'plain_file_required');return p.read_bytes()
def engine(root):
 spec=importlib.util.spec_from_file_location('accepted_opaque',Path(root)/ENGINE);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def validate(r,plan):
 need(r in plan['requests'] and len([x for x in plan['requests'] if x['id']==r['id']])==1,'not_exact_request')
 need(r['method']=='GET' and r['attempt']==1 and r['round'] in (1,2) and r['maxBodyBytes']==8388608 and r['timeoutSeconds']==30 and r['redirectAllowed'] is False,'request_limits')
 u=r['url'];need(u.isascii() and len(u)<2048 and not re.search(r'[\x00-\x20\\]',u),'url_text');p=urlsplit(u)
 need(p.scheme=='https' and p.port in (None,443) and not p.username and not p.password and not p.fragment,'https_only')
 need(p.hostname in {'www.gov.cn','www.npc.gov.cn','www.csrc.gov.cn','www.sac.net.cn','static.cninfo.com.cn','static.sse.com.cn','www.csindex.com.cn','www.sse.com.cn','www.stats.gov.cn','www.miit.gov.cn'},'host_not_allowed')
 for path in [p.path,unquote(p.path),unquote(unquote(p.path))]:
  need('..' not in path.split('/') and '\\' not in path and not re.search(r'[\x00-\x1f]',path),'encoded_path')
 need(not re.search('%(?:2f|5c|00)',p.path,re.I),'encoded_separator')
 return p
def framing(headers):
 d={}
 for k,v in headers:
  k=k.lower();need(k not in d or k not in ['content-length','transfer-encoding','content-encoding'],'duplicate_framing');d[k]=v
 need(not ('content-length' in d and 'transfer-encoding' in d),'ambiguous_framing')
 need(d.get('content-encoding','identity').lower()=='identity' and d.get('transfer-encoding','').lower() in ('','chunked'),'encoding_not_admitted')
 return d
def validate_body_file(r,headers,state,work):
 need(not state.get('truncated'),'body_limit')
 need(type(state.get('bytes')) is int and state['bytes']>0,'body_empty')
 if 'content-length' in headers:need(str(state['bytes'])==headers['content-length'],'incomplete_content_length')
 with (Path(work)/'response.raw').open('rb') as f:prefix=f.read(65536)
 need(bool(prefix.strip()),'body_whitespace_only')
 if r['kind']=='pdf':need(prefix.startswith(b'%PDF-'),'pdf_magic')
def validate_scope_evidence(e,expected_unit):
 need(e.get('unit')==expected_unit and e.get('commandExitCode')==0,'scope_probe_not_verified')
 need(e.get('activeState')=='inactive' and e.get('subState')=='dead','scope_not_terminal')
 need(type(e.get('stdoutSha256')) is str and re.fullmatch('[a-f0-9]{64}',e['stdoutSha256']),'scope_stdout_hash_missing')
 return True
def validate_prior_settlement(consumed,settled):
 need(settled.get('jobId')==consumed['jobId'] and settled.get('requestId')==consumed['request']['id'],'settlement_identity')
 need(settled.get('scopeCleanupVerified') is True,'settlement_cleanup_unverified')
 validate_scope_evidence(settled.get('scopeEvidence',{}),'fams-policy-industry-'+consumed['jobId']+'.scope')
 return True
def prepare(repo,job,rid):
 repo=Path(repo);job=Path(job);need(job.parent==N.parent.parent/'jobs' and job.name.startswith('policy-stage3-1-20261121-') and not any(p.is_symlink() for p in [job,*job.parents]),'native_job')
 need(job.is_dir() and not (job/'.launch-consumed').exists(),'duplicate_launch')
 l=read(repo/(DOC+'1347_STAGE3_1_ATTEMPT_AND_SOURCE_LEDGER.json'));need(l['state']=='SOURCE_QUALIFICATION_READY' and l['sourceLeaseOpen'] is True,'source_lease_closed')
 planb=plain(repo/(DOC+l['exactOriginalPlan']['path']));need(sha(planb)==l['exactOriginalPlan']['sha256'],'original_plan_hash');plan=json.loads(planb);r=next(x for x in plan['requests'] if x['id']==rid);validate(r,plan)
 for k in ['contract','inputs','sourcePlan']:need(sha(plain(repo/(DOC+l[k]['path'])))==l[k]['sha256'],'authority_hash_'+k)
 sources={p:plain(repo/p) for p in [SELF,WRAP,ENGINE]};hashes={p:sha(b) for p,b in sources.items()}
 gateb=plain(N/'gates'/(rid+'.json'));g=json.loads(gateb);acceptb=plain(N/'source-boundary-acceptance.json');accept=json.loads(acceptb)
 need(g['stageId']==STAGE and g['request']==r and g['jobId']==job.name and g['nativeIdentity']==identity(job),'gate_exact_target')
 need(g['sourceHashes']==hashes==accept['sourceHashes'] and accept['accepted'] is True and g['acceptanceSha256']==sha(acceptb),'boundary_not_accepted')
 need(g['planSha256']==sha(planb) and g['contractSha256']==l['contract']['sha256'] and time.time()<g['expiresAtEpoch']<=time.time()+900,'gate_hash_or_expiry')
 consumed=N/'original-consumed';settled=N/'original-settled';consumed.mkdir(exist_ok=True);settled.mkdir(exist_ok=True);entries=[]
 for p in consumed.glob('*.json'):
  e=read(p);need((settled/p.name).is_file(),'prior_request_unsettled');validate_prior_settlement(e,read(settled/p.name));entries.append(e)
 need(len(entries)<16 and sum(e['request']['round']==r['round'] for e in entries)<(10 if r['round']==1 else 6),'original_budget')
 need(not any(e['request']['id']==rid or e['request']['url']==r['url'] for e in entries),'request_already_consumed')
 if r['round']==1:need(not any(e['request']['round']==2 for e in entries),'round1_closed')
 if r['round']==2:need((N/'round1-closure.json').is_file(),'round2_not_open')
 used=sum(read(p).get('bytes',0) for p in settled.glob('*.json'));need(used+r['maxBodyBytes']<=67108864,'raw_reservation_exceeded')
 base=N.parent.parent/'jobs';roots=[N]+[p for p in base.glob('policy-stage3-1-20261121-*') if p.is_dir() and not p.is_symlink()]
 total=sum(p.stat().st_size for root in roots for p in root.rglob('*') if p.is_file() and not p.is_symlink());need(total+10*1024*1024<128*1024*1024,'stage_storage_budget')
 receipt={'stageId':STAGE,'jobId':job.name,'nativeIdentity':identity(job),'request':r,'sourceHashes':hashes,'planSha256':sha(planb),'contractSha256':l['contract']['sha256'],'consumption':rid+'.json','gateSha256':sha(gateb)}
 snap=N/'source-snapshots'/job.name;snap.mkdir(parents=True)
 for path,b in sources.items():p=snap/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
 once(snap/'receipt.json',receipt);once(snap/'plan.json',plan);once(consumed/(rid+'.json'),{'request':r,'jobId':job.name,'atEpoch':time.time(),'preDns':True,'receiptSha256':sha((snap/'receipt.json').read_bytes())});once(job/'.launch-consumed',receipt)
 print(json.dumps({'prepared':True,'request':rid,'jobId':job.name}))
def child():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='policy-industry-trace-source-v1','no_source_namespace')
 root=Path('/repo');work=Path('/work');receipt=read(root/'receipt.json');plan=read(root/'plan.json');r=receipt['request'];p=validate(r,plan)
 for f,h in receipt['sourceHashes'].items():need(sha(plain(root/f))==h,'source_snapshot_hash')
 need(not Path('/repo/backend/prisma').exists() and not Path('/mnt/c').exists(),'business_path_visible')
 m=engine(root);audit={'dns':0,'connect':0,'httpRequests':0,'redirectFollowed':False};handles=[];state={};result={'stageId':STAGE,'request':r,'receiptSha256':sha((root/'receipt.json').read_bytes()),'sourceHashes':receipt['sourceHashes'],'state':'FAILED','audit':audit,'retrievedAtEpoch':time.time()}
 try:
  with m.deadline(30):
   audit['dns']=1;addresses=socket.getaddrinfo(p.hostname,443,type=socket.SOCK_STREAM);need(addresses,'dns_empty')
   for af,kind,proto,_,addr in addresses:need(af in [socket.AF_INET,socket.AF_INET6] and kind==socket.SOCK_STREAM and addr[1]==443,'dns_shape');m.public_address(addr[0])
   af,kind,proto,_,addr=addresses[0];audit.update(connect=1,address=addr[0]);s=socket.socket(af,kind,proto);handles.append(s);s.settimeout(30);s.connect(addr)
   ctx=ssl.create_default_context(cafile='/etc/ssl/certs/ca-certificates.crt');need(ctx.check_hostname and ctx.verify_mode==ssl.CERT_REQUIRED,'tls_verify');tls=ctx.wrap_socket(s,server_hostname=p.hostname);handles.append(tls)
   path=p.path+('?' + p.query if p.query else '');wire=('GET '+path+' HTTP/1.1\r\nHost: '+p.hostname+'\r\nAccept: application/pdf,text/html\r\nAccept-Encoding: identity\r\nUser-Agent: fams-policy-stage3.1/1\r\nConnection: close\r\n\r\n').encode('ascii');tls.sendall(wire);audit.update(httpRequests=1,wireSha256=sha(wire))
   response=http.client.HTTPResponse(tls);handles.append(response);response.begin();headers=framing(response.getheaders());result.update(status=response.status,headers=headers);need(response.status==200,'http_non_200_no_redirect')
   def chunks():
    while True:
     b=response.read(65536)
     if not b:return
     yield b
   m.persist_body(chunks(),work,8388608,state);validate_body_file(r,headers,state,work)
   result['state']='RAW_CAPTURED_UNQUALIFIED'
 except BaseException as e:result['error']=type(e).__name__+':'+str(e)
 finally:
  for h in reversed(handles):h.close()
  result['body']=state;once(work/'capture.json',result)
 print(json.dumps({'state':result['state'],'bytes':state.get('bytes',0),'error':result.get('error')}));return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 2
def settle(job,code):
 job=Path(job);receipt=read(job/'.launch-consumed');rid=receipt['request']['id'];cap=read(job/'capture.json') if (job/'capture.json').is_file() else {'state':'FAILED','error':'child_no_capture'};body=job/'response.raw';b=plain(body) if body.is_file() else b''
 probe=job/'scope-state.txt';probe_bytes=plain(probe) if probe.is_file() else b'';values=dict(line.split('=',1) for line in probe_bytes.decode().splitlines() if '=' in line)
 evidence={'unit':'fams-policy-industry-'+job.name+'.scope','commandExitCode':int((job/'scope-state.exit').read_text()) if (job/'scope-state.exit').is_file() else None,'activeState':values.get('ActiveState'),'subState':values.get('SubState'),'stdoutSha256':sha(probe_bytes)}
 try:validate_scope_evidence(evidence,'fams-policy-industry-'+job.name+'.scope')
 except ValueError:
  once(job/'cleanup-unverified.json',{'state':'CLEANUP_UNVERIFIED','scopeEvidence':evidence,'remainsUnsettled':True});raise
 result={'state':cap['state'] if code==0 else 'FAILED','exitCode':code,'requestId':rid,'jobId':job.name,'bytes':len(b),'rawSha256':sha(b),'captureSha256':sha((job/'capture.json').read_bytes()) if (job/'capture.json').is_file() else None,'audit':cap.get('audit'),'error':cap.get('error'),'scopeCleanup':'verified_inactive_dead','scopeCleanupVerified':True,'scopeEvidence':evidence,'refundable':False}
 once(N/'original-settled'/(rid+'.json'),result);print(json.dumps(result))
def fixture():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX','').startswith('offline-v1'),'fixture_must_use_canonical_offline_sandbox')
 m=engine('/repo');r={'id':'T','url':'https://www.csrc.gov.cn/a.pdf','method':'GET','attempt':1,'round':1,'maxBodyBytes':8388608,'timeoutSeconds':30,'redirectAllowed':False};plan={'requests':[r]};tests=[]
 def check(name,fn,reject=False):
  try:fn();passed=not reject
  except (ValueError,OSError):passed=reject
  tests.append({'name':name,'passed':passed})
 check('exact signed HTTPS request accepted',lambda:validate(r,plan))
 check('changed request refused',lambda:validate({**r,'url':'https://www.gov.cn/a.pdf'},plan),True)
 for name,change in [('HTTP rejected',{'url':'http://www.csrc.gov.cn/a.pdf'}),('foreign host rejected',{'url':'https://localhost/a.pdf'}),('userinfo rejected',{'url':'https://u@www.csrc.gov.cn/a.pdf'}),('encoded path separator rejected',{'url':'https://www.csrc.gov.cn/a%2f.pdf'}),('redirect flag refused',{'redirectAllowed':True}),('retry refused',{'attempt':2})]:
  bad={**r,**change};check(name,lambda b=bad:validate(b,{'requests':[b]}),True)
 check('normal framing accepted',lambda:framing([('Content-Length','5')]))
 check('ambiguous framing rejected',lambda:framing([('Content-Length','5'),('Transfer-Encoding','chunked')]),True)
 check('gzip refused',lambda:framing([('Content-Encoding','gzip')]),True)
 check('public DNS accepted',lambda:m.public_address('8.8.8.8'))
 check('private DNS refused',lambda:m.public_address('127.0.0.1'),True)
 out=Path('/work/body-ok');out.mkdir();st={};m.persist_body(iter([b'abc',b'de']),out,5,st);check('opaque body persists exact byte hash',lambda:need(st['bytes']==5 and st['sha256']==sha(b'abcde') and not st['truncated'],'opaque'))
 out=Path('/work/body-over');out.mkdir();st={};m.persist_body(iter([b'abcdef']),out,5,st);check('oversize prefix retained and marked failure',lambda:need(st['bytes']==5 and st['truncated'] is True,'overflow'))
 check('production excluded',lambda:need(not Path('/repo/backend/prisma').exists() and not Path('/mnt/c').exists(),'business_visible'))
 check('actual offline connection refused',lambda:socket.create_connection(('1.1.1.1',443),timeout=0.2),True)
 empty=Path('/work/empty-html');empty.mkdir();(empty/'response.raw').write_bytes(b'')
 check('empty HTML without Content-Length fails',lambda:validate_body_file({'kind':'html'},{},{'bytes':0,'truncated':False},empty),True)
 check('empty HTML with Content-Length zero fails',lambda:validate_body_file({'kind':'html'},{'content-length':'0'},{'bytes':0,'truncated':False},empty),True)
 good=Path('/work/good-html');good.mkdir();(good/'response.raw').write_bytes(b'<html><body>fact</body></html>')
 check('nonempty HTML remains opaque candidate',lambda:validate_body_file({'kind':'html'},{},{'bytes':29,'truncated':False},good))
 scope={'unit':'fams-policy-industry-fixture.scope','commandExitCode':0,'activeState':'inactive','subState':'dead','stdoutSha256':sha(b'inactive')}
 check('verified inactive/dead cleanup accepted',lambda:validate_scope_evidence(scope,scope['unit']))
 check('failed cleanup probe refused',lambda:validate_scope_evidence({**scope,'commandExitCode':1},scope['unit']),True)
 check('active scope refused even if stop was requested',lambda:validate_scope_evidence({**scope,'activeState':'active','subState':'running'},scope['unit']),True)
 old={'jobId':'fixture','request':{'id':'X'}};closed={'jobId':'fixture','requestId':'X','scopeCleanupVerified':True,'scopeEvidence':scope}
 check('verified settlement allows next request',lambda:validate_prior_settlement(old,closed))
 check('legacy or unverified settled file never allows next request',lambda:validate_prior_settlement(old,{'jobId':'fixture','requestId':'X','scopeCleanup':'wrapper_exit_after_scope_return'}),True)
 # Execute the exact shell finalizer with a stubbed systemctl inside offline namespace.
 import subprocess
 wrap=Path('/repo')/WRAP;body=wrap.read_text().split('# BEGIN_VERIFIED_CLEANUP\n',1)[1].split('# END_VERIFIED_CLEANUP',1)[0]
 N.mkdir(parents=True,exist_ok=True);(N/'original-settled').mkdir(exist_ok=True)
 for case,ok in [('bad',False),('good',True)]:
  job=Path('/work')/('cleanup-'+case);job.mkdir();once(job/'.launch-consumed',{'request':{'id':'FIXTURE_'+case},'jobId':job.name})
  stub="systemctl(){ if [[ $2 == stop ]]; then return 1; fi; " + ("printf 'ActiveState=inactive\\nSubState=dead\\n'; return 0;" if ok else "return 1;") + " };\n"
  shell=stub+body+"\nrepo=/repo; job="+str(job)+"; job_id="+job.name+"; finalized=0; finalize 9; rc=$?; exit $rc\n"
  result=subprocess.run(['/bin/bash','-c',shell],capture_output=True,text=True,timeout=5)
  present=(N/'original-settled'/('FIXTURE_'+case+'.json')).exists()
  check('actual finalizer '+case+' settlement proof',lambda rc=result.returncode,exists=present,expected=ok:need((rc==0 and exists) if expected else (rc!=0 and not exists),'finalizer_wrong_outcome'))
 result={'passed':all(t['passed'] for t in tests),'count':len(tests),'tests':tests,'scope':'transport primitives only, not real data qualification or economic evidence'};once('/work/source-boundary-tests.json',result);print(json.dumps(result));return 0 if result['passed'] else 2
if __name__=='__main__':
 if sys.argv[1]=='prepare':prepare(*sys.argv[2:]);sys.exit(0)
 if sys.argv[1]=='child':sys.exit(child())
 if sys.argv[1]=='settle':settle(sys.argv[2],int(sys.argv[3]));sys.exit(0)
 if sys.argv[1]=='fixture':sys.exit(fixture())
 raise ValueError('unsupported_command')
