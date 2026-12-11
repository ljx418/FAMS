"""676 finite entry-path description. Reuse accepted money, new policy only."""
import sys, os, json, hashlib, gzip, calendar, bisect, copy, math, statistics, traceback
from pathlib import Path
from decimal import Decimal as D
from fractions import Fraction as F
from datetime import date

BASE=Path('/repo/backend/scripts/research/qqq-research')
sys.path.insert(0,str(BASE/'fixed_validation'))
from context import Context,unpack,need,enc,sha
sys.path.insert(0,str(BASE/'real_research'))
from adapter import Runtime
OUT=Path('/work'); ARMS=('E0','E1','E2','E3')

def write(n,v):
 p=OUT/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(enc(v))

def anniversary(s,n):
 y,m,d=map(int,s.split('-'));v=y*12+m-1+n;y,m=divmod(v,12);m+=1
 return date(y,m,min(d,calendar.monthrange(y,m)[1])).isoformat()

class Features:
 def __init__(self,ctx):
  self.ds=ctx.historyDates;self.pos={d:i for i,d in enumerate(self.ds)}
  self.closes=[D(ctx.priceIndex['QQQ'][d]['close']) for d in self.ds]
  self.sma={d:sum(self.closes[i-199:i+1],D(0))/200 for i,d in enumerate(self.ds) if i>=199}
 def group(self,entry):
  i=self.pos[entry]-1;need(i>=251,'GROUP_WARMUP')
  dd=1-self.closes[i]/max(self.closes[i-251:i+1])
  return ('LT10' if dd<D('.1') else '10_TO_20' if dd<D('.2') else 'GE20'),str(dd)

class EntryPolicy:
 def __init__(self,arm,entry,ft):
  self.arm,self.entry,self.ft=arm,entry,ft;self.state={'done':False,'forced':False,'buyDates':[]}
  self.ei=ft.pos[entry];self.deadline=ft.ds[self.ei+62];self.anchor=ft.closes[self.ei-1]
  self.dca=[ft.ds[bisect.bisect_left(ft.ds,anniversary(entry,n))] for n in range(4)]
 def action(self,day,initial=False):
  if self.state['done']:return []
  nxt=self.entry if initial else self.ft.ds[self.ft.pos[day]+1]
  if self.arm=='E0':go=initial
  elif self.arm=='E1':go=nxt in self.dca
  else:
   i=self.ft.pos[day];v=self.ft.closes[i]
   trigger=v<=self.anchor*D('.95') if self.arm=='E2' else v>self.ft.sma[day]
   go=trigger or nxt>=self.deadline
   if go:self.state['forced']=not trigger
  if not go:return []
  self.state['buyDates'].append(nxt)
  self.state['done']=self.arm!='E1' or nxt==self.dca[-1]
  return [{'type':'BUY_BUDGET','tag':'ENTRY' if self.arm=='E0' else self.arm+'_ENTRY','fraction':'.25' if self.arm=='E1' else '1'}]
 def initialize(self,history,capital,factor,qty,average):
  day=self.ft.ds[self.ei-1];return self.action(day,True),None if self.arm=='E0' else day
 def decide(self,history,qty,average,factor,initial=False):return self.action(history[-1][0])

class EntryRuntime(Runtime):
 def validate(self,data,plan):
  need(self.expected==sha(enc({'data':data,'plan':plan}))==self.recipe,'RECIPE_ID')
  need(data.get('RReceiptSHA256')==self.ctx.rhash and data.get('synthetic') is False and data['paymentModel']=='P0','INPUT_SCOPE')
  need(plan['config'] in ARMS and plan['fee']=='.0005' and plan['capital']=='5000','PLAN_SCOPE')
 def setup(self,ft):
  self.ledger.CONFIGS=list(self.ledger.CONFIGS)+list(ARMS)
  self.ledger.Policy=lambda arm:EntryPolicy(arm,self.activeEntry,ft)
 def run(self,data,plan):
  self.activeEntry=plan['entry'];self.recipe=sha(enc({'data':data,'plan':plan}))
  a=self.execute(data,plan,self.recipe);need(a['status']=='COMPLETE','ACCOUNT:'+str(a.get('reason')))
  a['metrics']=self.metrics.risk(a)
  return a

