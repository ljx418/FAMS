"""685 cash-funded commission, custody reserve and conservative settlement model."""
from decimal import Decimal as D, ROUND_HALF_UP, ROUND_CEILING, ROUND_FLOOR
from datetime import date,timedelta
import calendar,bisect

PROFILES=('STANDARD18','TTC_REGULAR','TTC_SELECTED')
ANCHOR=date(2026,11,23)
def cent(v):return v.quantize(D('.01'),rounding=ROUND_HALF_UP)
def ceilcent(v):return v.quantize(D('.01'),rounding=ROUND_CEILING)
def text(v):return format(v,'.8f')
def month_range(start,end):
 out=[];y,m=start.year,start.month
 while (y,m)<=(end.year,end.month):
  out.append(f'{y:04}-{m:02}');y,m=(y+1,1) if m==12 else (y,m+1)
 return out
def nth_weekday(y,m,w,n):
 ds=[date(y,m,d) for d in range(1,calendar.monthrange(y,m)[1]+1) if date(y,m,d).weekday()==w]
 return ds[n-1] if n>0 else ds[n]
def bank_holidays(y):
 out=set()
 for yy in (y-1,y,y+1):
  fixed=[date(yy,1,1),date(yy,7,4),date(yy,11,11),date(yy,12,25)]
  if yy>=2021:fixed.append(date(yy,6,19))
  for d in fixed:out.add(d-timedelta(days=1) if d.weekday()==5 else d+timedelta(days=1) if d.weekday()==6 else d)
  out.update([nth_weekday(yy,1,0,3),nth_weekday(yy,2,0,3),nth_weekday(yy,5,0,-1),nth_weekday(yy,9,0,1),nth_weekday(yy,10,0,2),nth_weekday(yy,11,3,4)])
 return out

class Costs:
 def __init__(self,plan,calendar_dates,zero=False):
  self.plan=plan;self.profile=plan.get('cost_profile','STANDARD18');self.entry=date.fromisoformat(plan['entry']);self.end=date.fromisoformat(plan['end']);self.ds=calendar_dates;self.zero=zero
  self.possible=[m for m in month_range(ANCHOR,self.virtual(plan['end'])) if m>'2026-12'] if not zero else []
  self.remaining=set(self.possible);self.traded=set();self.held=set();self.month_records=[];self.pending=[];self.settlement_records=[]
  self.totals={k:D(0) for k in ('commission','sec','taf','custody')};self.holidays={y:bank_holidays(y) for y in range(self.entry.year,self.end.year+2)}
 def virtual(self,day):return ANCHOR+(date.fromisoformat(day)-self.entry)
 def reserve(self):return D(5*len(self.remaining))
 def unsettled(self,side):return sum((r['amount'] for r in self.pending if r['side']==side),D(0))
 def settled(self,cash):return cash+self.unsettled('BUY')-self.unsettled('SELL')
 def available(self,cash):return max(D(0),self.settled(cash)-self.unsettled('BUY')-self.reserve())
 def due(self,day):
  for x in self.ds[bisect.bisect_right(self.ds,day):]:
   d=date.fromisoformat(x)
   if d.year not in self.holidays:self.holidays[d.year]=bank_holidays(d.year)
   if d.weekday()<5 and d not in self.holidays[d.year]:return x
  return None
 def roll(self,day):
  done=[r for r in self.pending if r['due'] is not None and r['due']<=day]
  self.pending=[r for r in self.pending if r not in done]
  for r in done:self.settlement_records.append({**r,'amount':text(r['amount']),'settledObservedDate':day})
  return done
 def charges(self,day,notional,q,side):
  out={k:D(0) for k in ('commission','sec','taf')}
  if not q or self.zero:return out
  virtual=self.virtual(day)
  if self.profile=='STANDARD18':out['commission']=cent(D(18)+D('.015')*max(0,q-1000))
  else:
   promo=self.profile=='TTC_SELECTED' and virtual<=date(2027,2,28)
   out['commission']=cent(max(D(1) if promo else D(10),notional*(D('.0018') if promo else D('.0025'))))
  if side=='SELL':
   out['sec']=ceilcent(notional*D('.0000206'))
   if virtual>=date(2027,1,1):out['taf']=min(D('9.79'),max(D('.01'),ceilcent(q*D('.000195'))))
  return out
 def quote(self,day,price,q,side,slip):
  if self.zero:
   execution=price*(1+slip if side=='BUY' else 1-slip);notional=(q*execution).quantize(D('1e-8'));slippage=(q*price*slip).quantize(D('1e-8'))
  else:
   execution=(price*(1+slip if side=='BUY' else 1-slip)).quantize(D('.0001'),rounding=ROUND_HALF_UP);notional=cent(q*execution);slippage=abs(notional-q*price).quantize(D('1e-8'))
  return execution,notional,slippage,self.charges(day,notional,q,side)
 def max_buy(self,cash,price,budget,day,slip):
  spend=min(budget,self.available(cash));lo=0;hi=max(0,int((spend/price).to_integral_value(rounding=ROUND_FLOOR)))
  while lo<hi:
   mid=(lo+hi+1)//2;_,n,_,c=self.quote(day,price,mid,'BUY',slip)
   if n+sum(c.values())<=spend:lo=mid
   else:hi=mid-1
  return lo
 def trade(self,day,q,side,notional,charges,fill_id):
  if not q:return
  self.traded.add(self.virtual(day).strftime('%Y-%m'))
  for k,v in charges.items():self.totals[k]+=v
  amount=notional+sum(charges.values()) if side=='BUY' else notional-sum(charges.values())
  self.pending.append({'fillId':fill_id,'side':side,'tradeDate':day,'due':self.due(day),'amount':amount})
 def maintenance(self,day,qty):
  v=self.virtual(day);m=v.strftime('%Y-%m')
  if qty:self.held.add(m)
  if v.day!=calendar.monthrange(v.year,v.month)[1] or m not in self.remaining:return None
  amount=D(5) if m in self.held and m not in self.traded else D(0);self.remaining.remove(m);self.totals['custody']+=amount
  record={'date':day,'feeDate':v.isoformat(),'month':m,'amount':text(amount),'traded':m in self.traded,'held':m in self.held,'reserveAfter':text(self.reserve())};self.month_records.append(record)
  return record
 def daily(self,cash):return {'settled_cash_estimate':text(self.settled(cash)),'unsettled_buy_payable':text(self.unsettled('BUY')),'unsettled_sale_receivable':text(self.unsettled('SELL')),'custody_reserve':text(self.reserve()),'available_cash':text(self.available(cash))}
 def finish(self):
  return {'commission_cost':text(self.totals['commission']),'sec_cost':text(self.totals['sec']),'taf_cost':text(self.totals['taf']),'custody_cost':text(self.totals['custody']),'cash_interest':'0','tax_status':'PRE_PERSONAL_TAX','custody_months':self.month_records,'observed_settlements':self.settlement_records,'unobserved_settlements':[{**r,'amount':text(r['amount']),'status':'UNOBSERVED_AFTER_ACCOUNT_END'} for r in self.pending],'initial_custody_reserve':text(D(5*len(self.possible))),'fee_clock_anchor':ANCHOR.isoformat(),'settlement_model':'CONSERVATIVE_HISTORICAL_SESSION_AND_FEDERAL_HOLIDAY_NOT_BANK_CERTIFIED'}
