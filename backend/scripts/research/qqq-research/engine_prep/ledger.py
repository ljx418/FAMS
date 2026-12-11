"""Synthetic-only event account; immutable G1 monetary primitives reused."""
import importlib.util
from pathlib import Path
from datetime import date,timedelta
from decimal import Decimal,localcontext,ROUND_FLOOR
from strategy import Policy,CONFIGS,next_weekday,clean
spec=importlib.util.spec_from_file_location('_accepted_g1_money',Path(__file__).resolve().parent.parent/'g1_q0/engine.py');g1=importlib.util.module_from_spec(spec);spec.loader.exec_module(g1)
D=g1.D;fmt=g1.cashfmt;need=g1.require;Q=Decimal('1e-8')
def q8(x):return x.quantize(Q)
def max_target(cash,qty,receivable,price,weight,fee):
 need(0<=weight<=1 and cash>=0 and qty>=0 and price>0,'TARGET_INPUT')
 hi=qty+int((cash/(price*(1+fee))).to_integral_value(rounding=ROUND_FLOOR));lo=0
 def feasible(q):
  change=q-qty;after=cash-q8(change*price*(1+fee)) if change>=0 else cash+q8(-change*price*(1-fee));return after>=0 and q*price<=weight*(after+q*price+receivable)
 while lo<hi:
  m=(lo+hi+1)//2
  if feasible(m):lo=m
  else:hi=m-1
 need(feasible(lo),'NO_FEASIBLE_TARGET');return lo

def run(data,plan):
 with localcontext() as ctx:
  ctx.prec=40
  return _run(data,plan)
