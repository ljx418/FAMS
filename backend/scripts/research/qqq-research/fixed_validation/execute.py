"""Serial fixed-account execution; no providers, tuning, or application imports."""
import sys,os,json,time,gzip,copy,importlib.util
from collections import Counter
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,unpack,Context,Runtime,enc,sha,need,ROOT

def write(path,obj):
 path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(enc(obj))
def case(ctx,runtime,c,entry,end,out):
 data,plan,digest=ctx.make(c,entry,end);key=sha(enc({'config':c,'entry':entry,'end':end,'observedEnd':'2025-12-31' if end is None else end,'input':ctx.rhash,'model':'P0_5000_5bps'}));out=Path(out);out.mkdir(parents=True,exist_ok=True)
 with (out/'trials.jsonl').open('ab') as f:f.write(enc({'key':key,'config':c,'entry':entry,'end':end,'state':'STARTED_NO_REFUND','originalProfile':True}))
 started=time.monotonic();account=runtime.execute(data,plan,digest);need(account['status']==('CENSORED' if end is None else 'NO_TRADE' if not account['fills'] else 'COMPLETE'),'ACCOUNT_STATUS:'+str(account.get('reason')));account['metrics']=runtime.metrics.risk(account);proof=runtime.prove(data,plan,account)
 path=out/(key+'.json.gz');raw=enc({'schema':'qqq.fixed.account.v1','economicKey':key,'inputRecipeSHA256':digest,'plan':plan,'account':account,'proof':proof});path.write_bytes(gzip.compress(raw,mtime=0));meta={'key':key,'config':c,'entry':entry,'end':end,'status':account['status'],'path':path.name,'sha256':sha(path.read_bytes()),'accountSHA256':sha(enc(account)),'recipeSHA256':digest,'dailyRows':len(account['daily']),'seconds':round(time.monotonic()-started,3)}
 with (out/'trials.jsonl').open('ab') as f:f.write(enc({**meta,'state':'PROVED'}))
 return data,plan,account,proof,meta

def minimum(ctx,runtime):
 start=ctx.validationDates[0];tasks=ctx.tasks;selected=[]
 for c in ('Q1','S2'):
  t=next(t for t in tasks if t['config']==c and t['actualEntry']==start and t['months']==12);selected.append(t)
 selected.append(next(t for t in reversed(tasks) if t['config']=='Q1' and t.get('months')==12 and t['actualEnd'] is None))
 reports=[]
 for t in selected:
  data,plan,a,proof,meta=case(ctx,runtime,t['config'],t['actualEntry'],t['actualEnd'],ROOT/'minimum');reports.append(meta)
  points=project({'economicKey':meta['key'],'account':a,'proof':proof});need(len(points['points'])==len(a['daily'])+1 and points['points'][-1]['nav']==a['daily'][-1]['total_nav'],'REAL_PROJECTION_BOUNDARY')
  if t['config']=='S2':need(data['sessions'][0]=='1999-03-10' and a['daily'][0]['factor']=='2','REAL_S_HISTORY_FACTOR')
  if t['actualEnd'] is None:
   need(a['status']=='CENSORED' and all(not f['tag']=='PREPLANNED_EXIT' for f in a['fills']),'CENSORED_NOT_LIQUIDATED');future=[o for o in a['orders'] if o['session']==ctx.nextMetadata];need(future and all(o['status']=='UNOBSERVED_AFTER_DATA_END' for o in future),'CENSORED_NEXT_ORDER');need(a['metrics']['complete_account_metrics'] is None,'CENSORED_NO_COMPLETE_METRICS')
 data,plan,digest=ctx.make('Q0',start,ctx.validationDates[-1]);a=runtime.execute(data,plan,digest);a['metrics']=runtime.metrics.risk(a);need(enc(a)==enc(ctx.baseline),'ACCEPTED_Q0_BYTE_PARITY');runtime.prove(data,plan,a)
 bad=copy.deepcopy(data);bad['bars']['QQQ'][0]['open']='1';b=runtime.execute(bad,plan,sha(enc({'data':bad,'plan':plan})));need(b['status']=='BLOCKED_INPUTS','SOURCE_RECIPE_TAMPER_ACCEPTED')
 result={'state':'PASSED','originalTaskMinimums':reports,'acceptedQ0AccountSHA256':sha(enc(a)),'sourceRecipeTamperRejected':True,'newHTTP':0,'nextSessionDateMetadataOnly':ctx.nextMetadata,'remainingFullTasks':7813};write(ROOT/'minimum-receipt.json',result);print(json.dumps(result),flush=True)

