"""Fixed-policy extended cohorts; accepted producer/oracle reused, never called on host."""
import os,sys,json,gzip,hashlib,bisect,calendar,copy,time
from pathlib import Path
from datetime import date
from decimal import Decimal
OLD=Path('/repo/backend/scripts/research/qqq-research/real_research');sys.path.insert(0,str(OLD))
from intake import Context,CONFIGS,enc,sha,need
from adapter import Runtime
import runner as accepted_runner

ROOT=Path(os.environ.get('SIX_ROOT','/work'));OUT=Path(os.environ.get('SIX_OUTPUT',str(ROOT/'six-result')));NAMES={'QQQ':'QQQ（纳斯达克100指数ETF）','SPY':'SPY（标普500指数ETF）'}
def write(p,b):
 p=Path(p);p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('xb') as f:f.write(b)
def append(p,row):
 p=Path(p);p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('ab') as f:f.write(enc(row))
def load(p):return json.loads(Path(p).read_bytes())
def project(record):
 a=record['account'];capital=Decimal(a['capital']);peak=capital;points=[];symbol=a['symbol']
 def point(r,initial=False):
  nonlocal peak
  nav=capital if initial else Decimal(r['total_nav']);cash=capital if initial else Decimal(r['cash']);sec=Decimal(0) if initial else Decimal(r['securities']);recv=Decimal(0) if initial else Decimal(r['receivable']);shares=0 if initial else r['shares']
  need(abs(cash+sec+recv-nav)<=Decimal('.00000002'),'PROJECT_NAV_COMPONENTS');peak=max(peak,nav)
  weight=lambda v:float(v/nav) if nav else None
  holdings=[] if not symbol or not shares else [{'symbol':symbol,'name':NAMES[symbol],'shares':shares,'price':r['close'],'value':str(sec),'weight':weight(sec)}]
  return {'date':a['plan']['entry'] if initial else r['date'],'phase':'INITIAL_CASH' if initial else 'CLOSE','nav':str(nav),'cash':str(cash),'securities':str(sec),'receivable':str(recv),'cumulativeReturn':float(nav/capital-1),'drawdown':float(nav/peak-1),'equityWeight':weight(sec),'cashWeight':weight(cash),'receivableWeight':weight(recv),'holdings':holdings}
 points.append(point({},True));points.extend(point(r) for r in a['daily'])
 episodes=a['metrics']['drawdown_episodes'];m={**a['metrics'],'net_profit_usd':str(Decimal(a['metrics']['final_total_nav'])-capital),'max_observed_underwater_sessions':max((e['observed_underwater_sessions'] for e in episodes),default=0),'max_observed_underwater_calendar_days':max((e['observed_underwater_calendar_days'] for e in episodes),default=0),'unrecovered_episodes':sum(e['right_censored'] for e in episodes)}
 need(abs(min(p['drawdown'] for p in points)-float(m['mdd']))<1e-9,'PROJECT_MDD_EQUALS_CORE')
 return {'schema':'qqq.six.account.v1','key':record['economicKey'],'config':a['config'],'capital':str(capital),'currency':'USD','entry':a['plan']['entry'],'end':a['plan']['end'],'months':a['plan']['months'],'status':a['status'],'metrics':m,'points':points,'orders':a['orders'],'fills':a['fills'],'signals':a['signals'],'events':a['events'],'proof':record['proof'],'paymentModel':'P0','chain':'A','nameMap':NAMES}

