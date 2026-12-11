"""Frozen synthetic mechanism assertions; no historical strategy experiments."""
import copy
from decimal import Decimal as D
import ledger,fixtures,metrics,verify

def micro():
 d=fixtures.micro();p=fixtures.plan(d,'Q0',d['sessions'][0],capital='1000',fee='0',end_override=d['sessions'][-1]);a=ledger.run(d,p);assert a['status']=='COMPLETE';a['metrics']=metrics.risk(a);proof=verify.ledger(d,p,a);assert all(D(r['total_nav'])==1000 for r in a['daily'])
 legacy_divs=[{'id':e['id'],'symbol':'QQQ','currency':'USD','ex_date':e['date'],'amount':e['amount'],'payment_date':e['pay']} for e in d['events'] if e['kind']=='DIVIDEND'];legacy_splits=[{'id':e['id'],'date':e['date'],'numerator':e['numerator'],'denominator':e['denominator']} for e in d['events'] if e['kind']=='SPLIT'];old=ledger.g1.simulate(d['bars']['QQQ'],legacy_divs,legacy_splits,'P0','1000','0')
 assert [[r[k] for k in ('date','cash','shares','securities','receivable','total_nav')] for r in a['daily']]==[[r[k] for k in ('date','cash','shares','securities','receivable','total_nav')] for r in old['daily']];assert a['slippage_cost']==old['slippage_cost']
 altered=copy.deepcopy(a);altered['daily'][2]['total_nav']='999'
 try:verify.ledger(d,p,altered)
 except ValueError:pass
 else:raise AssertionError('TAMPER_ACCEPTED')
 return {'fixture':d,'plan':p,'account':a,'proof':proof,'acceptedG1SyntheticParity':True,'tamperedNAVRejected':True,'syntheticOnly':True}

def component():
 data,plans=fixtures.main();plans=[p for p in plans if p['entry']==plans[0]['entry'] and p['months']==12];out=[]
 for p in plans:
  a=ledger.run(data,p);assert a['status'] in ('COMPLETE','NO_TRADE'),(p['config'],a['status'],a['reason']);proof=verify.ledger(data,p,a);policy=verify.policy_and_orders(data,p,a);a['metrics']=metrics.risk(a);verify.risk(a);out.append({'config':p['config'],'account':a,'eventProof':proof,'policyProof':policy})
 for item in out:
  a=item['account'];a['benchmark_Q0']=metrics.compare(a,out[0]['account']);verify.benchmark(a,out[0]['account'],a['benchmark_Q0'])
 return {'state':'THIRTEEN_STRATEGY_COMPONENT_CHECK_NOT_FINAL_ACCEPTANCE','fixture':data,'plans':plans,'accounts':out,'fullMetricsAndMechanismSuitePending':True,'QQQ1Accepted':False,'QQQ2Accepted':False}

NAMES='micro_q0 flat_zero_fee flat_main_fee div_split_conservation first_day_ex same_day_ex_pay weekend_pay pay_after_exit unknown_pay_held unknown_pay_unheld duplicate_div duplicate_split fractional_split three_missing_open gap_minus30 v_rebound constant_year future_close_mutation future_split_mutation Q1_equal_SMA Q2_hysteresis Q3_zero_vol Q3_unchanged_weight_rebalance S0_budgets_not_reset S0_zero_quantity_consumes S1_H_recovery_priority S2_both_targets S2_first_leg_only S2_cancel_remaining_buys S2_split_invariance S_initial_deep_drawdown censored_end no_trade bad_hash bad_symbol non_synthetic_reject benchmark_misalignment bankruptcy_metrics metric_zero_denom end_rebound_invariance max_weight_solver next_open_no_samebar event_replay_tamper'.split()
QUALIFIERS={'Q1':'STATIC_050_M','Q2':'STATIC_050_M','Q3':'STATIC_050_M','S0':'STATIC_090_M','S1':'STATIC_050_M','S2':'STATIC_0256892_M'}

def small(id,values,config='Q0',capital='5000',fee='.0005',pre=260):
 d=fixtures.flat(id,count=pre+len(values));entry=d['sessions'][pre]
 for i,v in enumerate(values):
  for sym in ('QQQ','SPY'):d['bars'][sym][pre+i].update(open=str(v),close=str(v))
 return d,fixtures.plan(d,config,entry,capital=capital,fee=fee,end_override=d['sessions'][-1])
def evaluated(data,p):
 a=ledger.run(data,p);proof=verify.ledger(data,p,a);policy=verify.policy_and_orders(data,p,a);a['metrics']=metrics.risk(a);metric=verify.risk(a);return a,{'events':proof,'policy':policy,'metrics':metric}
