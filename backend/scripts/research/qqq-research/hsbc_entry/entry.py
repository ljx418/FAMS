"""Single fixed 685 candidate: minimum, complete net accounts, rational observation."""
import os,sys,json,copy,gzip,hashlib,traceback,tarfile,re,statistics
from pathlib import Path
from datetime import date,timedelta
from decimal import Decimal as D
HERE=Path('/repo/backend/scripts/research/qqq-research/hsbc_entry');sys.path.insert(0,str(HERE))
from fee_runtime import NetRuntime
from costs import Costs,PROFILES,ANCHOR,text
from oracle import observe
from run import Context,Features,EntryRuntime,enc,sha,need,aggregate
OUT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research')
def write(n,v):
 p=OUT/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(enc(v))
def load_context():
 sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation');from context import unpack
 folder=unpack();old=json.loads((DOC/'621_FIXED_VALIDATION_ATTEMPT_LEDGER.json').read_bytes());return Context(folder,old)
def plan_for(ctx,t,arm,profile):
 data,p,_=ctx.make('Q0',t['actualEntry'],t['actualEnd']);p.update(config=arm,cost_profile=profile,fee_clock_anchor='2026-11-23');return data,p
def controls(ctx,ft,rt,t):
 p={'entry':t['actualEntry'],'end':t['actualEnd'],'cost_profile':'STANDARD18'};cost=Costs(p,ctx.ds)
 need(cost.charges(p['entry'],D(5000),1000,'BUY')['commission']==18 and cost.charges(p['entry'],D(5000),1001,'BUY')['commission']==D('18.02'),'1000_SHARE_BOUNDARY')
 need(all(not any(cost.charges(p['entry'],D(0),0,side).values()) for side in ('BUY','SELL')),'ZERO_QUANTITY_COST')
 p2={**p,'cost_profile':'TTC_REGULAR'};regular=Costs(p2,ctx.ds)
 need(regular.charges(p['entry'],D(3999),10,'BUY')['commission']==10 and regular.charges(p['entry'],D(4100),10,'BUY')['commission']==D('10.25'),'MINIMUM_FEE')
 promo=Costs({**p,'cost_profile':'TTC_SELECTED'},ctx.ds);actual=lambda v:(date.fromisoformat(p['entry'])+(date.fromisoformat(v)-ANCHOR)).isoformat()
 need(promo.charges(actual('2027-02-28'),D(5000),10,'BUY')['commission']==9 and promo.charges(actual('2027-03-01'),D(5000),10,'BUY')['commission']==D('12.50'),'PROMO_EXPIRES')
 need(cost.charges(actual('2026-12-31'),D(5000),10,'SELL')['taf']==0 and cost.charges(actual('2027-01-01'),D(5000),10,'SELL')['taf']==D('.01'),'TAF_RESTART')
 held=Costs(p,ctx.ds);before=held.reserve();r=held.maintenance(actual('2027-01-31'),1);need(r and D(r['amount'])==5 and held.reserve()==before-5,'CUSTODY_SINGLE_DEBIT_RESERVE_RELEASE')
 held.traded.add('2027-02');r=held.maintenance(actual('2027-02-28'),1);need(r and D(r['amount'])==0,'TRADE_MONTH_WAIVER')
 funding=Costs(p,ctx.ds,True);funding.pending=[{'fillId':'CONTROL','side':'SELL','tradeDate':p['entry'],'due':ctx.next_session(p['entry']),'amount':D(5000)}]
 need(funding.available(D(5000))==0 and funding.settled(D(5000))==0 and not funding.roll(p['entry']),'UNSETTLED_NOT_SPENDABLE');funding.roll(ctx.next_session(p['entry']));need(funding.available(D(5000))==5000,'SETTLED_SPENDABLE')
 tiny=Costs(p,ctx.ds);need(tiny.max_buy(D(600),D(600),D(600),p['entry'],D('.0005'))==0,'FEE_AND_RESERVE_BEFORE_QUANTITY')
 # Actual accepted core monetary parity, zero-extra-cost precision mode only; no research hypothesis.
 data,base,_=ctx.make('Q0',ctx.validationDates[0],ctx.validationDates[-1]);z={**base,'config':'E0','cost_profile':'STANDARD18','fee_clock_anchor':'2026-11-23'};rt.zero=True;a=rt.run(data,z);observe(ctx,ft,data,z,a,rt.cost_oracle,True);rt.zero=False
 for old,new in zip(ctx.baseline['daily'],a['daily']):need(all(old[k]==new[k] for k in old),'ZERO_FEE_ACCEPTED_DAILY_PARITY')
 need(len(a['daily'])==len(ctx.baseline['daily']) and len(a['fills'])==len(ctx.baseline['fills']),'ZERO_PARITY_DENOMINATOR')
 for old,new in zip(ctx.baseline['fills'],a['fills']):need(all(old[k]==new[k] for k in old),'ZERO_FEE_ACCEPTED_FILL_PARITY')
 data,pn=plan_for(ctx,t,'E1','STANDARD18');a=rt.run(data,pn);observe(ctx,ft,data,pn,a,rt.cost_oracle)
 bad=copy.deepcopy(a);f=next(x for x in bad['fills'] if x['side']=='BUY');o=next(x for x in bad['orders'] if x['id']==f['order_id']);o['decision_date']=f['date']
 try:observe(ctx,ft,data,pn,bad,rt.cost_oracle);raise AssertionError('SAME_BAR_ACCEPTED')
 except ValueError:pass
 bad=copy.deepcopy(a);bad['fills'][0]['commission']='0.00000000'
 try:observe(ctx,ft,data,pn,bad,rt.cost_oracle);raise AssertionError('COMMISSION_TAMPER_ACCEPTED')
 except ValueError:pass
 bad=copy.deepcopy(a);bad['daily'][0]['cash']=str(D(bad['daily'][0]['cash'])-5)
 try:observe(ctx,ft,data,pn,bad,rt.cost_oracle);raise AssertionError('RESERVE_DOUBLE_DEBIT_ACCEPTED')
 except ValueError:pass
 rt.expected='bad';rt.recipe='bad'
 try:rt.validate(data,pn);raise AssertionError('BAD_RECIPE_ACCEPTED')
 except ValueError:pass
 write('controls.json',{'state':'PASSED','acceptedZeroExtraFeeParity':True,'sameBarRejected':True,'commissionTamperRejected':True,'reserveDoubleDebitRejected':True,'badRecipeRejected':True,'minimumAnd1000ShareBoundary':True,'zeroQtyAllFees':True,'promoExpiry':True,'TAFRestart':True,'custodyAndTradeWaiver':True,'unsettledSaleNotSpendable':True,'costsBeforeIntegerSizing':True})