def observed_orders(ft,arm,entry,end):
 """Separate rational/date observer; no EntryPolicy use."""
 ds=ft.ds;i=ds.index(entry);limit=ds.index(end);prev=i-1
 closes={d:F(str(v)) for d,v in zip(ds,ft.closes)}
 if arm=='E0':return [(entry,None,'1')],False
 if arm=='E1':
  scheduled=[]
  y,m,day=map(int,entry.split('-'))
  for k in range(4):
   yy=y+(m-1+k)//12;mm=(m-1+k)%12+1;target=date(yy,mm,min(day,calendar.monthrange(yy,mm)[1])).isoformat()
   actual=next(d for d in ds[i:] if d>=target)
   if actual<=end:scheduled.append((actual,ds[ds.index(actual)-1],'.25'))
  return scheduled,False
 deadline=i+62
 for j in range(prev,min(deadline,limit)):
  d=ds[j]
  signal=closes[d]<=closes[ds[prev]]*F(95,100) if arm=='E2' else closes[d]>sum((closes[t] for t in ds[j-199:j+1]),F(0))/200
  if signal or j+1==deadline:return [(ds[j+1],d,'1')],not signal
 raise ValueError('MISSING_ENTRY')

def prove(ft,rt,data,plan,a):
 rt.oracle.ledger(data,plan,a);rt.oracle.risk(a)
 expected,forced=observed_orders(ft,plan['config'],plan['entry'],plan['end'])
 actual=[(o['session'],o['decision_date'],o['legs'][0]['fraction']) for o in a['orders'] if not o['terminal']]
 need(actual==expected,'INDEPENDENT_ENTRY_ORDERS')
 need(a['terminal_state']['forced']==forced,'FORCED_ENTRY_STATE')
 return {'fractionLedger':True,'metricsObserver':True,'independentPolicy':True,'forced':forced}

def controls(ctx,ft,rt,first):
 data,p,_=ctx.make('Q0',first['actualEntry'],first['actualEnd']);p={**p,'config':'E3'}
 a=rt.run(data,p);prove(ft,rt,data,p,a)
 bad=copy.deepcopy(a);buy=next(f for f in bad['fills'] if f['side']=='BUY');order=next(o for o in bad['orders'] if o['id']==buy['order_id']);order['decision_phase']='CLOSE';order['decision_date']=buy['date']
 try:rt.oracle.ledger(data,p,bad);raise AssertionError('SAME_BAR_ACCEPTED')
 except ValueError:pass
 altered=copy.deepcopy(data);cutoff=a['daily'][min(20,len(a['daily'])-2)]['date']
 for b in altered['bars']['QQQ']:
  if b['date']>cutoff:b['close']=str(D(b['close'])*D('1.7'))
 changed=copy.copy(ft);changed.closes=list(ft.closes)
 for i,d in enumerate(ft.ds):
  if d>cutoff:changed.closes[i]*=D('1.7')
 changed.sma={d:sum(changed.closes[i-199:i+1],D(0))/200 for i,d in enumerate(changed.ds) if i>=199}
 rt.setup(changed);b=rt.run(altered,p);rt.setup(ft)
 past=lambda x:[o for o in x['orders'] if not o['terminal'] and o['decision_date'] is not None and o['decision_date']<=cutoff]
 need(enc(past(a))==enc(past(b)),'FUTURE_MUTATION_CHANGED_PAST_ORDERS')
 need(anniversary('2020-01-31',1)=='2020-02-29' and anniversary('2021-01-31',1)=='2021-02-28','MONTH_CLAMP')
 weekend=next(d for d in ft.ds if d>='2020-02-29');need(weekend=='2020-03-02','WEEKEND_SHIFT')
 fake=copy.copy(ft);fake.closes=[D(100) for _ in ft.ds];fake.sma={d:D(200) for d in ft.sma};entry=first['actualEntry'];i=fake.pos[entry]
 for arm in ('E2','E3'):
  pol=EntryPolicy(arm,entry,fake);initial,_=pol.initialize([],D(5000),D(1),0,D(0));need(not initial,'FALSE_INITIAL_TRIGGER')
  for j in range(i,i+61):need(not pol.action(fake.ds[j]),'EARLY_DEADLINE')
  need(bool(pol.action(fake.ds[i+61])) and pol.state['buyDates']==[fake.ds[i+62]] and pol.state['forced'],'DEADLINE_63')
 fake.sma={d:D(90) for d in ft.sma};pol=EntryPolicy('E3',entry,fake);ins,decision=pol.initialize([],D(5000),D(1),0,D(0));need(ins and decision<entry,'INITIAL_ABOVE_SMA')
 rt.expected='x';rt.recipe='x'
 try:rt.validate(data,p);raise AssertionError('BAD_RECIPE_ACCEPTED')
 except ValueError:pass
 write('controls.json',{'state':'PASSED','sameBarRejected':True,'futureMutationInvariant':True,'monthClampAndWeekend':True,'deadline63Forced':True,'initialAboveSMA':True,'badRecipeRejected':True,'allAccountsFractionAndDividendProofRequired':True})