def rejected(fn):
 try:fn()
 except (ValueError,KeyError,AssertionError):return True
 raise AssertionError('EXPECTED_REJECTION_DID_NOT_OCCUR')
def mechanism(id):
 from datetime import date,timedelta
 from fractions import Fraction as F
 import hashlib,json
 if id=='micro_q0':return micro()
 config='Q0';values=['100']*8;fee='.0005';cap='5000'
 if id in ('flat_zero_fee','div_split_conservation','constant_year'):fee='0'
 if id in ('no_trade','unknown_pay_unheld','S0_zero_quantity_consumes'):cap='1'
 if id=='gap_minus30':values=['100','70','70','75','100']
 if id=='v_rebound':values=['100','70','105','105']
 if id=='constant_year':values=['100']*262
 if id=='S0_zero_quantity_consumes':config='S0';values=['40','30','100','20','110']
 if id=='S1_H_recovery_priority':config='S1';values=['40','45','100','120','80']
 if id=='S2_both_targets':config='S2';values=['80','80','200','200','50']
 if id=='S2_first_leg_only':config='S2';values=['89','89','125','125','130']
 if id=='S2_cancel_remaining_buys':config='S2';values=['89','89','108','70','70']
 if id=='S2_split_invariance':config='S2';values=['80','80','90','90','100','100']
 if id=='S_initial_deep_drawdown':config='S0';values=['400','50','50','100','100']
 if id=='Q1_equal_SMA':config='Q1';values=['100']*45
 if id=='Q2_hysteresis':config='Q2';values=['100']*100
 if id in ('Q3_zero_vol','Q3_unchanged_weight_rebalance'):config='Q3';values=['110']*50
 if id in ('S0_budgets_not_reset','future_close_mutation','future_split_mutation','end_rebound_invariance','event_replay_tamper','next_open_no_samebar'):
  d,ps=fixtures.main();config='S0' if id=='S0_budgets_not_reset' else 'Q3';p=next(p for p in ps if p['config']==config and p['months']==12)
 else:d,p=small(id,values,config,cap,fee)
 start=d['sessions'].index(p['entry']);last=d['sessions'].index(p['end']) if p['end'] else len(d['sessions'])-1
 if id=='div_split_conservation':d=fixtures.micro();d['fixture_id']=id;p=fixtures.plan(d,'Q0',d['sessions'][0],capital='1000',fee='0',end_override=d['sessions'][-1]);start=0;last=len(d['sessions'])-1
 if id in ('first_day_ex','same_day_ex_pay','pay_after_exit','unknown_pay_held','unknown_pay_unheld'):
  ex=d['sessions'][start if id=='first_day_ex' else start+1];pay=ex if id in ('first_day_ex','same_day_ex_pay') else None if id.startswith('unknown') else (date.fromisoformat(p['end'])+timedelta(days=5)).isoformat();d['events']=[fixtures.div('D','QQQ',ex,'1',pay)]
 if id=='weekend_pay':
  ex=next(t for t in d['sessions'][start+1:] if date.fromisoformat(t).weekday()==4);pay=(date.fromisoformat(ex)+timedelta(days=1)).isoformat();d['events']=[fixtures.div('W','QQQ',ex,'.5',pay)]
 if id in ('duplicate_div','duplicate_split'):
  e=fixtures.div('DUPE','QQQ',d['sessions'][start+1],'1',d['sessions'][start+2]) if id=='duplicate_div' else fixtures.split('DUPE','QQQ',d['sessions'][start+1]);d['events']=[e,copy.deepcopy(e)]
 if id=='fractional_split':d['events']=[fixtures.split('HALF','QQQ',d['sessions'][start+1],1,2)]
 if id=='three_missing_open':
  for r in d['bars']['QQQ'][start:start+3]:r['open']=None
 if id in ('Q3_zero_vol','Q3_unchanged_weight_rebalance'):
  for r in d['bars']['QQQ'][start-50:start]:r.update(open='110',close='110')
  if id=='Q3_unchanged_weight_rebalance':d['events']=[fixtures.div('REBAL_CASH','QQQ',d['sessions'][start+1],'1.5',d['sessions'][start+2])]
 if id=='Q2_hysteresis':
  months=list(dict.fromkeys(t[:7] for t in d['sessions'][start:]));hist=[D(r['close']) for r in d['bars']['QQQ'][:start]]
  for r in d['bars']['QQQ'][start:]:
   m=months.index(r['date'][:7]);v=D('100.5') if m==0 else D(120) if m==1 else sum(hist[-199:],D(0))/199 if m==2 else D(65);v=v.quantize(D('.000001'));r.update(open=str(v),close=str(v));hist.append(v)
 if id=='S_initial_deep_drawdown':d['bars']['QQQ'][start-1].update(open='50',close='50')
 if id=='censored_end':p=fixtures.plan(d,'Q0',p['entry'],12)
 if id=='bad_symbol':d['bars']={'XYZ':d['bars']['QQQ']}
 if id=='non_synthetic_reject':d['synthetic']=False
 a,proof=evaluated(d,p)
 def require(ok):
  if not ok:raise AssertionError('MECHANISM_FAILED_'+id)
 if id in ('flat_zero_fee','constant_year','div_split_conservation'):require(all(D(r['total_nav'])==D(p['capital']) for r in a['daily']))
 elif id=='flat_main_fee':require(D(a['daily'][-1]['total_nav'])==D(p['capital'])-D(a['slippage_cost']) and a['metrics']['fee_to_gross_profit'] is None)
 elif id=='first_day_ex':require(next(e for e in a['events'] if e['kind']=='DIVIDEND_ACCRUAL')['quantity']==0)
 elif id=='same_day_ex_pay':require([e['kind'] for e in a['events'] if e['date']==d['events'][0]['date'] and e['kind'].startswith('DIVIDEND')]==['DIVIDEND_ACCRUAL','DIVIDEND_PAYMENT'])
 elif id=='weekend_pay':require(any(e['kind']=='DIVIDEND_PAYMENT' and date.fromisoformat(e['date']).weekday()>4 for e in a['events']))
 elif id=='pay_after_exit':require(D(a['daily'][-1]['receivable'])>0 and not any(e['kind']=='DIVIDEND_PAYMENT' for e in a['events']))
 elif id=='unknown_pay_held':require(a['status']=='BLOCKED_INPUTS' and a['reason']=='UNKNOWN_PAY_HELD' and a['metrics']['complete_account_metrics'] is None)
 elif id=='unknown_pay_unheld':require(a['status']=='NO_TRADE' and not a['receivables_end'])
 elif id in ('duplicate_div','duplicate_split'):require(a['status']=='BLOCKED_INPUTS' and a['reason']=='DUPLICATE_EVENT' and not a['fills'])
 elif id=='fractional_split':require(a['status']=='BLOCKED_INPUTS' and a['reason']=='FRACTIONAL_SPLIT')
 elif id=='three_missing_open':require(a['status']=='BLOCKED_INPUTS' and not a['fills'] and any(o['status']=='EXPIRED_MISSING_OR_INVALID_OPEN' for o in a['orders']))
 elif id=='gap_minus30':require(D(a['daily'][1]['total_nav'])<D(a['daily'][0]['total_nav'])*D('.71'))
 elif id=='v_rebound':require(D(a['daily'][2]['close'])/D(a['daily'][1]['close'])==D('1.5') and D(a['daily'][2]['total_nav'])-D(a['daily'][1]['total_nav'])==D(a['daily'][1]['shares'])*(D(a['daily'][2]['close'])-D(a['daily'][1]['close'])) and a['daily'][2]['cash']==a['daily'][1]['cash'])
 elif id=='Q1_equal_SMA':require(not a['fills'] and all(not s['state']['trend'] for s in a['signals']))
 elif id=='Q2_hysteresis':
  states={s['date'][:7] if s['date'] else 'INITIAL':s['state']['trend'] for s in a['signals'] if s['phase']=='CLOSE'};require(states[months[0]] is False and states[months[1]] is True and states[months[2]] is True and states[months[3]] is False)
 elif id in ('Q3_zero_vol','Q3_unchanged_weight_rebalance'):
  require(D(a['signals'][0]['actions'][0]['weight'])==1)
  if id=='Q3_unchanged_weight_rebalance':require(any(f['side']=='BUY' and f['tag']=='MONTH_END' for f in a['fills']))
 elif id=='S0_budgets_not_reset':
  tags=[leg['tag'] for o in a['orders'] for leg in o['legs'] if leg['type']=='BUY_BUDGET'];require(len(tags)==9 and len(set(tags))==9 and a['terminal_state']['terminated'])
 elif id=='S0_zero_quantity_consumes':require(a['status']=='NO_TRADE' and a['terminal_state']['armed'] and len(a['terminal_state']['buys'])==9 and a['terminal_state']['terminated'])
 elif id=='S1_H_recovery_priority':require(any(s['actions']==[{'type':'SELL_ALL','tag':'H_RECOVERY'}] for s in a['signals']))
 elif id=='S2_both_targets':require(any(f['tag']=='TP1_TP2' for f in a['fills']) and a['terminal_state']['terminated'])
 elif id=='S2_first_leg_only':require([f['tag'] for f in a['fills'] if f['side']=='BUY']==['DIP_0'] and a['terminal_state']['terminated'])
 elif id=='S2_cancel_remaining_buys':require(any(f['tag']=='TP1' for f in a['fills']) and not any(f['tag']=='DIP_1' for f in a['fills']) and a['terminal_state']['cancel_buys'])
 elif id=='S2_split_invariance':
  changed=copy.deepcopy(d);when=d['sessions'][start+2];changed['events']=[fixtures.split('EQUIVALENT','QQQ',when)]
  for r in changed['bars']['QQQ']:
   if r['date']>=when:r.update(open=str(D(r['open'])/2),close=str(D(r['close'])/2))
  alt,altproof=evaluated(changed,p);require([(s['date'],s['actions']) for s in a['signals']]==[(s['date'],s['actions']) for s in alt['signals']]);proof['splitVariant']=altproof
 elif id=='S_initial_deep_drawdown':require(len(a['signals'][0]['actions'])==5 and any(f['date']==p['entry'] and f['side']=='BUY' for f in a['fills']))
 elif id=='censored_end':require(a['status']=='CENSORED' and a['daily'][-1]['shares']>0 and a['metrics']['complete_account_metrics'] is None)
 elif id=='no_trade':require(a['status']=='NO_TRADE' and len(a['daily'])==len(values))
 elif id in ('bad_symbol','non_synthetic_reject'):require(a['status']=='BLOCKED_INPUTS' and not a['fills'])
 elif id in ('future_close_mutation','future_split_mutation','end_rebound_invariance'):
  changed=copy.deepcopy(d);when=d['sessions'][start+60] if id!='end_rebound_invariance' else d['sessions'][last+1]
  if id=='future_split_mutation':
   changed['events'].append(fixtures.split('FUTURE_EQ','QQQ',when))
   for row in changed['bars']['QQQ']:
    if row['date']>=when:row.update(open=str(D(row['open'])/2),close=str(D(row['close'])/2))
  else:
   for row in changed['bars']['QQQ']:
    if row['date']>=when:row['close']=str(D(row['close'])*3)
  alt,altproof=evaluated(changed,p)
  if id=='end_rebound_invariance':require(a==alt)
  else:require([e for e in a['events'] if e['date']<when]==[e for e in alt['events'] if e['date']<when] and [s for s in a['signals'] if s['date'] is None or s['date']<when]==[s for s in alt['signals'] if s['date'] is None or s['date']<when])
  proof['causalVariant']=altproof
 elif id=='benchmark_misalignment':
  alt=copy.deepcopy(a);alt['daily'][0]['date']='2055-01-01';require(rejected(lambda:metrics.compare(a,alt)));alt=copy.deepcopy(a);alt['slippage']='.001';require(rejected(lambda:metrics.compare(a,alt)));alt=copy.deepcopy(a);alt['currency']='EUR';require(rejected(lambda:metrics.compare(a,alt)))
 elif id=='bankruptcy_metrics':
  b=copy.deepcopy(a);b['status']='BANKRUPT';b['fills']=[];b['slippage_cost']='0.00000000';b['daily']=copy.deepcopy(a['daily'][:2]);b['daily'][0].update(cash=b['capital'],shares=0,securities='0',receivable='0',total_nav=b['capital']);b['daily'][1].update(cash='0',shares=0,securities='0',receivable='0',total_nav='0');b['metrics']=metrics.risk(b);verify.risk(b);require(b['metrics']['total_return']=='-1' and b['metrics']['cagr'] is None);proof['metricOnlyBankrupt']=b['metrics']
 elif id=='metric_zero_denom':
  b=ledger.run(d,{**p,'config':'CASH'});b['metrics']=metrics.risk(b);verify.risk(b);comparison=metrics.compare(b,b);verify.benchmark(b,b,comparison);require(b['metrics']['sharpe_rf0'] is None and comparison['beta'] is None);proof['zeroDenominator']=comparison
 elif id=='max_weight_solver':
  for cash,q,R,px,w,fee in [(100,5,50,20,'.5','.0005'),(0,10,100,20,'1','.0005'),(100,5,50,20,'0','.0005'),(5000,0,0,100,'.256892','.0005')]:
   n=ledger.max_target(D(cash),q,D(R),D(px),D(w),D(fee))
   def valid(t):
    delta=t-q;after=F(cash)-verify.money(delta*F(px)*(1+F(fee))) if delta>=0 else F(cash)+verify.money(-delta*F(px)*(1-F(fee)));return after>=0 and t*px<=F(w)*(after+t*px+R)
   require(valid(n) and not valid(n+1))
 elif id=='next_open_no_samebar':
  alt=copy.deepcopy(a);o=next(o for o in alt['orders'] if o['decision_phase']=='CLOSE' and o['status']=='FILLED');o['decision_date']=o['session'];require(rejected(lambda:verify.ledger(d,p,alt)))
 elif id=='event_replay_tamper':
  alt=copy.deepcopy(a);alt['fills'][0]['notional']=str(D(alt['fills'][0]['notional'])+1);require(rejected(lambda:verify.ledger(d,p,alt)));alt=copy.deepcopy(a);alt['metrics']['total_return']='9';require(rejected(lambda:verify.risk(alt)));alt=copy.deepcopy(a);alt['signals'][0]['actions'][0]['weight']='.123456';require(rejected(lambda:verify.policy_and_orders(d,p,alt)))
 elif id=='bad_hash':
  raw=json.dumps(d,sort_keys=True).encode();verify.identity(raw,{'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()});require(rejected(lambda:verify.identity(raw+b'X',{'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()})))
 else:raise AssertionError('UNHANDLED_FROZEN_MECHANISM_'+id)
 return {'fixture':d,'plan':p,'account':a,'proof':proof,'mechanism':id,'verdict':'PASSED_SYNTHETIC_MECHANISM','historicalEconomicProfiles':0}