def _run(data,plan):
 config=plan['config'];symbol='SPY' if config=='SPY_BH' else 'QQQ';capital=D(plan.get('capital','5000'));fee=D(plan.get('fee','.0005'));start=plan['entry'];end=plan.get('end');sessions=data['sessions'];limit=end or sessions[-1]
 account={'schema':'qqq.engine.account.v1','synthetic':True,'config':config,'symbol':None if config=='CASH' else symbol,'currency':'USD','capital':fmt(capital),'slippage':str(fee),'plan':plan,'status':'INITIALIZING','reason':None,'orders':[],'fills':[],'events':[],'signals':[],'daily':[],'receivables_end':[],'slippage_cost':'0.00000000'}
 cash=q8(capital);qty=0;average=Decimal(0);pending={};cost=Decimal(0);policy=Policy(config);history=[];factor=Decimal(1)
 def rights():return sum((v['amount'] for v in pending.values()),Decimal(0))
 def event(day,phase,kind,source,**fields):
  need(cash>=0 and type(qty) is int and qty>=0 and rights()>=0,'NEGATIVE_ACCOUNT')
  account['events'].append({'id':'E'+str(len(account['events'])+1).zfill(6),'date':day,'phase':phase,'kind':kind,'source':source,**clean(fields),'cash_after':fmt(cash),'shares_after':qty,'receivable_after':fmt(rights()),'average_cost_after':str(average)})
 def order(actions,decision,phase,target,terminal=False):
  result=[]
  for side in ('SELL','BUY','TARGET'):
   legs=[a for a in actions if ('SELL' if a['type'].startswith('SELL') else 'BUY' if a['type']=='BUY_BUDGET' else 'TARGET')==side]
   if legs:
    o={'id':'O'+str(len(account['orders'])+1).zfill(6),'decision_date':decision,'decision_phase':phase,'session':target,'execution_phase':'CLOSE' if terminal else 'OPEN','duration':'DAY','side':side,'legs':legs,'status':'PLANNED','terminal':terminal};account['orders'].append(o);result.append(o)
  return result
 def signal(actions,decision,phase):
  account['signals'].append({'date':decision,'phase':phase,'config':config,'actions':clean(actions),'state':clean(policy.state),'factor':str(factor),'average_cost_raw':str(average)})
 def fill(o,leg,quantity,side,price,day,phase):
  nonlocal cash,qty,average,cost
  need(type(quantity) is int and quantity>=0 and (side=='BUY' or quantity<=qty),'OVERSELL_OR_QUANTITY')
  if not quantity:return {'tag':leg['tag'],'quantity':0,'status':'ZERO_QUANTITY'}
  execution=price*(1+fee if side=='BUY' else 1-fee);notional=q8(quantity*execution);slip=q8(quantity*price*fee)
  if side=='BUY':
   need(notional<=cash,'NEGATIVE_CASH');average=(average*qty+notional)/(qty+quantity);cash-=notional;qty+=quantity
  else:cash+=notional;qty-=quantity;average=average if qty else Decimal(0)
  cost+=slip;f={'id':'F'+str(len(account['fills'])+1).zfill(6),'order_id':o['id'],'tag':leg['tag'],'date':day,'phase':phase,'side':side,'quantity':quantity,'reference_price':str(price),'execution_price':str(execution),'notional':fmt(notional),'slippage_cost':fmt(slip),'commission':'0.00000000','cash_delta':fmt(-notional if side=='BUY' else notional)};account['fills'].append(f);event(day,40 if phase=='OPEN' else 50,side,o['id'],fill_id=f['id'],tag=leg['tag'],quantity=quantity,notional=fmt(notional));return {'tag':leg['tag'],'quantity':quantity,'status':'FILLED'}
 def execute(o,price,day):
  out=[]
  for leg in o['legs']:
   typ=leg['type'];side='SELL'
   if typ=='TARGET':
    q=max_target(cash,qty,rights(),price,D(leg['weight']),fee);side='BUY' if q>qty else 'SELL';n=abs(q-qty)
   elif typ=='SELL_ALL':n=qty
   elif typ=='SELL_PCT':n=int((Decimal(qty)*D(leg['fraction'])).to_integral_value(rounding=ROUND_FLOOR))
   else:
    side='BUY';budget=min(cash,capital*D(leg['fraction']));n=int((budget/(price*(1+fee))).to_integral_value(rounding=ROUND_FLOOR))
   out.append(fill(o,leg,n,side,price,day,o['execution_phase']))
  o['leg_results']=out;o['status']='FILLED' if any(x['quantity'] for x in out) else 'NO_TRADE'
 try:
  need(config in CONFIGS and capital>0 and 0<=fee<1,'PLAN_INPUT')
  need(data.get('schema')=='qqq.engine.synthetic.v1' and data.get('synthetic') is True and data.get('provenance')=='GENERATED_NO_MARKET_INPUTS','NON_SYNTHETIC_INPUT')
  if config!='CASH':need(set(data['bars'])<= {'QQQ','SPY'} and symbol in data['bars'],'SYMBOL')
  need(sessions==sorted(set(sessions)) and start in sessions and (end is None or end in sessions) and start<=limit,'CALENDAR_PLAN')
  for day in sessions:g1.iso(day)
  bars={} if config=='CASH' else {b['date']:b for b in data['bars'][symbol]}
  if config!='CASH':need(len(bars)==len(data['bars'][symbol]),'DUPLICATE_BAR')
  actions=[] if config=='CASH' else [e for e in data['events'] if e['symbol']==symbol]
  ids=[(e['source'],e['symbol'],e['id']) for e in actions];need(len(ids)==len(set(ids)),'DUPLICATE_EVENT')
  need(all(e['kind'] in ('SPLIT','DIVIDEND') and e['date'] in sessions for e in actions),'EVENT_DATE_OR_KIND')
  for e in actions:
   if e['kind']=='SPLIT':need(type(e['numerator']) is int and type(e['denominator']) is int and e['numerator']>0 and e['denominator']>0,'SPLIT_RATIO')
   else:
    need(D(e['amount'])>0,'DIVIDEND_AMOUNT')
    if e['pay'] is not None:g1.iso(e['pay']);need(e['pay']>=e['date'],'PAY_BEFORE_EX')
  for day in sessions:
   if day>=start:break
   for e in actions:
    if e['kind']=='SPLIT' and e['date']==day:factor*=Decimal(e['numerator'])/e['denominator']
   if config in ('Q1','Q2','Q3','S0','S1','S2'):
    need(day in bars and D(bars[day]['close'])>0,'BLOCKED_WARMUP');history.append((day,D(bars[day]['close'])*factor))
  exit_orders=order([{'type':'SELL_ALL','tag':'PREPLANNED_EXIT'}],None,'PRE_ENTRY_PLAN',end,True)
  initial,decision=policy.initialize(history,capital,factor,qty,average);signal(initial,decision,'PRE_ENTRY_COMPLETED_SESSION');queue=order(initial,decision,'PRE_ENTRY_COMPLETED_SESSION',start)
  cursor=date.fromisoformat(start)
  while cursor.isoformat()<=limit:
   day=cursor.isoformat()
   for e in sorted((e for e in actions if e['date']==day and e['kind']=='SPLIT'),key=lambda x:(x['source'],x['id'])):
    ratio=Decimal(e['numerator'])/e['denominator'];new=Decimal(qty)*ratio;need(new==new.to_integral_value(),'FRACTIONAL_SPLIT');qty=int(new);average=average/ratio if average else average;factor*=ratio;event(day,10,'SPLIT',e['id'],numerator=e['numerator'],denominator=e['denominator'])
   for e in sorted((e for e in actions if e['date']==day and e['kind']=='DIVIDEND'),key=lambda x:(x['source'],x['id'])):
    value=q8(qty*D(e['amount']));key=e['source']+':'+e['id']
    if value:pending[key]={'amount':value,'pay':e['pay'],'ex':day,'quantity':qty,'id':e['id']}
    event(day,20,'DIVIDEND_ACCRUAL',e['id'],amount=fmt(value),quantity=qty,pay=e['pay'])
    need(not value or e['pay'] is not None,'UNKNOWN_PAY_HELD')
   for key in sorted(k for k,v in pending.items() if v['pay']==day):
    value=pending.pop(key)['amount'];cash+=value;event(day,30,'DIVIDEND_PAYMENT',key,amount=fmt(value))
   if day in sessions:
    if config!='CASH':
     try:
      close=D(bars[day]['close']);need(close>0,'NONPOSITIVE_BAR')
      try:price=D(bars[day]['open']);need(price>0,'NONPOSITIVE_OPEN')
      except (ValueError,KeyError,TypeError):price=None
      need(price is not None or not any(o['session']==day for o in queue),'ACTIVE_OPEN_REQUIRED')
     except (ValueError,KeyError,TypeError):
      for o in queue:
       if o['session']==day:o['status']='EXPIRED_MISSING_OR_INVALID_OPEN'
      raise ValueError('MISSING_OR_INVALID_ACTIVE_BAR')
    else:price=close=Decimal(0)
    for o in sorted((o for o in queue if o['session']==day),key=lambda x:0 if x['side']=='SELL' else 1):execute(o,price,day)
    queue=[o for o in queue if o['session']!=day]
    if end is not None and day==end:
     for o in exit_orders:execute(o,close,day)
    mv=q8(qty*close);nav=q8(cash+mv+rights());event(day,60,'VALUATION','DAILY',securities=fmt(mv),total_nav=fmt(nav))
    account['daily'].append({'date':day,'open':str(price) if price is not None else None,'close':str(close),'cash':fmt(cash),'shares':qty,'securities':fmt(mv),'receivable':fmt(rights()),'total_nav':fmt(nav),'factor':str(factor)})
    if nav<=0:account['status']='BANKRUPT';break
    if config!='CASH':history.append((day,close*factor))
    if day!=end and config!='CASH':
     instructions=policy.decide(history,qty,average,factor)
     if instructions:signal(instructions,day,'CLOSE');queue.extend(order(instructions,day,'CLOSE',next_weekday(day)))
   cursor+=timedelta(days=1)
  if account['status']!='BANKRUPT':account['status']='CENSORED' if end is None else 'COMPLETE' if account['fills'] else 'NO_TRADE'
  for o in queue:
   if o['status']=='PLANNED':o['status']='UNOBSERVED_AFTER_DATA_END'
  if end is None:
   for o in exit_orders:o['status']='UNOBSERVED_TARGET_AFTER_DATA_END'
 except (ValueError,KeyError,TypeError,ArithmeticError) as exc:
  account['status']='BLOCKED_WARMUP' if 'WARMUP' in str(exc) else 'BLOCKED_INPUTS';account['reason']=str(exc)
  for o in account['orders']:
   if o['status']=='PLANNED':o['status']='CANCELLED_ACCOUNT_BLOCKED'
 account['receivables_end']=[{'source_id':k,**clean(v)} for k,v in sorted(pending.items())];account['slippage_cost']=fmt(cost);account['terminal_state']=clean(policy.state);return account
