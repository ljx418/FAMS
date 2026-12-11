"""Small decisive controls; must execute inside the standard offline sandbox."""
import concurrent.futures,hashlib,importlib.util,json,os,socket,ssl,tempfile,subprocess,time
from pathlib import Path

assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
def load(name):
 s=importlib.util.spec_from_file_location(name,Path(__file__).with_name(name+'.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
c=load('capture');q=load('qualify');checks=[]
def check(name,ok):
 checks.append({'name':name,'passed':bool(ok)})
 if not ok:raise AssertionError(name)
def rejected(name,fn):
 try:fn()
 except Exception:check(name,True)
 else:check(name,False)
request={'id':'CASH-000002','attempt':1,'method':'GET','url':'https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/000002.phtml','symbol':'000002','expectedType':'CASH','anchorExDate':'2022-08-25'}
check('exact Sina request allowed',c.validate_request(request,'sina').hostname=='vip.stock.finance.sina.com.cn')
for name,delta in [('post',{'method':'POST'}),('foreign host',{'url':'https://example.com/'}),('private literal',{'url':'https://127.0.0.1/'}),('wrong symbol',{'symbol':'600030'}),('port',{'url':request['url'].replace('.cn/','.cn:444/')}),('query',{'url':request['url']+'?x=1'}),('credentials',{'url':request['url'].replace('https://','https://a:b@')}),('traversal',{'url':request['url'].replace('/corp/','/corp/../')}),('third attempt',{'attempt':3})]:rejected(name+' rejected',lambda d=delta:c.validate_request({**request,**d},'sina'))
check('public address allowed',str(c.public_address('8.8.8.8'))=='8.8.8.8')
for addr in ['127.0.0.1','169.254.169.254','10.0.0.1','::1','::ffff:192.168.1.1','224.0.0.1']:rejected('nonpublic '+addr,lambda a=addr:c.public_address(a))
ctx=ssl.create_default_context();ctx.check_hostname=False
rejected('unsafe TLS rejected',lambda:c.FixedTLS(context=ctx))
dns=[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443)),(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',443))];calls=[]
t=c.FixedTLS(resolver=lambda *a,**k:dns,make_socket=lambda *a:calls.append(a))
rejected('mixed DNS refused',lambda:t.stream(request,'sina'));check('mixed DNS opens zero sockets',not calls)
def timer_failure():
 with c.deadline(.01):time.sleep(.03)
rejected('actual signal deadline expires',timer_failure)
with tempfile.TemporaryDirectory(dir='/work') as td:
 p=Path(td);receipt={'request':request,'provider':'sina','scopeId':c.SCOPE,'batchId':'F001','mode':'fixture','maxBodyBytes':20}
 def attempt(sub,status=200,headers=None,parts=None):
  out=p/sub;out.mkdir();return c.capture_one(receipt,out,lambda *a:(status,headers or {},iter(parts or [b'abc'])))
 r=attempt('ok',headers={'content-length':'3'});check('opaque capture success',r['state']=='RAW_CAPTURED_UNQUALIFIED' and r['sha256']==c.digest(b'abc') and not r['remoteBodyParsed'])
 check('redirect not followed',attempt('redirect',302)['state']=='FAILED')
 check('compression refused',attempt('compressed',headers={'content-encoding':'gzip'})['state']=='FAILED')
 check('truncated length refused',attempt('truncated',headers={'content-length':'5'})['state']=='FAILED')
 r=attempt('large',parts=[b'x'*30]);check('oversize partial retained',r['state']=='FAILED' and r['bytes']==20 and (p/'large/response.raw').stat().st_size==20)
 out=p/'timeout';out.mkdir()
 def fails(*a):raise TimeoutError('fixture')
 r=c.capture_one(receipt,out,fails);check('network failure consumed and retained',r['state']=='FAILED' and (out/'attempt.json').exists() and (out/'capture.json').exists())
 target=p/'concurrent.json'
 def reserve(_):
  try:c.once(target,{'one':True});return 1
  except FileExistsError:return 0
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:check('exclusive duplicate record one owner',sum(pool.map(reserve,range(2)))==1)
 check('unknown decimals stay null',q.number('--') is None and q.number('') is None and q.number('NaN') is None)
 check('explicit zero stays zero',q.number('0')==0)
 check('explicit midnight source date normalized',q.date('2022-01-19 00:00:00')=='2022-01-19' and q.date('2022-01-19 01:00:00') is None)
 headers=['公告日期','送股(每10股)','转增(每10股)','派息(每10股)','进度','除权除息日','股权登记日','红股上市日']
 values=['2022-08-18','0','0','9.7','实施','2022-08-25','2022-08-24','--']
 def html(h=headers,v=values):return ('<meta charset="utf-8">000002<table><tr>'+''.join('<th>'+x+'</th>' for x in h)+'</tr><tr>'+''.join('<td>'+x+'</td>' for x in v)+'</tr></table>').encode()
 def classify(body,req=request,status=200):return q.classify(body,{'httpStatus':status,'request':req,'state':'RAW_CAPTURED_UNQUALIFIED','bytes':len(body),'sha256':c.digest(body)})
 x=classify(html());check('cash sample per10 proven',x['sampleQualified'] and x['events'][0]['cashPerShare']=='0.97' and not x['economicReady'] and not x['completeActionDomainProven'])
 v=values.copy();v[2]='4';check('transfer sample qualified',classify(html(v=v),{**request,'expectedType':'TRANSFER'})['sampleQualified'])
 check('transfer cannot pass cash representative',not classify(html(v=v))['sampleQualified'])
 v=values.copy();v[2]='--';check('blank reserve never zero',not classify(html(v=v))['sampleQualified'])
 v=values.copy();v[4]='预案';check('proposal not implementation',not classify(html(v=v))['sampleQualified'])
 check('unknown units blocked',not classify(html(h=[x.replace('(每10股)','') for x in headers]))['sampleQualified'])
 v=values.copy();v[6]='2022-08-26';check('date order blocked',not classify(html(v=v))['sampleQualified'])
 check('HTML200 captcha stops provider',classify(b'000002 captcha')['state']=='PROVIDER_STOP')
 check('HTTP429 stops provider',classify(b'error',status=429)['state']=='PROVIDER_STOP')
 check('template lacks symbol rejected',classify(b'<html>example</html>')['state']=='UNVERIFIED_BODY')
 check('PDF is raw evidence not parsed facts',not classify(b'%PDF-1.4 fake')['sampleQualified'])
 rejected('changed raw hash refused',lambda:q.classify(html(),{'httpStatus':200,'request':request,'state':'RAW_CAPTURED_UNQUALIFIED','bytes':len(html()),'sha256':'0'*64}))
 rh=['公告日期','配股方案(每10股)','配股价格(元/股)','除权日','股权登记日','缴款起始日','缴款终止日','配股上市日','进度'];rv=['2022-01-10','1.5','14.43','2022-01-20','2022-01-19','2022-01-20','2022-01-26','2022-02-15','实施']
 x=classify(html(h=rh,v=rv),{**request,'expectedType':'RIGHTS','anchorExDate':None});check('rights parsed but unsupported blocks qualification',not x['sampleQualified'] and x['events'][0]['fieldParseQualified'] and x['events'][0]['ratioPerShare']=='0.15' and x['events'][0]['executionSupport']=='UNPROVEN_NOT_EXECUTED' and not x['economicReady'])
 v=rv.copy();v[-1]='预案';check('rights proposal not implementation',not classify(html(h=rh,v=v),{**request,'expectedType':'RIGHTS','anchorExDate':None})['sampleQualified'])
 v=rv.copy();v[5:8]=['--','--','--'];check('rights lifecycle blanks block sample',not classify(html(h=rh,v=v),{**request,'expectedType':'RIGHTS','anchorExDate':None})['sampleQualified'])
 h=headers.copy();h[3]='派息(每股)';x=classify(html(h=h));check('per-column per1 never borrowed per10',x['sampleQualified'] and x['events'][0]['cashPerShare']=='9.7')
 h[3]='派息(元)';check('missing cash unit not borrowed from shares',not classify(html(h=h))['sampleQualified'])
 two='<meta charset="utf-8">000002<table><tr><th rowspan="2">公告日期</th><th colspan="3">分红方案(每10股)</th>'+''.join('<th rowspan="2">'+h+'</th>' for h in ['进度','除权除息日','股权登记日','红股上市日'])+'</tr><tr>'+''.join('<th>'+h+'</th>' for h in ['送股(股)','转增(股)','派息(税前)(元)'])+'</tr><tr>'+''.join('<td>'+v+'</td>' for v in values)+'</tr></table>'
 x=classify(two.encode());check('real two-level header units mapped only to three children',x['sampleQualified'] and x['events'][0]['cashPerShare']=='0.97' and len(x['events'][0]['originalHeaderRows'])==2)
 check('ambiguous header span remains unproven',not classify(two.replace('colspan="3"','colspan="4"').encode())['sampleQualified'])
 b=html().replace(b'</table>',b'')+html(v=values[:3]+['8.8']+values[4:]).split(b'<table>')[1];check('conflicting implemented rows block sample',not classify(b)['sampleQualified'])
 x=classify(html());check('unmarked fixture never real evidence',x['sampleQualified'] and not x['realSampleQualified'])
 meta={'httpStatus':200,'request':request,'state':'RAW_CAPTURED_UNQUALIFIED','bytes':len(html()),'sha256':c.digest(html()),'mode':'live'};check('self-declared live mode cannot become real sample',not q.classify(html(),meta)['realSampleQualified'])
 h=headers.copy();h[3]='派息(每股/每10股)';check('contradictory unit remains unknown',not classify(html(h=h))['sampleQualified'])
 rejected('host path cannot be parsed',lambda:q.work_path('/etc/passwd'))
 # Actual receipt verifier: bad gates and source drift fail before any transport call.
 snap=p/'snapshot';snap.mkdir()
 for rel in c.SOURCES:
  dest=snap/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(b'x')
 for rel in [c.DOC+'1218_TEN_YEAR_ECONOMIC_CLOSURE_CONTRACT.md',c.DOC+'1219_TEN_YEAR_ECONOMIC_CLOSURE_INPUT_AND_SAMPLE_PLAN.json']:
  dest=snap/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes((Path('/repo')/rel).read_bytes())
 env=os.environ.get('FAMS_RESEARCH_SANDBOX');os.environ['FAMS_RESEARCH_SANDBOX']='leader-tenyear-actions-live-v1'
 rec={'scopeId':c.SCOPE,'mode':'live','nativeIdentity':{'device':str(p.stat().st_dev),'inode':str(p.stat().st_ino)},'sources':{rel:c.digest(b'x') for rel in c.SOURCES},'request':request,'gate':{'request':request,'authorized':True},'provider':'sina','hostConsumptionRecorded':True}
 (p/'receipt.json').write_text(json.dumps(rec));check('bound receipt passes',c.check_receipt(p,snap)['request']==request)
 rec['gate']['authorized']=False;(p/'receipt.json').write_text(json.dumps(rec));rejected('bad live gate before DNS',lambda:c.check_receipt(p,snap))
 rec['gate']['authorized']=True;rec['nativeIdentity']['inode']=int(p.stat().st_ino);(p/'receipt.json').write_text(json.dumps(rec));rejected('numeric identity refused',lambda:c.check_receipt(p,snap))
 rec['nativeIdentity']['inode']=str(p.stat().st_ino);(p/'receipt.json').write_text(json.dumps(rec));(snap/c.SOURCES[0]).write_bytes(b'drift');rejected('source drift before DNS',lambda:c.check_receipt(p,snap))
 os.environ['FAMS_RESEARCH_SANDBOX']=env
# Execute the actual launcher's metadata preflight inside the OFFLINE namespace.
# No systemd/namespace/network child is started by this harness.
with tempfile.TemporaryDirectory(dir='/work') as td:
 p=Path(td);home=p/'home';root=home/'.local/share/fams-research/documents/leader-ten-year-economic-closure-20261116';root.mkdir(parents=True)
 repo=Path('/repo');script=(repo/'scripts/research-leader-tenyear-actions-sandbox.sh').read_text();freeze=script.split("<<'FREEZE'\n",1)[1].split('\nFREEZE',1)[0]
 source_hashes={rel:c.digest((repo/rel).read_bytes()) for rel in c.SOURCES}
 def write(path,data):path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(data))
 def sh(path):return c.digest(path.read_bytes())
 write(root/'engineering-acceptance.json',{'accepted':True,'sources':source_hashes})
 primary=json.loads((repo/c.DOC/'1219_TEN_YEAR_ECONOMIC_CLOSURE_INPUT_AND_SAMPLE_PLAN.json').read_text())['primarySamples']
 def prepare(batch,index=0,delta=None):
  folder=root/'requests'/batch;folder.mkdir(parents=True)
  job=p/'jobs'/('leader-tenyear-actions-live-'+batch);job.mkdir(parents=True)
  req={**primary[index],'method':'GET','attempt':1,**(delta or {})}
  plan={'phase':'sample','provider':'sina','request':req,'maxBodyBytes':2097152};write(folder/'plan.json',plan)
  gate={'authorized':True,'scopeId':c.SCOPE,'phase':'sample','batchId':batch,'sources':source_hashes,'planSha256':sh(folder/'plan.json'),'engineeringAcceptanceSha256':sh(root/'engineering-acceptance.json'),'contractSha256':c.CONTRACT_SHA,'inputPlanSha256':c.INPUT_SHA,'jobId':job.name,'nativeIdentity':{'device':str(job.stat().st_dev),'inode':str(job.stat().st_ino)},'expiresAtEpoch':9999999999,'request':req};write(folder/'gate.json',gate)
  return folder,job,req
 def run(batch,job,preamble=''):return subprocess.run(['python3','-I','-S','-B','-',str(repo),str(job),'live',batch],input=preamble+freeze,text=True,capture_output=True,env={**os.environ,'HOME':str(home)})
 folder,job,req=prepare('P001')
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(lambda _:run('P001',job),range(2)))
 check('actual launcher concurrent preflight exactly one consumes',sum(x.returncode==0 for x in results)==1 and len(list((root/'consumed').glob('*.json')))==1)
 check('actual launcher duplicate request rejected',run('P001',job).returncode!=0 and len(list((root/'consumed').glob('*.json')))==1)
 folder2,job2,req2=prepare('P002',1)
 check('actual launcher requires offline previous verdict',run('P002',job2).returncode!=0 and not (job2/'.launch-consumed').exists())
 write(job/'capture.json',{'mode':'live','sha256':c.digest(b'prior')})
 verdict=p/'qualified.json';record={'requestId':req['id'],'requestAttempt':1,'sourceMode':'live','rawSha256':c.digest(b'prior'),'providerMayContinue':False,'transportRetryMayBeConsidered':False,'realSampleQualified':False,'liveEvidenceChainVerified':True}
 write(verdict,{'records':[record]});consumed=root/'consumed/0001.json'
 def previous():write(folder2/'previous-review.json',{'consumedSha256':sh(consumed),'rawCaptureSha256':sh(job/'capture.json'),'qualificationPath':str(verdict),'qualificationSha256':sh(verdict),'approvedNextRequest':req2})
 previous();check('actual launcher refuses provider-stop verdict',run('P002',job2).returncode!=0 and not (job2/'.launch-consumed').exists())
 record['providerMayContinue']=True;record['liveEvidenceChainVerified']=True;write(verdict,{'records':[record]});previous()
 check('actual launcher allows exact next after offline verdict',run('P002',job2).returncode==0 and len(list((root/'consumed').glob('*.json')))==2)
 folder3,job3,req3=prepare('P003',0,{'symbol':'600519'})
 result=run('P003',job3);check('actual launcher rejects fourth sample stock before consume',result.returncode!=0 and 'sample_symbol_outside_frozen_three' in result.stderr and not (job3/'.launch-consumed').exists())
 # Re-signed but out-of-allowlist primary URI is still refused by the frozen input set.
 folder4,job4,req4=prepare('P004',0,{'url':primary[0]['url'].replace('000002','600519')})
 result=run('P004',job4);check('actual launcher rejects changed frozen sample URL',result.returncode!=0 and 'sample_request_differs_from_frozen_input' in result.stderr)
 for suffix,key,value in [('011','sources',{}),('012','contractSha256','0'*64),('013','nativeIdentity',{'device':str(job.stat().st_dev),'inode':int(job.stat().st_ino)}),('014','planSha256','0'*64)]:
  name='P'+suffix;f,j,_=prepare(name,0);g=json.loads((f/'gate.json').read_text());g[key]=value;write(f/'gate.json',g);r=run(name,j)
  check('actual launcher bad '+key+' before consume',r.returncode!=0 and not (j/'.launch-consumed').exists())
 # Dormant difference phase needs a separate finite manifest and all three real samples.
 folder5,job5,req5=prepare('D0001',0)
 plan=json.loads((folder5/'plan.json').read_text());plan['phase']='difference';write(folder5/'plan.json',plan)
 gate=json.loads((folder5/'gate.json').read_text());gate.update(phase='difference',planSha256=sh(folder5/'plan.json'));write(folder5/'gate.json',gate)
 check('actual launcher difference dormant without capability proof',run('D0001',job5).returncode!=0 and not (job5/'.launch-consumed').exists())
 folder6,job6,req6=prepare('P006',2)
 write(job2/'capture.json',{'mode':'live','sha256':c.digest(b'prior2')})
 verdict2=p/'qualified2.json';write(verdict2,{'records':[{**record,'requestId':req2['id'],'rawSha256':c.digest(b'prior2')}]})
 write(folder6/'previous-review.json',{'consumedSha256':sh(root/'consumed/0002.json'),'rawCaptureSha256':sh(job2/'capture.json'),'qualificationPath':str(verdict2),'qualificationSha256':sh(verdict2),'approvedNextRequest':req6})
 (root/'budget-sentinel').write_bytes(b'bounded metadata fixture')
 inject="from pathlib import Path\nfrom types import SimpleNamespace\n_original_lstat=Path.lstat\ndef _test_lstat(self,*args,**kwargs):\n s=_original_lstat(self,*args,**kwargs)\n return SimpleNamespace(st_dev=s.st_dev,st_ino=s.st_ino,st_mode=s.st_mode,st_blocks=600000) if self.name=='budget-sentinel' else s\nPath.lstat=_test_lstat\n"
 result=run('P006',job6,inject);check('actual launcher budget exhaustion rejects before consume with injected allocation',result.returncode!=0 and 'new_physical_budget' in result.stderr and not (job6/'.launch-consumed').exists())
 # Exercise the actual CLI: a complete table and self-declared live mode alone
 # remain non-real without the consumed/receipt chain; tampered chain is refused.
 cli=p/'cli';cli.mkdir();body=cli/'body.raw';body.write_bytes(html());metadata=cli/'capture.json';meta={'request':request,'httpStatus':200,'mode':'live','state':'RAW_CAPTURED_UNQUALIFIED','bytes':body.stat().st_size,'sha256':sh(body)};write(metadata,meta)
 inp=cli/'input.json';write(inp,{'files':[{'bodyPath':str(body),'metadataPath':str(metadata),'metadataSha256':sh(metadata),'sha256':sh(body)}]})
 result=subprocess.run(['python3','-I','-B',str(Path(q.__file__)),'--input',str(inp),'--out',str(cli/'result')],capture_output=True,text=True)
 check('actual qualifier CLI mode forgery never real sample',result.returncode==0 and not json.loads((cli/'result/qualification.json').read_text())['records'][0]['realSampleQualified'])
 broken=json.loads(inp.read_text());broken['files'][0]['liveEvidence']={'receipt':{'path':str(job/'receipt.json'),'sha256':'0'*64},'consumption':{'path':str(consumed),'sha256':sh(consumed)}};write(inp,broken)
 result=subprocess.run(['python3','-I','-B',str(Path(q.__file__)),'--input',str(inp),'--out',str(cli/'tampered')],capture_output=True,text=True)
 check('actual qualifier CLI rejects changed receipt chain',result.returncode!=0 and 'live_receipt_identity' in result.stderr)
result={'state':'PASSED','checks':checks,'passed':len(checks),'failed':0,'realNetworkAttempts':0,'performanceRuns':0}
Path('/work/controls.json').write_text(json.dumps(result,ensure_ascii=False,sort_keys=True)+'\n');print(json.dumps({'passed':len(checks),'failed':0}),flush=True)