def account(ctx,ft,rt,t,arm,profile,rows,cache):
 data,p=plan_for(ctx,t,arm,profile);key=sha(enc({'plan':p,'input':ctx.rhash,'model':'HSBC_NET_685_v1'}))
 if key in cache:return cache[key]
 with (OUT/'trials.jsonl').open('a') as f:f.write(json.dumps({'key':key,'state':'STARTED_NO_REFUND','profile':profile,'arm':arm,'entry':p['entry'],'end':p['end']})+'\n')
 a=rt.run(data,p);proof=observe(ctx,ft,data,p,a,rt.cost_oracle);group,dd=ft.group(p['entry']);path='accounts/'+key+'.json.gz';raw=enc({'inputRecipeSHA256':rt.recipe,'inputManifestSHA256':'e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6','plan':p,'account':a,'proof':proof});(OUT/path).write_bytes(gzip.compress(raw,mtime=0));m=a['metrics'];buys=[f for f in a['fills'] if f['side']=='BUY'];first=buys[0] if buys else None
 row={'key':key,'arm':arm,'profile':profile,'entry':p['entry'],'end':p['end'],'months':t['months'],'group':group,'priorDrawdown':dd,'nav':m['final_total_nav'],'cagr':m['cagr'],'mdd':m['mdd'],'sharpe':m['sharpe_rf0'],'sortino':m['sortino_mar0'],'maxUnderwaterDays':max((e['observed_underwater_calendar_days'] for e in m['drawdown_episodes']),default=0),'averageEquityWeight':m['mean_equity_exposure'],'commission':a['commission_cost'],'sec':a['sec_cost'],'taf':a['taf_cost'],'custody':a['custody_cost'],'slippage':a['slippage_cost'],'totalCost':a['total_cost'],'initialCustodyReserve':a['initial_custody_reserve'],'buyOrders':len(buys),'sharesBought':sum(f['quantity'] for f in buys),'firstBuy':first['date'] if first else None,'waitSessions':ft.pos[first['date']]-ft.pos[p['entry']] if first else None,'forced':a['terminal_state']['forced'],'path':path,'sha256':sha((OUT/path).read_bytes()),'dailyRows':len(a['daily'])}
 need(first is not None,'REAL_NO_BUY_MUST_BE_EXPLICIT');rows.append(row);cache[key]=row
 with (OUT/'trials.jsonl').open('a') as f:f.write(json.dumps({**row,'state':'PROVED'})+'\n')
 return row