class Research:
 def __init__(self):
  need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','SANDBOX_REQUIRED')
  self.legacy=load('/repo/docs/audits/qqq-research/475_REAL_RESEARCH_INPUTS_PROFILES_ATTEMPT_LEDGER.json');self.stage=load('/repo/docs/audits/qqq-research/505_TEN_YEAR_SIX_CHART_ATTEMPT_LEDGER.json')
  need(self.stage['stageId']=='QQQ-TEN-YEAR-SIX-CHART' and self.stage['owner']=='root' and len(self.stage['profiles'])==13,'STAGE_PROFILE_CONTRACT')
  receipt=load('/repo/docs/audits/qqq-research/481_REAL_CONDITIONAL_RESEARCH_ACCEPTANCE.json')
  for item in receipt['finalSources']:
   p=Path('/repo/'+item['path'].split('/financial-asset-manager/')[1]);b=p.read_bytes();need(len(b)==item['bytes'] and sha(b)==item['sha256'],'LEGACY_SOURCE_DRIFT')
  raws={name:(ROOT/'inputs'/name).read_bytes() for name in self.legacy['inputs']};self.ctx=Context(raws,self.legacy)
  self.ctx.ledger=copy.deepcopy(self.legacy);self.ctx.ledger['profiles']+=self.stage['profiles'];self.runtime=Runtime(self.ctx)
  self.source_manifest=load(ROOT/'old-result/manifest.json');need(sha((ROOT/'old-result/manifest.json').read_bytes())=='57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e','OLD_RESULT_IDENTITY')
  self.taskrows=[json.loads(x) for x in (ROOT/'old-result/task-index.jsonl').read_bytes().splitlines()];self.old={(t['config'],t['start'],t['end']):t for t in self.taskrows if t['chain']=='A' and t['paymentModel']=='P0' and t['blob']}
  OUT.mkdir(exist_ok=True);self.started=time.monotonic()
 def plan(self,c,requested,months=None,end=None):
  need(c in CONFIGS and '2003-09-10'<=requested<='2015-12-31','REQUEST_SCOPE');date.fromisoformat(requested)
  i=bisect.bisect_left(self.ctx.ds,requested)
  if i==len(self.ctx.ds):return {'config':c,'requested':requested,'entry':None,'end':None,'months':months,'status':'CENSORED','reason':'ENTRY_OUTSIDE_DATA'}
  entry=self.ctx.ds[i];target=end
  if months:
   d=date.fromisoformat(entry);year=d.year+(d.month-1+months)//12;month=(d.month-1+months)%12+1;target=date(year,month,min(d.day,calendar.monthrange(year,month)[1])).isoformat()
  target=target or '2015-12-31';basic={'config':c,'requested':requested,'entry':entry,'targetEnd':target,'end':None,'months':months}
  if target>'2015-12-31':return {**basic,'status':'CENSORED','reason':'INCOMPLETE_HOLDING_PERIOD'}
  final=self.ctx.ds[bisect.bisect_right(self.ctx.ds,target)-1];basic['end']=final
  if c in ('S0','S1','S2'):return {**basic,'status':'BLOCKED','reason':'1999_CAUSAL_H_HISTORY_NOT_QUALIFIED'}
  warm=None
  if c in ('Q1','Q2','Q3'):
   prior=[d for d in self.ctx.monthends if d<entry];last=max(prior) if prior else None
   if last is None or self.ctx.position[last]<199:return {**basic,'status':'BLOCKED','reason':'SMA200_WARMUP'}
   warm=self.ctx.ds[self.ctx.position[last]-199]
  lo=warm or entry
  if lo<'2003-09-10':return {**basic,'status':'BLOCKED','reason':'CONDITIONAL_R_WARMUP_COVERAGE'}
  return {**basic,'status':'READY','warmup':warm}
 def account(self,c,requested,months=None,end=None,kind='REGISTERED'):
  p=self.plan(c,requested,months,end);row={**p,'kind':kind,'key':None}
  if p['status']!='READY':return row
  old=self.old.get((c,p['entry'],p['end']))
  if old:
   raw=(ROOT/'old-result'/old['blob']).read_bytes();meta=self.source_manifest['files'][old['blob']];need(len(raw)==meta['bytes'] and sha(raw)==meta['sha256'],'OLD_ACCOUNT_IDENTITY');record=json.loads(gzip.decompress(raw));row['source']='ACCEPTED_481_REUSED'
  else:
   prof=next(x for x in self.stage['profiles'] if x['config']==c);pid='SIX:'+c+':'+p['entry']+':'+p['end']
   self.ctx.planmap[pid]={'id':pid,'chain':'A','config':c,'start':p['entry'],'end':p['end'],'months':months,'state':'COMPLETE_DATA_DEPENDENCIES_ONLY','warmup':{'start':p['warmup']}}
   task={'id':prof['id']+'::'+pid,'profile':prof['id'],'originalPlan':pid,**{k:prof[k] for k in ('chain','config','paymentModel','role')}}
   data,plan=self.ctx.make(task);key=__import__('verify').recipe(self.ctx,data,plan,task);cached=OUT/'raw'/ (key+'.json.gz')
   if cached.exists():record=json.loads(gzip.decompress(cached.read_bytes()))
   else:
    append(ROOT/'six-trials.jsonl',{'profile':prof['id'],'config':c,'entry':p['entry'],'end':p['end'],'months':months,'kind':kind,'key':key,'state':'STARTED_NO_REFUND'})
    record=accepted_runner.execute(self.ctx,self.runtime,data,plan,task);write(cached,accepted_runner.packed(record));append(ROOT/'six-trials.jsonl',{'key':key,'state':'COMPLETE','days':len(record['account']['daily'])})
   row['source']='RD3_FIXED_POLICY_REAL_CASH_REPLAY'
  projected=project(record);key=record['economicKey'];path=OUT/'accounts'/(key+'.json.gz')
  if not path.exists():write(path,gzip.compress(enc(projected),mtime=0))
  row.update(key=key,status=projected['status'],metrics=projected['metrics'],path='accounts/'+key+'.json.gz');return row
 def build(self,minimum=False):
  records=[];configs=['Q0'] if minimum else CONFIGS
  for c in configs:
   row=self.account(c,'2004-07-01',120,kind='PRIMARY_TEN_YEAR');records.append(row);print(json.dumps({'phase':'PRIMARY','config':c,'status':row['status'],'key':row['key']}),flush=True)
  if not minimum:
   # Reuse original independent month-start accounts and all original blocked/censored denominators.
   for t in self.taskrows:
    if t['chain']=='A' and t['paymentModel']=='P0':
     if t['blob']:
      raw=(ROOT/'old-result'/t['blob']).read_bytes();meta=self.source_manifest['files'][t['blob']];need(len(raw)==meta['bytes'] and sha(raw)==meta['sha256'],'LEGACY_REUSE_HASH');record=json.loads(gzip.decompress(raw));projected=project(record);key=record['economicKey'];path=OUT/'accounts'/(key+'.json.gz')
      if not path.exists():write(path,gzip.compress(enc(projected),mtime=0))
      records.append({'config':t['config'],'requested':t['start'],'entry':t['start'],'end':t['end'],'months':t['months'],'status':projected['status'],'key':key,'kind':'LEGACY_MONTHLY','metrics':projected['metrics'],'path':'accounts/'+key+'.json.gz','source':'ACCEPTED_481_REUSED'})
     else:records.append({'config':t['config'],'requested':t['start'],'entry':t['start'],'end':t['end'],'months':t['months'],'status':t['status'],'reason':t['reason'],'key':None,'kind':'LEGACY_MONTHLY'})
   entries=sorted({d for d in self.ctx.ds if '2004-07-01'<=d<='2005-12-31' and (self.ctx.position[d]==0 or self.ctx.ds[self.ctx.position[d]-1][:7]!=d[:7])})
   annual=['2004-07-01']+[min(d for d in self.ctx.ds if d.startswith(str(y))) for y in range(2005,2016)]
   for kind,starts,horizon in [('TEN_YEAR_MONTHLY',entries,120),('ANNUAL_TO_END',annual,None)]:
    for entry in starts:
     for c in CONFIGS:records.append(self.account(c,entry,horizon,kind=kind))
     print(json.dumps({'phase':kind,'entry':entry,'records':len(records),'seconds':round(time.monotonic()-self.started,1)}),flush=True)
  write(OUT/('minimum-index.json' if minimum else 'index.json'),enc({'schema':'qqq.six.index.v1','primaryEntry':'2004-07-01','primaryEnd':'2014-07-01','capital':'5000','currency':'USD','profiles':self.stage['profiles'],'records':records,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'conclusion':'CONDITIONAL_DESCRIPTIVE_NOT_INDEPENDENT_VALIDATION','assumptions':__import__('intake').ASSUMPTIONS,'dataRange':['2003-09-10','2015-12-31']}))
  return records
if __name__=='__main__':
 r=Research();r.build('--minimum' in sys.argv)