def aggregate(rows):
 out=[]
 for months in (12,24,36):
  for group in ('ALL','LT10','10_TO_20','GE20'):
   cohort=[r for r in rows if r['months']==months and (group=='ALL' or r['group']==group)]
   baseline={r['entry']:r for r in cohort if r['arm']=='E0'}
   for arm in ARMS:
    rr=[r for r in cohort if r['arm']==arm];n=len(rr)
    if not n:out.append({'months':months,'group':group,'arm':arm,'n':0});continue
    med=lambda key:statistics.median(float(r[key]) for r in rr)
    diffs=[float(r['cagr'])-float(baseline[r['entry']]['cagr']) for r in rr]
    wealth=[float(r['nav'])-float(baseline[r['entry']]['nav']) for r in rr]
    out.append({'months':months,'group':group,'arm':arm,'n':n,'medianCAGR':med('cagr'),'medianMDD':med('mdd'),'worstMDD':min(float(r['mdd']) for r in rr),'lossFraction':sum(float(r['nav'])<5000 for r in rr)/n,'medianDeltaCAGR':statistics.median(diffs),'deltaCAGR_Q25':sorted(diffs)[math.ceil(.25*n)-1],'medianDeltaWealthUSD':statistics.median(wealth),'beatImmediateFraction':sum(v>1e-6 for v in wealth)/n,'tieImmediateFraction':sum(abs(v)<=1e-6 for v in wealth)/n,'medianFirstBuyWaitSessions':med('waitSessions'),'forcedFraction':sum(r['forced'] for r in rr)/n})
 return out