def project(record):
 """Reuse accepted complete-account projection, explicitly wrap partial observations."""
 if not hasattr(project,'legacy'):
  spec=importlib.util.spec_from_file_location('_accepted_six_projection','/repo/backend/scripts/research/qqq-research/six_chart/research.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);project.legacy=module.project
 a=record['account']
 if a['status']!='CENSORED':return project.legacy(record)
 from decimal import Decimal
 changed=copy.deepcopy(record);m=changed['account']['metrics'];peak=Decimal(a['capital']);worst=Decimal(0)
 for r in a['daily']:
  nav=Decimal(r['total_nav']);peak=max(peak,nav);worst=min(worst,nav/peak-1)
 m.update(mdd=str(worst),final_total_nav=a['daily'][-1]['total_nav'])
 result=project.legacy(changed);result['observedMetrics']={'observed_mdd':str(worst),'observed_total_nav':a['daily'][-1]['total_nav'],'observed_return':result['points'][-1]['cumulativeReturn']};result['metrics']=a['metrics'];result['completeHoldingPeriod']=False;return result

def execution_key(ctx,c,entry,end):
 return sha(enc({'config':c,'entry':entry,'end':end,'observedEnd':'2025-12-31' if end is None else end,'input':ctx.rhash,'model':'P0_5000_5bps'}))

def full(ctx,runtime):
 out=ROOT/'result';rawdir=out/'raw';rawdir.mkdir(parents=True);(out/'accounts').mkdir();cache={};tasks=[];started=time.monotonic();canonical=[]
 write(out/'profiles.json',[{**p,'status':'ACTIVATED_BY_CURRENT_GOAL','sourceChain':'ACCEPTED_SINGLE_MAIN_CHAIN','researchR':True,'formalF':False} for p in ctx.profiles])
 for i,t in enumerate(ctx.tasks):
  c,entry,end=t['config'],t['actualEntry'],t['actualEnd'];key=execution_key(ctx,c,entry,end);alias=key in cache
  if not alias:
   if c=='Q0' and entry==ctx.validationDates[0] and end==ctx.validationDates[-1]:
    data,plan,digest=ctx.make(c,entry,end);a=copy.deepcopy(ctx.baseline);proof=runtime.prove(data,plan,a);record={'schema':'qqq.fixed.account.v1','economicKey':key,'inputRecipeSHA256':digest,'plan':plan,'account':a,'proof':proof};b=gzip.compress(enc(record),mtime=0);(rawdir/(key+'.json.gz')).write_bytes(b);meta={'key':key,'config':c,'entry':entry,'end':end,'status':a['status'],'path':key+'.json.gz','sha256':sha(b),'accountSHA256':sha(enc(a)),'recipeSHA256':digest,'dailyRows':len(a['daily']),'acceptedBaselineReused':True}
   else:
    data,plan,a,proof,meta=case(ctx,runtime,c,entry,end,rawdir);record={'schema':'qqq.fixed.account.v1','economicKey':key,'inputRecipeSHA256':meta['recipeSHA256'],'plan':plan,'account':a,'proof':proof};meta.pop('seconds')
   need(meta['key']==key,'CANONICAL_ID');projected=project(record);b=gzip.compress(enc(projected),mtime=0);path='accounts/'+key+'.json.gz';(out/path).write_bytes(b)
   light={k:v for k,v in projected['metrics'].items() if k!='drawdown_episodes'};meta.update(projectedPath=path,projectedSHA256=sha(b),metrics=light,observedMetrics=projected.get('observedMetrics'),completeHoldingPeriod=a['status'] in ('COMPLETE','NO_TRADE'));cache[key]=meta;canonical.append(meta)
   with (out/'canonical-index.jsonl').open('ab') as f:f.write(enc(meta))
   if len(cache)%25==0:print(json.dumps({'phase':'ACCOUNTS_PROVED','canonical':len(cache),'tasks':i+1,'seconds':round(time.monotonic()-started,1)}),flush=True)
  meta=cache[key];row={**t,'taskId':'FV618.'+str(i+1).zfill(5),'executionStatus':meta['status'],'inputGate':'615_ACCEPTED_RESEARCH_R','sourceChain':'ACCEPTED_SINGLE_MAIN_CHAIN','key':key,'alias':alias,'completeHoldingPeriod':meta['completeHoldingPeriod'],'projectedPath':meta['projectedPath'],'metrics':meta['metrics'],'kind':'CONTINUOUS_2016_2025' if t.get('kind')=='CONTINUOUS_2016_2025' else 'MONTHLY_TO_END' if t.get('months')=='END' else 'MONTHLY_HORIZON'};tasks.append(row)
  with (out/'task-index.jsonl').open('ab') as f:f.write(enc(row))
 need(len(tasks)==7813,'FULL_ORIGINAL_TASK_DENOMINATOR');counts=dict(Counter(r['executionStatus'] for r in tasks));complete=[r for r in tasks if r['completeHoldingPeriod']];need(all((r['actualEnd'] is not None)==r['completeHoldingPeriod'] for r in tasks),'CENSORED_NOT_COMPLETE');result={'schema':'qqq.fixed.validation.index.v1','stage':'QQQ-FIXED-VALIDATION-618','taskRecords':len(tasks),'canonicalAccounts':len(cache),'aliases':sum(r['alias'] for r in tasks),'statusCounts':counts,'completeTaskReferences':len(complete),'profileDefinitions':13,'previousQ0SlotPreserved':True,'additionalProfileActivations':12,'inputManifestSHA256':'e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6','inputReceiptSHA256':ctx.rhash,'validationStart':ctx.validationDates[0],'validationEnd':ctx.validationDates[-1],'dataStart':ctx.historyDates[0],'calendarOnlyNextSession':ctx.nextMetadata,'formalF':False,'newHTTP':0,'feesUSD':0};write(out/'index.json',result);print(json.dumps({'phase':'FIXED_FULL_PASSED',**result}),flush=True)

def main():
 m=authority();write(ROOT/'stage-at-start.json',m)
 for n in m['sourceIdentities']:
  dest=ROOT/'source-snapshot'/n;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(Path('/repo',n).read_bytes())
 folder=unpack();ctx=Context(folder,m);runtime=Runtime(ctx);mode=sys.argv[1]
 if mode=='minimum':minimum(ctx,runtime)
 elif mode=='full':full(ctx,runtime)
 else:raise ValueError('MODE_NOT_IMPLEMENTED')
if __name__=='__main__':
 import traceback
 class Tee:
  def __init__(self,console,file):self.console,self.file=console,file
  def write(self,text):self.console.write(text);self.file.write(text);return len(text)
  def flush(self):self.console.flush();self.file.flush()
 originalOut,originalErr=sys.stdout,sys.stderr;exitCode=0
 with (ROOT/'stdout.log').open('x',buffering=1) as stdout,(ROOT/'stderr.log').open('x',buffering=1) as stderr:
  sys.stdout,sys.stderr=Tee(originalOut,stdout),Tee(originalErr,stderr)
  try:main()
  except BaseException as ex:
   write(ROOT/'failure.json',{'state':'FAILED','errorType':type(ex).__name__,'reason':str(ex)[:180]});traceback.print_exc();exitCode=1
  finally:sys.stdout.flush();sys.stderr.flush();sys.stdout,sys.stderr=originalOut,originalErr
 if exitCode:raise SystemExit(exitCode)
