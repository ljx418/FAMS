"""Independent rational observation of the fee/settlement delta; no producer cost imports."""
from fractions import Fraction as F
from datetime import date,timedelta
import calendar

def insist(ok,why):
 if not ok:raise ValueError('NET_OBSERVER_'+why)
def rounded(x,places=2):
 x=F(x);scale=10**places;return F((2*x.numerator*scale+x.denominator)//(2*x.denominator),scale)
def up(x):
 x=F(x)*100;return F(-(-x.numerator//x.denominator),100)
def q8(x):return F(round(F(x)*10**8),10**8)
def near(a,b):return abs(F(a)-b)<=F(1,10**24)
def virtual(day,entry):return date(2026,11,23)+(date.fromisoformat(day)-date.fromisoformat(entry))
def months(entry,end):
 a=virtual(entry,entry);b=virtual(end,entry);keys=[];y,m=a.year,a.month
 while (y,m)<=(b.year,b.month):
  key=f'{y:04}-{m:02}'
  if key>'2026-12':keys.append(key)
  m+=1
  if m==13:y+=1;m=1
 return keys
def holiday_set(y):
 out=set()
 for yy in range(y-1,y+2):
  for mm,dd in [(1,1),(7,4),(11,11),(12,25)]+([(6,19)] if yy>=2021 else []):
   v=date(yy,mm,dd)
   out.add(v-timedelta(days=1) if v.weekday()==5 else v+timedelta(days=1) if v.weekday()==6 else v)
  for mm,ww,n in [(1,0,3),(2,0,3),(5,0,-1),(9,0,1),(10,0,2),(11,3,4)]:
   candidates=[row[ww] for row in calendar.monthcalendar(yy,mm) if row[ww]];out.add(date(yy,mm,candidates[n-1] if n>0 else candidates[n]))
 return out
def fees(profile,day,entry,notional,n,side,zero=False):
 if not n or zero:return {'commission':F(0),'sec':F(0),'taf':F(0)}
 vd=virtual(day,entry)
 if profile=='STANDARD18':commission=rounded(F(18)+max(0,n-1000)*F(15,1000))
 elif profile=='TTC_SELECTED' and vd<=date(2027,2,28):commission=rounded(max(F(1),notional*F(18,10000)))
 else:commission=rounded(max(F(10),notional*F(25,10000)))
 sec=up(notional*F(206,10000000)) if side=='SELL' else F(0)
 taf=min(F(979,100),max(F(1,100),up(n*F(195,1000000)))) if side=='SELL' and vd>=date(2027,1,1) else F(0)
 return {'commission':commission,'sec':sec,'taf':taf}

def observe(ctx,ft,data,plan,a,metric_observer,zero=False):
 from run import observed_orders
 insist(a['status']=='COMPLETE' and a['plan']==plan and a['synthetic'] is False,'SCOPE')
 expected,forced=observed_orders(ft,plan['config'],plan['entry'],plan['end'])
 actual=[(o['session'],o['decision_date'],o['legs'][0]['fraction']) for o in a['orders'] if not o['terminal']]
 insist(actual==expected and a['terminal_state']['forced']==forced,'POLICY')
 entry,end=plan['entry'],plan['end'];profile=plan['cost_profile'];bars={r['date']:r for r in data['bars']['QQQ']};sources={r['id']:r for r in data['events']};orders={r['id']:r for r in a['orders']};fills={r['id']:r for r in a['fills']};daily={r['date']:r for r in a['daily']}
 cash=F(5000);qty=0;average=F(0);rights={};pending={};remaining=set(months(entry,end)) if not zero else set();traded=set();held=set();totals={k:F(0) for k in ('commission','sec','taf','custody','slippage')};seen_fills=[];seen_days=[];seen_actions=[];month_records=[];settlements=[];last=None;phase=-1;checked_opens=set()
 expected_monthends=[]
 for key in sorted(remaining):
  y,mm=map(int,key.split('-'));vlast=date(y,mm,calendar.monthrange(y,mm)[1])
  if vlast<=virtual(end,entry):expected_monthends.append((key,(date.fromisoformat(entry)+(vlast-date(2026,11,23))).isoformat()))
 holidays={y:holiday_set(y) for y in range(date.fromisoformat(entry).year,date.fromisoformat(end).year+2)}
 def due(day):
  return next((d for d in ctx.ds if d>day and date.fromisoformat(d).weekday()<5 and date.fromisoformat(d) not in holidays.get(date.fromisoformat(d).year,set())),None)
 def total(side):return sum((p['amount'] for p in pending.values() if p['side']==side),F(0))
 def reserve():return F(5*len(remaining))
 def available():return max(F(0),cash-total('SELL')-reserve())
 def quote(price,n,side,day):
  p=price*(1+F(a['slippage']) if side=='BUY' else 1-F(a['slippage']))
  p=p if zero else rounded(p,4);notional=q8(n*p) if zero else rounded(n*p)
  slip=q8(n*price*F(a['slippage'])) if zero else q8(abs(notional-n*price))
  return p,notional,slip,fees(profile,day,entry,notional,n,side,zero)
 for e in a['events']:
  day,p,kind=e['date'],e['phase'],e['kind'];vd=virtual(day,entry);month=vd.strftime('%Y-%m')
  insist(last is None or day>=last,'DAY_ORDER');insist(day!=last or p>=phase,'PHASE_ORDER');last,phase=day,p
  if qty:held.add(month)
  if day not in checked_opens and p>=40:
   checked_opens.add(day)
   scheduled=[o for o in a['orders'] if not o['terminal'] and o['session']==day]
   insist(len(scheduled)<=1,'SINGLE_ENTRY_ORDER')
   for o in scheduled:
    tag='ENTRY' if plan['config']=='E0' else plan['config']+'_ENTRY';fraction='.25' if plan['config']=='E1' else '1'
    insist(o['side']=='BUY' and o['execution_phase']=='OPEN' and o['duration']=='DAY' and o['decision_phase']==('PRE_ENTRY_COMPLETED_SESSION' if day==entry else 'CLOSE') and o['legs']==[{'type':'BUY_BUDGET','tag':tag,'fraction':fraction}],'ORDER_FIELDS')
    price=F(bars[day]['open']);bound=min(F(5000)*F(fraction),available(),cash);n=max(0,int(bound/price))
    while n:
     _,nv,_,nc=quote(price,n,'BUY',day)
     if nv+sum(nc.values(),F(0))<=bound:break
     n-=1
    got=[f for f in a['fills'] if f['order_id']==o['id']]
    insist(len(got)==(1 if n else 0) and (not n or got[0]['quantity']==n and got[0]['side']=='BUY' and got[0]['tag']==tag),'PLANNED_ORDER_MUST_FILL_IF_AFFORDABLE')
    insist(o['status']==('FILLED' if n else 'NO_TRADE') and o['leg_results']==[{'tag':tag,'quantity':n,'status':'FILLED' if n else 'ZERO_QUANTITY'}],'ORDER_RESULT_COMPLETENESS')
  if kind=='SETTLEMENT':
   s=pending.pop(e['source']);insist(p==5 and s['due']==day and F(e['amount'])==s['amount'] and e['settlement_side']==s['side'],'SETTLEMENT')
   settlements.append({**s,'amount':format(float(s['amount']),'.8f'),'settledObservedDate':day})
  elif kind=='DIVIDEND_ACCRUAL':
   source=sources[e['source']];amount=q8(qty*F(source['amount']));insist(p==20 and source['date']==day and source['kind']=='DIVIDEND' and e['quantity']==qty and F(e['amount'])==amount and e['pay']==source['pay'],'DIVIDEND_RIGHT')
   if amount:rights[source['source']+':'+source['id']]={'amount':amount,'pay':source['pay'],'id':source['id'],'ex':day,'quantity':qty}
   seen_actions.append(source['id'])
  elif kind=='DIVIDEND_PAYMENT':
   r=rights.pop(e['source']);insist(p==30 and r['pay']==day and F(e['amount'])==r['amount'],'DIVIDEND_PAYMENT');cash+=r['amount']
  elif kind in ('BUY','SELL'):
   f=fills[e['fill_id']];o=orders[f['order_id']];n=f['quantity'];side=kind;price=F(bars[day]['open' if f['phase']=='OPEN' else 'close'])
   insist(type(n) is int and n>0 and (side=='BUY' or n<=qty) and f['id'] not in seen_fills,'INTEGER_OR_OVERSELL')
   insist(o['session']==day and f['date']==day and f['side']==side and e['source']==o['id'],'ORDER_TARGET')
   insist((o['terminal'] and p==50 and day==end and f['phase']=='CLOSE' and o['decision_date'] is None) or (not o['terminal'] and p==40 and f['phase']=='OPEN' and (o['decision_date'] is None or o['decision_date']<day)),'NO_SAME_BAR')
   execution,notional,slip,charge=quote(price,n,side,day);extra=sum(charge.values(),F(0))
   insist(F(f['reference_price'])==price and F(f['execution_price'])==execution and F(f['notional'])==notional and F(f['slippage_cost'])==slip and f['fee_date']==vd.isoformat(),'EXECUTION_ROUNDING')
   insist(all(F(f[k])==v for k,v in charge.items()),'CHARGES')
   if side=='BUY':
    bound=min(F(5000)*F(o['legs'][0]['fraction']),available(),cash);insist(notional+extra<=bound,'AVAILABLE_BUDGET')
    _,nextn,_,nextc=quote(price,n+1,side,day);insist(nextn+sum(nextc.values(),F(0))>bound,'MAXIMUM_INTEGER')
    average=(average*qty+notional+extra)/(qty+n);qty+=n;cash-=notional+extra;held.add(month)
   else:cash+=notional-extra;qty-=n;average=average if qty else F(0)
   insist(F(f['cash_delta'])==(-notional-extra if side=='BUY' else notional-extra),'CASH_DELTA')
   for k,v in charge.items():totals[k]+=v
   totals['slippage']+=slip;traded.add(month);seen_fills.append(f['id'])
   pending[f['id']]={'fillId':f['id'],'side':side,'tradeDate':day,'due':due(day),'amount':notional+extra if side=='BUY' else notional-extra}
  elif kind=='CUSTODY_FEE':
   insist(p==55 and vd.day==calendar.monthrange(vd.year,vd.month)[1] and month in remaining and e['source']==month and e['fee_date']==vd.isoformat(),'CUSTODY_DATE')
   amount=F(5) if month in held and month not in traded else F(0);remaining.remove(month);insist(F(e['amount'])==amount and e['waived']==(amount==0),'CUSTODY_WAIVER');cash-=amount;totals['custody']+=amount
   month_records.append({'date':day,'feeDate':vd.isoformat(),'month':month,'amount':f'{float(amount):.8f}','traded':month in traded,'held':month in held,'reserveAfter':f'{float(reserve()):.8f}'})
  elif kind=='VALUATION':
   r=daily[day];mv=q8(qty*F(bars[day]['close']));receivable=sum((x['amount'] for x in rights.values()),F(0));nav=cash+mv+receivable
   insist(p==60 and day not in seen_days and r['shares']==qty and F(r['cash'])==cash and F(r['securities'])==mv and F(r['receivable'])==receivable and F(r['total_nav'])==nav,'DAILY_ECONOMIC_CASH_NAV')
   expected_cash={'settled_cash_estimate':cash+total('BUY')-total('SELL'),'unsettled_buy_payable':total('BUY'),'unsettled_sale_receivable':total('SELL'),'custody_reserve':reserve(),'available_cash':available()}
   insist(all(F(r[k])==v for k,v in expected_cash.items()),'CASH_IDENTITY_AND_AVAILABILITY');insist(F(e['securities'])==mv and F(e['total_nav'])==nav,'VALUATION_EVENT');seen_days.append(day)
  else:raise ValueError('NET_OBSERVER_UNKNOWN_EVENT:'+kind)
  insist(cash>=0 and qty>=0 and F(e['cash_after'])==cash and e['shares_after']==qty and F(e['receivable_after'])==sum((r['amount'] for r in rights.values()),F(0)) and near(e['average_cost_after'],average),'STATE_CONSERVATION')
 insist(seen_days==[d for d in data['sessions'] if entry<=d<=end] and seen_fills==[f['id'] for f in a['fills']] and qty==0,'COMPLETE_SET')
 insist(seen_actions==[s['id'] for s in sorted(data['events'],key=lambda r:(r['date'],r['source'],r['id'])) if entry<=s['date']<=end],'ACTION_EXACT_SET')
 insist(all(s['due'] is None or s['due']>end for s in pending.values()),'MISSING_SETTLEMENT')
 insist(a['custody_months']==month_records and len(a['observed_settlements'])==len(settlements),'CUSTODY_OR_SETTLEMENT_RECORDS')
 insist([(r['month'],r['date']) for r in month_records]==expected_monthends,'MONTHEND_COMPLETE_SET')
 insist(remaining==set(months(entry,end))-set(m for m,d in expected_monthends) if not zero else not remaining,'RESERVE_MONTH_COMPLETE_SET')
 for expected_record,actual_record in zip(settlements,a['observed_settlements']):
  insist(all(F(actual_record[k])==F(v) if k=='amount' else actual_record[k]==v for k,v in expected_record.items()),'SETTLEMENT_RECORD')
 insist(len(a['unobserved_settlements'])==len(pending),'UNOBSERVED_COUNT')
 for r in a['unobserved_settlements']:
  expected_record=pending[r['fillId']];insist(r['status']=='UNOBSERVED_AFTER_ACCOUNT_END' and all(F(r[k])==v if k=='amount' else r[k]==v for k,v in expected_record.items()),'UNOBSERVED_SETTLEMENT')
 insist(len(a['receivables_end'])==len(rights),'END_DIVIDEND_RIGHTS')
 for r in a['receivables_end']:
  expected_record=rights[r['source_id']];insist(all(F(r[k])==v if k=='amount' else r[k]==v for k,v in expected_record.items()),'END_RIGHT_DETAILS')
 for k in ('commission','sec','taf','custody'):insist(F(a[k+'_cost'])==totals[k],'FEE_TOTAL_'+k)
 insist(F(a['slippage_cost'])==totals['slippage'] and F(a['total_cost'])==sum(totals.values(),F(0)),'TOTAL_COST')
 metric_observer.risk(a)
 insist(a['metrics']['fee_to_gross_profit'] is None or 'fee_to_gross_profit' not in a['metrics']['null_reasons'],'METRIC_NULL_REASON_CONSISTENCY')
 return {'state':'PASSED_INDEPENDENT_RATIONAL_NET_LEDGER','dailyRows':len(seen_days),'fills':len(seen_fills),'settlements':len(settlements),'custodyMonthRecords':len(month_records),'allCosts':str(sum(totals.values(),F(0))),'policyAndMetrics':True}