def main():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','SANDBOX')
 m=json.loads(Path('/repo/docs/audits/qqq-research/677_FIRST_ENTRY_ATTEMPT_LEDGER.json').read_bytes());need(m['state']=='C0_IMPLEMENTING' and m['C0Used']==1 and m['owner']=='root' and not m['halted429'],'AUTHORITY')
 need(sha(Path('/repo/docs/audits/qqq-research/676_FIRST_ENTRY_TIMING_CONTRACT.md').read_bytes())==m['contractSHA256'],'CONTRACT_HASH')
 for n,v in m['sourceIdentities'].items():
  b=Path('/repo',n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'SOURCE_HASH:'+n)
 write('stage-at-start.json',m);folder=unpack();old=json.loads(Path('/repo/docs/audits/qqq-research/621_FIXED_VALIDATION_ATTEMPT_LEDGER.json').read_bytes());ctx=Context(folder,old);ft=Features(ctx)
 # Original core remains unchanged; check accepted continuous baseline before new policy injection.
 rt=Runtime(ctx);data,plan,_=ctx.make('Q0',ctx.validationDates[0],ctx.validationDates[-1]);digest=sha(enc({'data':data,'plan':plan}));a=rt.execute(data,plan,digest);a['metrics']=rt.metrics.risk(a);need(enc(a)==enc(ctx.baseline),'Q0_ACCEPTED_PARITY')
 rt=EntryRuntime(ctx);rt.setup(ft)
 tasks=[t for t in ctx.tasks if t['config']=='Q0' and t['months'] in (12,24,36)]
 complete=[t for t in tasks if t['actualEnd'] is not None];need([sum(t['months']==n for t in complete) for n in (12,24,36)]==[108,96,84],'DENOMINATOR')
 controls(ctx,ft,rt,complete[0]);rows=[];(OUT/'accounts').mkdir()
 for ti,t in enumerate(complete):
  data,base,_=ctx.make('Q0',t['actualEntry'],t['actualEnd']);group,dd=ft.group(t['actualEntry'])
  for arm in ARMS:
   p={**base,'config':arm};a=rt.run(data,p);proof=prove(ft,rt,data,p,a);key=sha(enc({'arm':arm,'entry':p['entry'],'end':p['end'],'recipe':rt.recipe}));raw=enc({'plan':p,'account':a,'proof':proof,'inputRecipeSHA256':rt.recipe});path='accounts/'+key+'.json.gz';(OUT/path).write_bytes(gzip.compress(raw,mtime=0))
   first=next(f for f in a['fills'] if f['side']=='BUY');metrics=a['metrics'];row={'key':key,'arm':arm,'entry':p['entry'],'end':p['end'],'months':t['months'],'group':group,'priorDrawdown':dd,'nav':metrics['final_total_nav'],'cagr':metrics['cagr'],'mdd':metrics['mdd'],'waitSessions':ft.pos[first['date']]-ft.pos[p['entry']],'firstBuy':first['date'],'forced':proof['forced'],'path':path,'sha256':sha((OUT/path).read_bytes())};rows.append(row)
   with (OUT/'trials.jsonl').open('ab') as f:f.write((json.dumps({**row,'state':'PROVED','priorTrialsPreserved':True},sort_keys=True)+'\n').encode())
  if ti==0:write('minimum-receipt.json',{'state':'PASSED','accounts':rows.copy(),'acceptedQ0ContinuousParity':True});print('MINIMUM_PASSED',flush=True)
  if (ti+1)%12==0:print(json.dumps({'completeCohorts':ti+1,'accountsProved':len(rows)}),flush=True)
 write('account-index.json',rows);write('summary.json',{'stage':m['stage'],'scope':'DESCRIPTIVE_EXPOSED_HISTORY_ONLY','economicPromotion':False,'sourceInputSHA256':m['inputManifestSHA256'],'accountCount':len(rows),'completeCohorts':len(complete),'censoredCohortsNotExecuted':len(tasks)-len(complete),'table':aggregate(rows),'feesUSD':0,'networkRequests':0})
 files={str(p.relative_to(OUT)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(OUT.rglob('*')) if p.is_file() and '.sandbox-root' not in p.parts and p.name not in ('stdout.log','stderr.log')}
 write('result-manifest.json',{'files':files});print('FULL_DESCRIPTIVE_COMPLETE',flush=True)

if __name__=='__main__':
 originalOut,originalErr=sys.stdout,sys.stderr
 with (OUT/'stdout.log').open('x',buffering=1) as so,(OUT/'stderr.log').open('x',buffering=1) as se:
  class Tee:
   def __init__(self,c,f):self.c,self.f=c,f
   def write(self,s):self.c.write(s);self.f.write(s);return len(s)
   def flush(self):self.c.flush();self.f.flush()
  sys.stdout=Tee(sys.stdout,so);sys.stderr=Tee(sys.stderr,se)
  try:main()
  except BaseException as e:write('failure.json',{'type':type(e).__name__,'error':str(e)});traceback.print_exc();raise
  finally:sys.stdout.flush();sys.stderr.flush();sys.stdout,sys.stderr=originalOut,originalErr