def run_mechanisms(persist):
 import traceback
 failures=[];passed=[]
 for id in NAMES:
  try:
   result=mechanism(id);persist(id,result);passed.append(id)
  except Exception as exc:
   failures.append({'id':id,'error':type(exc).__name__,'reason':str(exc),'traceback':traceback.format_exc()});persist(id,{'state':'FAILED_PRESERVED','syntheticOnly':True,**failures[-1]})
 return {'passed':passed,'failures':failures,'allFrozenFamiliesCovered':set(passed)==set(NAMES),'historicalEconomicProfiles':0}

def stem(p):return p['config']+'_'+p['entry']+'_'+str(p['months'])
def full_suite(persist,progress):
 data,plans=fixtures.main();persist('inputs/main.json',data);persist('inputs/plans.json',plans);records=[]
 for entry in sorted({p['entry'] for p in plans}):
  for months in (12,24,36):
   group=[p for p in plans if p['entry']==entry and p['months']==months];accounts={}
   for p in group:
    a=ledger.run(data,p);assert a['status'] in ('COMPLETE','NO_TRADE'),(stem(p),a['status'],a['reason']);a['metrics']=metrics.risk(a);accounts[p['config']]=a
   for p in group:
    a=accounts[p['config']];proof={'events':verify.ledger(data,p,a),'policy':verify.policy_and_orders(data,p,a),'metrics':verify.risk(a)};benchmarks={'Q0':accounts['Q0']}
    if p['config'] in QUALIFIERS:benchmarks[QUALIFIERS[p['config']]]=accounts[QUALIFIERS[p['config']]]
    a['comparisons']={k:metrics.compare(a,b) for k,b in benchmarks.items()};proof['benchmarks']={k:verify.benchmark(a,b,a['comparisons'][k]) for k,b in benchmarks.items()};persist('accounts/'+stem(p)+'.json',{'synthetic':True,'plan':p,'account':a,'verification':proof});records.append({'id':stem(p),'config':p['config'],'months':months,'entry':entry,'status':a['status'],'dailyRows':len(a['daily']),'fills':len(a['fills']),'signals':len(a['signals'])})
   progress({'phase':'MAIN_GROUP_INDEPENDENTLY_VERIFIED','entry':entry,'months':months,'accountsCompleted':len(records)})
 mechanisms=run_mechanisms(lambda id,value:persist('mechanisms/'+id+'.json',{'id':id,'synthetic':True,'result':value}));persist('mechanism-results.json',mechanisms)
 if mechanisms['failures']:raise ValueError('FULL_MECHANISMS_FAILED_'+str([x['id'] for x in mechanisms['failures']]))
 summary={'state':'ENGINEERING_CANDIDATE_DATA_PENDING','synthetic':True,'mainAccounts':records,'mainAccountCount':len(records),'configs':list(fixtures.CONFIGS),'mechanismFamilies':NAMES,'mechanismFamiliesPassed':len(mechanisms['passed']),'historicalInputCount':0,'historicalEconomicProfilesConsumed':0,'sourceSupplementationClosed':True,'QQQ1Accepted':False,'QQQ2Accepted':False,'productionActions':0,'network':0,'USD':0};persist('summary.json',summary);return summary