def summary(rows):
 tables=[]
 for profile in PROFILES:
  rr=[r for r in rows if r['profile']==profile]
  for table in aggregate(rr):
   rs=[r for r in rr if r['arm']==table['arm'] and r['months']==table['months'] and (table['group']=='ALL' or r['group']==table['group'])];table['profile']=profile
   if rs:
    for field in ('commission','sec','taf','custody','slippage','totalCost','initialCustodyReserve','maxUnderwaterDays','averageEquityWeight','sharesBought'):
     table['median_'+field]=statistics.median(float(r[field]) for r in rs)
    table['medianSharpe']=statistics.median(float(r['sharpe']) for r in rs if r['sharpe'] is not None)
   tables.append(table)
 return {'stage':'QQQ-HSBC-NET-685','state':'DESCRIPTIVE_NET_TRADING_COST_PRE_PERSONAL_TAX','accountCount':len(rows),'completeCohorts':288,'censoredCohortsNotExecuted':72,'profiles':list(PROFILES),'feeClockAnchor':'2026-11-23','economicPromotion':False,'feesPaidUSD':0,'table':tables}
def main():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1' and not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE_ISOLATION')
 m=json.loads((DOC/'686_HSBC_NET_ATTEMPT_LEDGER.json').read_bytes());need(m['state']=='C0_IMPLEMENTING' and m['owner']=='root' and m['C0Used']==1 and not m['halted429'],'STAGE_AUTHORITY');need(sha((DOC/m['contract']).read_bytes())==m['contractSHA256'],'CONTRACT_HASH')
 for n,v in m['sourceIdentities'].items():
  b=Path('/repo',n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'SOURCE_HASH:'+n)
 for n,v in m['authorityReceipts'].items():need(sha((DOC/n).read_bytes())==v,'RECEIPT_HASH')
 write('stage-at-start.json',m)
 for n in m['sourceIdentities']:
  p=OUT/'source-snapshot'/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(Path('/repo',n).read_bytes())
 ctx=load_context();ft=Features(ctx);rt=NetRuntime(ctx,ft);write('effective-recipe.json',rt.delta);(OUT/'effective-ledger.py').write_text(rt.effective_source);(OUT/'effective-metric-observer.py').write_text(rt.effective_observer)
 tasks=[t for t in ctx.tasks if t['config']=='Q0' and t['months'] in (12,24,36) and t['actualEnd'] is not None];need([sum(t['months']==n for t in tasks) for n in (12,24,36)]==[108,96,84],'DENOMINATORS');controls(ctx,ft,rt,tasks[0]);rows=[];cache={};(OUT/'accounts').mkdir()
 for ti,t in enumerate(tasks):
  for profile in PROFILES:
   for arm in ('E0','E1','E2','E3'):account(ctx,ft,rt,t,arm,profile,rows,cache)
  if ti==0:write('minimum-receipt.json',{'state':'PASSED','realAccounts':12,'proofs':'INDEPENDENT_RATIONAL_LEDGER_POLICY_METRICS','rows':rows.copy()});print('MINIMUM_12_REAL_NET_ACCOUNTS_PASSED',flush=True)
  if (ti+1)%12==0:print(json.dumps({'completeCohorts':ti+1,'accountsProved':len(rows)}),flush=True)
 need(len(rows)==3456,'COMPLETE_ACCOUNT_BOUND');write('account-index.json',rows);write('summary.json',summary(rows));print('FULL_3456_NET_ACCOUNTS_COMPLETE',flush=True)
 files={str(p.relative_to(OUT)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(OUT.rglob('*')) if p.is_file() and '.sandbox-root' not in p.parts and p.name not in ('stdout.log','stderr.log','result-manifest.json')};write('result-manifest.json',{'files':files})

if __name__=='__main__':
 originalOut,originalErr=sys.stdout,sys.stderr
 with (OUT/'stdout.log').open('x',buffering=1) as so,(OUT/'stderr.log').open('x',buffering=1) as se:
  class Tee:
   def __init__(self,c,f):self.c,self.f=c,f
   def write(self,s):self.c.write(s);self.f.write(s);return len(s)
   def flush(self):self.c.flush();self.f.flush()
  sys.stdout,sys.stderr=Tee(originalOut,so),Tee(originalErr,se)
  try:main()
  except BaseException as e:write('failure.json',{'type':type(e).__name__,'error':str(e)});traceback.print_exc();raise
  finally:sys.stdout.flush();sys.stderr.flush();sys.stdout,sys.stderr=originalOut,originalErr
