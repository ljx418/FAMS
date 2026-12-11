"""697 affected deterministic acceptance. Synthetic data never feed actual plan."""
import sys,json,copy,hashlib
from pathlib import Path
from datetime import date,timedelta
from decimal import Decimal as D,ROUND_HALF_UP
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_paper')
from model import *
def main():
 evidence=[]
 def check(name,condition):
  assert condition,name;evidence.append(name)
 ds=[];day=date(2026,11,20)
 while len(ds)<252:
  if day.weekday()<5:ds.append(day.isoformat())
  day-=timedelta(days=1)
 ds.reverse();now='2026-11-21T12:00:00Z'
 s={'symbol':'QQQ','currency':'USD','exchangeTimezone':'America/New_York','sessionType':'REGULAR_COMPLETED','basis':'RAW_CLOSE_CAUSAL_SPLIT_NORMALIZED','splitEvidenceVerified':True,'calendarVerified':True,'crossSourceConflict':False,'rows':[{'date':d,'close':'600'} for d in ds],'expectedSessions':ds,'asOfSession':ds[-1],'latestCompletedSession':ds[-1],'observedUTC':now,'synthetic':True}
 f=validate_snapshot(s,now);check('qualified_synthetic_features',f['qualified'] and f['P0']=='600' and D(f['SMA200'])==600 and f['high252']=='600')
 mutators={
 'symbol':lambda x:x.update(symbol='SPY'), 'currency':lambda x:x.update(currency='HKD'),
 'timezone_missing':lambda x:x.pop('exchangeTimezone'), 'timezone_wrong':lambda x:x.update(exchangeTimezone='Asia/Shanghai'),
 'infinity':lambda x:x['rows'][-1].update(close='Infinity'), 'nan':lambda x:x['rows'][-1].update(close='NaN'),
 'asof_replaced':lambda x:x.update(asOfSession='2026-11-19',latestCompletedSession='2026-11-19'),
 'afterhours':lambda x:x.update(sessionType='AFTER_HOURS'), 'adjustment':lambda x:x.update(basis='ADJCLOSE_UNEXPLAINED'),
 'split_unknown':lambda x:x.update(splitEvidenceVerified=False), 'calendar_unknown':lambda x:x.update(calendarVerified=False),
 'conflict':lambda x:x.update(crossSourceConflict=True), 'duplicate':lambda x:x['rows'].append(x['rows'][-1]),
 'missing':lambda x:x['rows'].pop(100), 'short':lambda x:x.update(rows=x['rows'][-200:],expectedSessions=x['expectedSessions'][-200:]),
 'stale':lambda x:x.update(observedUTC='2026-11-19T12:00:00Z'), 'future_clock':lambda x:x.update(observedUTC='2026-11-22T12:00:00Z'),
 'future_session':lambda x:x['rows'][-1].update(date='2026-11-23'), 'zero_close':lambda x:x['rows'][-1].update(close='0')}
 for name,mutate in mutators.items():
  x=copy.deepcopy(s);mutate(x);v=validate_snapshot(x,now);check('reject_'+name,not v['qualified'] and all(v[k] is None for k in ('P0','SMA200','high252')))
 check('strict_sma_equality_wait',rule_status('E3',f,'600',0)=='WAIT_CONDITION')
 check('strict_sma_above',rule_status('E3',f,'600.01',0)=='NEXT_OPEN_CONDITIONAL')
 check('e2_equal_threshold',rule_status('E2',f,'570',0)=='NEXT_OPEN_CONDITIONAL')
 check('e2_above_threshold_wait',rule_status('E2',f,'570.01',0)=='WAIT_CONDITION')
 check('deadline_not_session62',rule_status('E2',f,'600',61)=='WAIT_CONDITION')
 check('deadline_session63',rule_status('E2',f,'600',62)=='DEADLINE_OPEN_CONDITIONAL')
 check('unknown_not_cash_or_sell',rule_status('E0',{'qualified':False},None,0)=='UNQUALIFIED_PAUSE')
 dates=[];day=date(2026,11,23)
 while len(dates)<90:
  if day.weekday()<5:dates.append(day.isoformat())
  day+=timedelta(days=1)
 cal=schedule(dates[0],dates,True)
 check('session63_index62',cal['deadlineDate']==dates[62] and cal['deadlineDate']!=dates[61])
 check('anniversary_calendar_clip',month_add('2027-01-31',1)=='2027-02-28')
 check('monthly_dates_on_or_after',all(x['date']>=x['anniversary'] and x['date'] in dates for x in cal['batches']))
 check('unknown_calendar_no_invented_dates',schedule(dates[0],dates,False)['deadlineDate'] is None)
 check('duplicate_calendar_rejected',not schedule(dates[0],[dates[0]]+dates,True)['qualified'])
 check('unsorted_calendar_rejected',not schedule(dates[0],list(reversed(dates)),True)['qualified'])
 x=copy.deepcopy(s);x['observedUTC']='2026-12-01T12:00:00Z'
 check('fresh_wrapper_old_session_rejected',not validate_snapshot(x,'2026-12-01T12:00:00Z')['qualified'])
 rows=[]
 def roundcent(v):return v.quantize(D('.01'),rounding=ROUND_HALF_UP)
 def independent_spend(q,profile,day,price):
  execution=(price*D('1.0005')).quantize(D('.0001'),rounding=ROUND_HALF_UP);n=roundcent(q*execution)
  if q==0:fee=D(0)
  elif profile=='STANDARD18':fee=roundcent(D(18)+D('.015')*max(0,q-1000))
  elif profile=='TTC_SELECTED' and day<='2027-02-28':fee=roundcent(max(D(1),n*D('.0018')))
  else:fee=roundcent(max(D(10),n*D('.0025')))
  return n+fee,fee
 for months in (12,24,36):
  for profile in ('STANDARD18','TTC_REGULAR','TTC_SELECTED'):
   day='2026-11-23';end=month_add(day,months);q=budget_quote(profile,day,end,'600','5000','5000')
   # Independent monthly enumeration, not the model month_range helper.
   y,m=2026,11;count=0
   while f'{y:04}-{m:02}'<=end[:7]:
    if (y,m)>(2026,12):count+=1
    m+=1
    if m==13:y+=1;m=1
   available=D(5000)-D(5*count)
   expected=max(n for n in range(10) if independent_spend(n,profile,day,D(600))[0]<=available)
   check(f'integer_maximum_{months}_{profile}',q['shares']==expected and D(q['custodyReserveUSD'])==5*count and D(q['cashRemainingUSD'])>=5*count)
   rows.append({'syntheticPriceOnly':True,'notMarketQuote':True,'months':months,'profile':profile,**q})
 for profile in ('STANDARD18','TTC_REGULAR','TTC_SELECTED'):
  cash=D(5000)
  for i in range(4):
   day=month_add('2026-11-23',i);q=budget_quote(profile,day,'2027-11-23','600',cash,'1250');cash-=D(q['spendUSD'])
   check(f'batch_cap_{profile}_{i}',D(q['spendUSD'])<=1250 and cash>=D(q['custodyReserveUSD']))
 check('unsettled_sale_not_buying_power',budget_quote('STANDARD18','2026-11-23','2027-11-23','600','0','5000')['shares']==0)
 check('reserve_shortfall_exposed',D(budget_quote('STANDARD18','2026-11-23','2027-11-23','600','0','5000')['reserveShortfallUSD'])==55)
 c=ActualCosts({'entry':'2027-01-05','end':'2028-01-05','cost_profile':'TTC_SELECTED'})
 check('actual_fee_clock_not_legacy_shift',c.charges('2027-02-28',D(1250),2,'BUY')['commission']==D('2.25') and c.charges('2027-03-01',D(1250),2,'BUY')['commission']==D('10'))
 check('custody_waiver_boundary_actual',ActualCosts({'entry':'2026-12-01','end':'2027-01-31','cost_profile':'STANDARD18'}).reserve()==5)
 check('standard_above1000',c.__class__({'entry':'2026-11-23','end':'2027-11-23','cost_profile':'STANDARD18'}).charges('2026-11-23',D(1000000),1001,'BUY')['commission']==D('18.02'))
 a={'balanceVerified':False,'feeVerified':False,'riskPolicyVerified':False}
 plan=paper(s,a,now);other=paper(copy.deepcopy(s),copy.deepcopy(a),now)
 check('deterministic_same_input',plan==other and plan['planId']==other['planId'])
 check('account_unverified_pause',set(['ACTUAL_SETTLED_CASH_UNVERIFIED','ACTUAL_FEE_PROFILE_UNVERIFIED','PERSONAL_RISK_POLICY_UNVERIFIED'])<=set(plan['pauseReasons']) and not plan['executionReady'])
 journal={};check('first_record',record_once(journal,plan));check('duplicate_no_second_record',not record_once(journal,other) and len(journal)==1)
 collision=copy.deepcopy(plan);collision['executionReady']=True
 try:record_once(journal,collision)
 except ValueError:pass
 else:raise AssertionError('COLLISION')
 evidence.append('collision_rejected')
 out={'state':'PASSED_DETERMINISTIC_AFFECTED_ACCEPTANCE','syntheticOnly':True,'acceptedChecks':evidence,'checks':len(evidence),'oldBacktestsRun':0,'networkCalls':0,'paperPlanExecutionReady':False}
 Path('/work/verification.json').write_text(json.dumps(out,indent=2)+'\n');Path('/work/synthetic-budget-math.json').write_text(json.dumps(rows,indent=2)+'\n');Path('/work/synthetic-schedule.json').write_text(json.dumps({'syntheticCalendarNotOfficial':True,'schedule':cal},indent=2)+'\n')
 print(json.dumps(out))
if __name__=='__main__':main()
