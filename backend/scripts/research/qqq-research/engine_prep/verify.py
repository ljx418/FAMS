"""Independent rational event reconstruction; no producer finance imports."""
from fractions import Fraction as F
from datetime import date,timedelta
import math,statistics

STRATEGY_VERIFICATION_IMPLEMENTED=False

def insist(ok,why):
 if not ok:raise ValueError('VERIFY_'+why)
def money(v):return F(round(v*10**8),10**8)
def near(a,b,tol=F(1,10**6)):return abs(F(str(a))-b)<=tol

def blocked_order_states(data,plan,a):
 if not a['status'].startswith('BLOCKED'):return
 observed={r['date'] for r in a['daily']};remaining=[d for d in data['sessions'] if d>=plan['entry'] and (not observed or d>max(observed))];failed_day=remaining[0] if remaining else None
 for o in a['orders']:
  if o['session'] in observed:
   legs=[]
   for leg in o['legs']:
    fills=[f for f in a['fills'] if f['order_id']==o['id'] and f['tag']==leg['tag']];insist(len(fills)<=1,'BLOCKED_ORDER_FILL_SET');n=fills[0]['quantity'] if fills else 0;legs.append({'tag':leg['tag'],'quantity':n,'status':'FILLED' if n else 'ZERO_QUANTITY'})
   insist(o.get('leg_results')==legs and o['status']==('FILLED' if any(v['quantity'] for v in legs) else 'NO_TRADE'),'BLOCKED_EXECUTED_ORDER_STATUS')
  else:
   expired=a['reason']=='MISSING_OR_INVALID_ACTIVE_BAR' and not o['terminal'] and o['session']==failed_day
   insist(o['status']==('EXPIRED_MISSING_OR_INVALID_OPEN' if expired else 'CANCELLED_ACCOUNT_BLOCKED') and 'leg_results' not in o,'BLOCKED_UNEXECUTED_ORDER_STATUS')

def ledger(data,plan,a,return_states=False):
 insist(a['plan']==plan and a['synthetic'] is True and a['currency']=='USD','PLAN_OR_SYNTHETIC')
 expected_symbol='SPY' if plan['config']=='SPY_BH' else 'QQQ';insist(a['symbol']==(None if plan['config']=='CASH' else expected_symbol),'SYMBOL')
 blocked_order_states(data,plan,a)
 if not a['events']:
  insist(a['status'].startswith('BLOCKED') and not a['fills'] and not a['daily'],'EMPTY_FAILURE');return {'emptyBlocked':True}
 bars={} if plan['config']=='CASH' else {r['date']:r for r in data['bars'][expected_symbol]};actions=[] if plan['config']=='CASH' else [e for e in data['events'] if e['symbol']==expected_symbol];lookup={e['id']:e for e in actions};cash=F(a['capital']);qty=0;average=F(0);receivables={};cost=F(0);fills={f['id']:f for f in a['fills']};orders={o['id']:o for o in a['orders']};seen_fills=[];daily={r['date']:r for r in a['daily']};seen_daily=[];last=None;phase=-1;corporate=[];open_states={};close_states={};daily_states={}
 for e in a['events']:
  d=e['date'];p=e['phase'];insist(last is None or d>=last,'EVENT_CHRONOLOGY');insist(d!=last or p>=phase,'EVENT_PHASE_ORDER');last=d;phase=p;kind=e['kind']
  if p>=40 and d not in open_states:open_states[d]=(cash,qty,sum((v[0] for v in receivables.values()),F(0)),average)
  if p>=50 and d not in close_states:close_states[d]=(cash,qty,sum((v[0] for v in receivables.values()),F(0)),average)
  if kind=='SPLIT':
   source=lookup[e['source']];insist(source['kind']=='SPLIT' and source['date']==d and p==10,'SPLIT_SOURCE');new=F(qty)*source['numerator']/source['denominator'];insist(new.denominator==1,'FRACTIONAL_SPLIT');qty=int(new);average=average*source['denominator']/source['numerator'];corporate.append(('SPLIT',source['id']))
  elif kind=='DIVIDEND_ACCRUAL':
   source=lookup[e['source']];insist(source['date']==d and source['kind']=='DIVIDEND' and p==20 and e['quantity']==qty and e['pay']==source['pay'],'DIVIDEND_RIGHTS');amount=money(qty*F(source['amount']));insist(near(e['amount'],amount,0),'DIVIDEND_AMOUNT')
   if amount:receivables[source['source']+':'+source['id']]=(amount,source['pay'],source['id'],d,qty)
   corporate.append(('DIVIDEND',source['id']))
  elif kind=='DIVIDEND_PAYMENT':
   v=receivables.pop(e['source']);insist(v[1]==d and p==30 and near(e['amount'],v[0],0),'PAY_SOURCE_OR_TIME');cash+=v[0]
  elif kind in ('BUY','SELL'):
   f=fills[e['fill_id']];insist(f['id'] not in seen_fills and f['order_id']==e['source'] and f['date']==d and f['side']==kind and f['tag']==e['tag'],'FILL_EVENT_IDENTITY');seen_fills.append(f['id']);o=orders[f['order_id']];insist(o['session']==d and o['execution_phase']==f['phase'],'ORDER_TARGET');insist(o['decision_phase']=='PRE_ENTRY_COMPLETED_SESSION' and (o['decision_date'] is None or o['decision_date']<d) or o['terminal'] and o['decision_phase']=='PRE_ENTRY_PLAN' or o['decision_phase']=='CLOSE' and o['decision_date']<d,'NO_SAME_BAR')
   if f['phase']=='CLOSE':insist(o['terminal'] and d==plan['end'] and p==50,'PREPLANNED_EXIT')
   else:insist(p==40,'OPEN_PHASE')
   ref=F(bars[d]['open' if f['phase']=='OPEN' else 'close']);fee=F(a['slippage']);n=f['quantity'];insist(type(n) is int and n>0 and (kind=='BUY' or n<=qty),'NO_OVERSELL');execution=ref*(1+fee if kind=='BUY' else 1-fee);notional=money(n*execution);slip=money(n*ref*fee);insist(near(f['reference_price'],ref,0) and near(f['execution_price'],execution,0) and near(f['notional'],notional,0) and near(f['slippage_cost'],slip,0) and F(f['commission'])==0,'PRICE_NOTIONAL_COST')
   if kind=='BUY':insist(notional<=cash,'NO_CREDIT');average=(average*qty+notional)/(qty+n);cash-=notional;qty+=n
   else:cash+=notional;qty-=n;average=average if qty else F(0)
   cost+=slip;insist(near(f['cash_delta'],-notional if kind=='BUY' else notional,0),'CASH_DEBIT_ONCE')
  elif kind=='VALUATION':
   r=daily[d];expected_open=F(0)
   if plan['config']!='CASH':
    try:expected_open=F(bars[d]['open']);expected_open=expected_open if expected_open>0 else None
    except (ValueError,KeyError,TypeError,ZeroDivisionError):expected_open=None
   factor=F(1)
   for source in actions:
    if source['kind']=='SPLIT' and source['date']<=d:factor*=F(source['numerator'],source['denominator'])
   insist((r['open'] is None if expected_open is None else F(r['open'])==expected_open) and F(r['close'])==(F(0) if plan['config']=='CASH' else F(bars[d]['close'])) and F(r['factor'])==factor,'DAILY_SOURCE_PRICE_FACTOR')
   insist(d in daily and p==60,'DAILY_EXACT_SET');r=daily[d];close=F(0) if plan['config']=='CASH' else F(bars[d]['close']);mv=money(qty*close);nav=cash+mv+sum((v[0] for v in receivables.values()),F(0));insist(r['shares']==qty and near(r['cash'],cash,0) and near(r['securities'],mv,0) and near(r['receivable'],sum((v[0] for v in receivables.values()),F(0)),0) and near(r['total_nav'],nav,0),'DAILY_RECONSTRUCTION');insist(near(e['securities'],mv,0) and near(e['total_nav'],nav,0),'VALUATION_EVENT');seen_daily.append(d);daily_states[d]=(cash,qty,sum((v[0] for v in receivables.values()),F(0)),average)
  else:raise ValueError('VERIFY_UNKNOWN_EVENT')
  insist(cash>=0 and qty>=0 and near(e['cash_after'],cash,0) and e['shares_after']==qty and near(e['receivable_after'],sum((v[0] for v in receivables.values()),F(0)),0) and near(e['average_cost_after'],average,F(1,10**24)),'EVENT_STATE')
 insist(seen_fills==[f['id'] for f in a['fills']] and seen_daily==[r['date'] for r in a['daily']],'FILL_DAILY_EXACT_SET')
 cutoff=a['events'][-1]['date'];expected=[(e['kind'],e['id']) for e in sorted(actions,key=lambda e:(e['date'],10 if e['kind']=='SPLIT' else 20,e['source'],e['id'])) if plan['entry']<=e['date']<=cutoff];insist(corporate==expected if a['status'] in ('COMPLETE','NO_TRADE','CENSORED') else corporate==expected[:len(corporate)],'CORPORATE_ACTION_EXACT_SET')
 if a['status'] in ('COMPLETE','NO_TRADE'):
  insist(seen_daily==[d for d in data['sessions'] if plan['entry']<=d<=plan['end']] and qty==0,'COMPLETE_WINDOW_EXIT')
  insist(all(v[1] is None or v[1]>plan['end'] for v in receivables.values()),'PAYMENT_NOT_OMITTED')
  insist((a['status']=='NO_TRADE')==(not a['fills']),'NO_TRADE_RETAINED')
 insist(near(a['slippage_cost'],cost,0),'TOTAL_COST')
 expected_unpaid=[{'source_id':k,'amount':v[0],'pay':v[1],'id':v[2],'ex':v[3],'quantity':v[4]} for k,v in sorted(receivables.items())];insist(len(a['receivables_end'])==len(expected_unpaid),'END_R_COUNT')
 for actual,expected in zip(a['receivables_end'],expected_unpaid):
  insist(all(near(actual[k],v,0) if k=='amount' else actual[k]==v for k,v in expected.items()),'END_R_DETAILS')
 if return_states:return open_states,close_states,daily_states
 return {'verdict':'INDEPENDENT_FRACTION_EVENT_RECONSTRUCTION_PASSED','dailyRows':len(seen_daily),'fills':len(seen_fills),'cost':str(cost),'maxMoneyDelta':'0','syntheticOnly':True}

# Separate signal and execution observer, using Fraction rather than producer math.
def next_day(s):
 d=date.fromisoformat(s)+timedelta(days=1)
 while d.weekday()>4:d+=timedelta(days=1)
 return d.isoformat()
def last_month_day(s):return next_day(s)[:7]!=s[:7]
def same_actions(actual,expected):
 insist(len(actual)==len(expected),'ACTION_COUNT')
 for a,b in zip(actual,expected):
  insist(set(a)==set(b),'ACTION_FIELDS')
  for k,v in b.items():insist(F(a[k])==F(v) if k in ('fraction','weight') else a[k]==v,'ACTION_RULE_'+k)

def policy_and_orders(data,plan,a):
 if a['status'] not in ('COMPLETE','NO_TRADE','CENSORED'):return {'scope':'partial failure checked by mechanism and financial replay'}
 from decimal import Decimal,localcontext,ROUND_HALF_EVEN
 opening,closing,daily=ledger(data,plan,a,True);c=plan['config'];symbol='SPY' if c=='SPY_BH' else 'QQQ';bar={} if c=='CASH' else {r['date']:r for r in data['bars'][symbol]};actions=[e for e in data['events'] if e['symbol']==symbol] if c!='CASH' else [];factor=F(1);hist=[];expected_signals=[];spec={'H':None,'L':None,'armed':False,'terminated':False,'buys':set(),'sells':set(),'tp1':False,'tp2':False,'cancel_buys':False,'trend':False}
 weights={'STATIC_0256892_BH':F('.256892'),'STATIC_0256892_M':F('.256892'),'STATIC_050_M':F('.5'),'STATIC_090_M':F('.9')}
 def scalar(v):return None if v is None else F(v)
 def snapshot(ins,day,phase):expected_signals.append({'actions':ins,'date':day,'phase':phase,'factor':factor,'state':{k:set(v) if isinstance(v,set) else v for k,v in spec.items()}})
 def choose(h,qty,average,initial=False):
  s=spec;d,p=h[-1]
  if s['terminated'] or c in ('CASH','Q0','SPY_BH','STATIC_0256892_BH'):return []
  if c in weights:return [{'type':'TARGET','tag':'MONTH_END','weight':weights[c]}] if last_month_day(d) else []
  if c in ('Q1','Q2','Q3'):
   if not initial and not last_month_day(d):return []
   insist(len(h)>=200,'WARMUP_REQUIRED');mean=sum((x for _,x in h[-200:]),F(0))/200
   if c=='Q2':
    if p/mean>F('1.01'):s['trend']=True
    elif p/mean<F('.99'):s['trend']=False
   else:s['trend']=p>mean
   w=F(int(s['trend']))
   if c=='Q3' and w:
    rr=[h[j][1]/h[j-1][1]-1 for j in range(len(h)-20,len(h))];mu=sum(rr,F(0))/20;variance=sum(((r-mu)**2 for r in rr),F(0))/19
    if variance:
     with localcontext() as ctx:
      ctx.prec=60;v=(Decimal(variance.numerator)/Decimal(variance.denominator)*252).sqrt();w=F(str(min(Decimal(1),Decimal('.15')/v).quantize(Decimal('1e-18'),rounding=ROUND_HALF_EVEN)))
   return [{'type':'TARGET','tag':'INITIAL_MONTH_END' if initial else 'MONTH_END','weight':w}]
  if not s['armed']:s['H']=max(s['H'],p)
  if c!='S2' and s['armed'] and p>=s['H']:s['terminated']=True;s['cancel_buys']=True;return [{'type':'SELL_ALL','tag':'H_RECOVERY'}]
  if s['armed'] and (s['L'] is None or p<s['L']):s['L']=p;s['sells']=set()
  out=[]
  if c=='S2' and qty and average:
   first=not s['tp1'] and p>=average*factor*F('1.2');second=not s['tp2'] and p>=average*factor*F('1.35')
   if first or second:
    s['cancel_buys']=True
    if second:s['tp1']=True;s['tp2']=True;s['terminated']=True;out.append({'type':'SELL_ALL','tag':'TP1_TP2' if first else 'TP2'})
    else:s['tp1']=True;out.append({'type':'SELL_PCT','tag':'TP1','fraction':F('.6')})
  if c in ('S0','S1') and s['armed']:
   maximum=int((p/s['L']-1)*5)
   for k in range(1,maximum+1):
    if k not in s['sells']:s['sells'].add(k);out.append({'type':'SELL_PCT','tag':'REBOUND_'+str(k),'fraction':F('.15')})
  if c=='S0':levels=[(F(30+5*k,100),F(1,10)) for k in range(9)]
  elif c=='S1':levels=[(F(x,100),F(y,100)) for x,y in [(15,5),(20,5),(25,5),(30,10),(35,10),(40,10),(45,5)]]
  else:levels=[(F(1,10),F('.161304')),(F(1,5),F('.095588'))]
  for k,(threshold,fraction) in enumerate(levels):
   if not s['cancel_buys'] and k not in s['buys'] and 1-p/s['H']>=threshold:
    s['buys'].add(k)
    if not s['armed']:s['armed']=True;s['L']=p
    out.append({'type':'BUY_BUDGET','tag':'DIP_'+str(k),'fraction':fraction})
  return out
 for d in data['sessions']:
  if d>=plan['entry']:break
  for e in actions:
   if e['kind']=='SPLIT' and e['date']==d:factor*=F(e['numerator'],e['denominator'])
  if c in ('Q1','Q2','Q3','S0','S1','S2'):hist.append((d,F(bar[d]['close'])*factor))
 if c=='CASH':initial=[];decision=None
 elif c in ('Q0','SPY_BH'):initial=[{'type':'BUY_BUDGET','tag':'ENTRY','fraction':F(1)}];decision=None
 elif c=='STATIC_0256892_BH':initial=[{'type':'BUY_BUDGET','tag':'ENTRY','fraction':weights[c]}];decision=None
 elif c in weights:initial=[{'type':'TARGET','tag':'ENTRY','weight':weights[c]}];decision=None
 elif c.startswith('S'):spec['H']=max(p for d,p in hist);initial=choose(hist,0,F(0),True);decision=hist[-1][0]
 else:
  indices=[i for i,(d,p) in enumerate(hist) if last_month_day(d)];i=indices[-1];initial=choose(hist[:i+1],0,F(0),True);decision=hist[i][0]
 snapshot(initial,decision,'PRE_ENTRY_COMPLETED_SESSION')
 for row in a['daily']:
  d=row['date']
  for e in actions:
   if e['kind']=='SPLIT' and e['date']==d:factor*=F(e['numerator'],e['denominator'])
  if c!='CASH':hist.append((d,F(bar[d]['close'])*factor))
  if c!='CASH' and d!=plan['end']:
   ins=choose(hist,daily[d][1],daily[d][3])
   if ins:snapshot(ins,d,'CLOSE')
 insist(len(a['signals'])==len(expected_signals),'SIGNAL_EXACT_SET')
 for actual,expected in zip(a['signals'],expected_signals):
  expected_average=F(0) if expected['phase']=='PRE_ENTRY_COMPLETED_SESSION' else daily[expected['date']][3]
  insist(near(actual['average_cost_raw'],expected_average,F(1,10**24)),'SIGNAL_AVERAGE_COST')
  insist(actual['date']==expected['date'] and actual['phase']==expected['phase'] and actual['config']==c and F(actual['factor'])==expected['factor'],'SIGNAL_TIME_FACTOR');same_actions(actual['actions'],expected['actions']);state=actual['state'];expected_state=expected['state']
  for k,v in expected_state.items():
   if k in ('H','L'):insist(scalar(state[k])==v,'SIGNAL_CAUSAL_'+k)
   elif isinstance(v,set):insist(state[k]==sorted(v),'SIGNAL_CONSUMPTION_'+k)
   else:insist(state[k]==v,'SIGNAL_STATE_'+k)
 expected_orders=[{'id':'O000001','decision_date':None,'decision_phase':'PRE_ENTRY_PLAN','session':plan['end'],'execution_phase':'CLOSE','duration':'DAY','side':'SELL','legs':[{'type':'SELL_ALL','tag':'PREPLANNED_EXIT'}],'terminal':True}]
 for signal in expected_signals:
  for side in ('SELL','BUY','TARGET'):
   legs=[leg for leg in signal['actions'] if ('SELL' if leg['type'].startswith('SELL') else 'BUY' if leg['type']=='BUY_BUDGET' else 'TARGET')==side]
   if legs:expected_orders.append({'id':'O'+str(len(expected_orders)+1).zfill(6),'decision_date':signal['date'],'decision_phase':signal['phase'],'session':plan['entry'] if signal['phase']=='PRE_ENTRY_COMPLETED_SESSION' else next_day(signal['date']),'execution_phase':'OPEN','duration':'DAY','side':side,'legs':legs,'terminal':False})
 insist(len(expected_orders)==len(a['orders']),'ORDER_EXACT_SET')
 for actual,expected in zip(a['orders'],expected_orders):
  for k,v in expected.items():
   if k!='legs':insist(actual[k]==v,'ORDER_RULE_'+k)
  same_actions(actual['legs'],expected['legs'])
 insist(set(a['terminal_state'])==set(spec),'TERMINAL_STATE_FIELDS')
 for k,v in spec.items():
  observed=a['terminal_state'][k]
  insist(scalar(observed)==v if k in ('H','L') else observed==sorted(v) if isinstance(v,set) else observed==v,'TERMINAL_STATE_'+k)
 observed_dates={r['date'] for r in a['daily']}
 for o in a['orders']:
  if o['session'] not in observed_dates:
   insist(a['status']=='CENSORED' and o['status']==('UNOBSERVED_TARGET_AFTER_DATA_END' if o['terminal'] else 'UNOBSERVED_AFTER_DATA_END') and 'leg_results' not in o,'UNOBSERVED_ORDER_STATUS')
 def feasible_target(cash,q,R,p,w,fee):
  upper=q+int(cash/(p*(1+fee)));low=0
  def ok(n):
   delta=n-q;after=cash-money(delta*p*(1+fee)) if delta>=0 else cash+money(-delta*p*(1-fee));return after>=0 and n*p<=w*(after+n*p+R)
  while low<upper:
   guess=(upper+low+1)//2
   if ok(guess):low=guess
   else:upper=guess-1
  insist(ok(low),'TARGET_EXISTS');return low
 for d in a['daily']:
  day=d['date'];fee=F(a['slippage']);capital=F(a['capital'])
  for phase,state in [('OPEN',opening[day]),('CLOSE',closing[day])]:
   cash,q,R,avg=state;px=F(0) if c=='CASH' or phase=='OPEN' and not any(o['session']==day and o['execution_phase']=='OPEN' for o in a['orders']) else F(bar[day]['open' if phase=='OPEN' else 'close'])
   todays=[o for o in a['orders'] if o['session']==day and o['execution_phase']==phase];todays.sort(key=lambda o:0 if o['side']=='SELL' else 1)
   for o in todays:
    expected_legs=[]
    for leg in o['legs']:
     typ=leg['type'];side='SELL'
     if typ=='BUY_BUDGET':side='BUY';n=int(min(cash,capital*F(leg['fraction']))/(px*(1+fee)))
     elif typ=='SELL_ALL':n=q
     elif typ=='SELL_PCT':n=int(q*F(leg['fraction']))
     else:
      desired=feasible_target(cash,q,R,px,F(leg['weight']),fee);side='BUY' if desired>q else 'SELL';n=abs(desired-q)
     expected_legs.append({'tag':leg['tag'],'quantity':n,'status':'FILLED' if n else 'ZERO_QUANTITY'});observed=[f for f in a['fills'] if f['order_id']==o['id'] and f['tag']==leg['tag']];insist(len(observed)==int(n>0) and (not n or observed[0]['quantity']==n and observed[0]['side']==side),'LEG_MAX_INTEGER_OR_PERCENT')
     if n:
      notional=money(n*px*(1+fee if side=='BUY' else 1-fee));cash+=notional if side=='SELL' else -notional;q+=n if side=='BUY' else -n
    insist(o['leg_results']==expected_legs and o['status']==('FILLED' if any(x['quantity'] for x in expected_legs) else 'NO_TRADE'),'LEG_EXECUTION_STATUS')
 return {'verdict':'INDEPENDENT_POLICY_ORDER_QUANTITY_PASSED','signals':len(expected_signals),'orders':len(expected_orders),'syntheticOnly':True}

def _numeric(value,expected,key):
 if expected is None:insist(value is None,'METRIC_NULL_'+key)
 elif isinstance(expected,list):
  insist(isinstance(value,list) and len(value)==len(expected),'METRIC_INTERVAL_'+key)
  for i,(a,b) in enumerate(zip(value,expected)):_numeric(a,b,key+str(i))
 else:insist(value is not None and abs(float(value)-expected)<=1e-9+1e-9*abs(expected),'METRIC_'+key)

def metric_values(a):
 vals=[F(r['total_nav']) for r in a['daily']];v0=F(a['capital']);rr=[];prior=v0;peak=v0;draw=[]
 for v in vals:rr.append(float(v/prior-1) if prior>0 else None);prior=v;peak=max(peak,v);draw.append(float(v/peak-1))
 n=len(rr);defined=all(r is not None for r in rr);mu=statistics.mean(rr) if defined else None;sd=statistics.stdev(rr) if defined and n>1 else None;down=math.sqrt(statistics.mean(min(r,0)**2 for r in rr)) if defined else None;mdd=min([0.]+draw);days=(date.fromisoformat(a['daily'][-1]['date'])-date.fromisoformat(a['daily'][0]['date'])).days;cagr=math.expm1(math.log(float(vals[-1]/v0))*365.2425/days) if days and min(vals)>0 else None;loss=sorted(-r for r in rr) if defined else [];tail=math.ceil(.05*n);mean_nav=statistics.mean(float(v) for v in vals);turn=sum(float(F(f['notional'])) for f in a['fills'])/mean_nav if mean_nav>0 else None;gross=vals[-1]-v0+F(a['slippage_cost'])
 values={'total_return':float(vals[-1]/v0-1),'cagr':cagr,'mdd':mdd,'annual_volatility':sd*math.sqrt(252) if sd is not None else None,'sharpe_rf0':mu/sd*math.sqrt(252) if sd else None,'sortino_mar0':mu/down*math.sqrt(252) if down else None,'calmar':cagr/abs(mdd) if cagr is not None and mdd else None,'var95':loss[math.ceil(.95*n)-1] if defined else None,'cvar95':statistics.mean(loss[-tail:]) if defined else None,'ulcer_index':math.sqrt(statistics.mean((100*d)**2 for d in draw)),'mean_equity_exposure':statistics.mean(float(F(r['securities'])/F(r['total_nav'])) for r in a['daily']) if min(vals)>0 else None,'one_way_turnover':turn,'annualized_one_way_turnover':turn*365.2425/days if turn is not None and days else None,'gross_profit_actual_fills_cost_addback':float(gross),'fee_to_gross_profit':float(F(a['slippage_cost'])/gross) if gross>0 else None}
 return values,rr,days,tail

def risk(a):
 m=a['metrics'];insist(m['synthetic'] is True and m['status']==a['status'] and m['n_sessions']==len(a['daily']) and m['n_daily_returns']==len(a['daily']),'METRIC_STATUS_N')
 if a['status'] not in ('COMPLETE','NO_TRADE','BANKRUPT'):insist(m['complete_account_metrics'] is None and m['reason']=='INCOMPLETE_ACCOUNT_'+a['status'],'INCOMPLETE_NOT_METRICS');return {'scope':'incomplete account retained'}
 expected,rr,days,tail=metric_values(a)
 for k,v in expected.items():
  _numeric(m[k],v,k)
  if v is None:insist(k in m['null_reasons'] and bool(m['null_reasons'][k]),'NULL_REASON_'+k)
 for k,v in {'start':a['daily'][0]['date'],'end':a['daily'][-1]['date'],'natural_days':days,'cvar_tail_count':tail,'initial_capital':a['capital'],'final_total_nav':a['daily'][-1]['total_nav'],'final_cash':a['daily'][-1]['cash'],'final_securities':a['daily'][-1]['securities'],'final_receivable':a['daily'][-1]['receivable'],'slippage_cost_usd':a['slippage_cost'],'commission_usd':'0.00000000','rf':'0','cash_interest':'0'}.items():insist(m[k]==v,'METRIC_METADATA_'+k)
 # Independently enumerate contiguous underwater blocks from the NAV sequence.
 v0=F(a['capital']);peak=v0;pi=-1;expected_episodes=[];i=0;ds=[r['date'] for r in a['daily']];values=[F(r['total_nav']) for r in a['daily']]
 while i<len(values):
  if values[i]>=peak:peak=values[i];pi=i;i+=1;continue
  first=i;j=i
  while j<len(values) and values[j]<peak:j+=1
  trough=min(range(first,j),key=lambda t:values[t]);pd=ds[pi] if pi>=0 else a['plan']['entry'];td=ds[trough];recovered=j<len(values);rd=ds[j] if recovered else None;diff=lambda p,q:(date.fromisoformat(q)-date.fromisoformat(p)).days
  expected_episodes.append({'peak_date':pd,'peak_index':pi,'peak_value':float(peak),'first_underwater_date':ds[first],'trough_date':td,'trough_index':trough,'trough_value':float(values[trough]),'recovery_date':rd,'recovery_index':j if recovered else None,'right_censored':not recovered,'peak_to_trough_calendar_days':diff(pd,td),'peak_to_trough_sessions':trough-pi,'trough_to_recovery_calendar_days':diff(td,rd) if recovered else None,'trough_to_recovery_sessions':j-trough if recovered else None,'total_underwater_calendar_days':diff(pd,rd) if recovered else None,'total_underwater_sessions':j-pi if recovered else None,'observed_underwater_calendar_days':diff(pd,rd or ds[-1]),'observed_underwater_sessions':(j if recovered else len(ds)-1)-pi});i=j
 insist(len(m['drawdown_episodes'])==len(expected_episodes),'DRAWDOWN_EPISODE_COUNT')
 for got,want in zip(m['drawdown_episodes'],expected_episodes):
  insist(set(got)==set(want),'DRAWDOWN_FIELDS')
  for k,v in want.items():
   if k.endswith('_value'):_numeric(got[k],v,k)
   else:insist(got[k]==v,'DRAWDOWN_'+k)
 return {'verdict':'INDEPENDENT_SCALAR_METRICS_AND_DRAWDOWNS_PASSED','n':len(rr),'tail':tail}

def benchmark(a,b,actual):
 insist(a['currency']==b['currency'] and F(a['slippage'])==F(b['slippage']),'BENCHMARK_PROFILE');insist([r['date'] for r in a['daily']]==[r['date'] for r in b['daily']],'BENCHMARK_DATES');insist(actual['n']==len(a['daily']) and actual['benchmark_config']==b['config'] and actual['synthetic'] is True,'BENCHMARK_METADATA')
 if a['status'] not in ('COMPLETE','NO_TRADE') or b['status'] not in ('COMPLETE','NO_TRADE'):
  insist(all(actual[k] is None for k in ('up_capture','down_capture','information_ratio','tracking_error','alpha_annual','beta','r_squared','alpha_annual_hac95','beta_hac95')),'BENCHMARK_INCOMPLETE');return
 y=metric_values(a)[1];x=metric_values(b)[1];n=len(x);want={}
 for key,selector in [('up_capture',lambda r:r>0),('down_capture',lambda r:r<0)]:
  pairs=[(u,v) for u,v in zip(y,x) if selector(v)];den=sum(v for u,v in pairs);want[key]=100*sum(u for u,v in pairs)/den if pairs and den else None
 spread=[u-v for u,v in zip(y,x)];sd=statistics.stdev(spread) if n>1 else None;want['tracking_error']=sd*math.sqrt(252) if sd is not None else None;want['information_ratio']=statistics.mean(spread)/sd*math.sqrt(252) if sd else None;mx=statistics.mean(x);my=statistics.mean(y);xc=[v-mx for v in x];xx=sum(v*v for v in xc);yy=sum((v-my)**2 for v in y)
 if n<=7 or not xx:want.update(alpha_annual=None,beta=None,r_squared=None,alpha_annual_hac95=None,beta_hac95=None)
 else:
  beta=sum((u-my)*v for u,v in zip(y,xc))/xx;alpha=my-beta*mx;e=[u-my-beta*v for u,v in zip(y,xc)];want.update(alpha_annual=252*alpha,beta=beta,r_squared=1-sum(v*v for v in e)/yy if yy else None)
  # Centered design has diagonal X'X; transform intercept variance afterwards.
  v00=sum(z*z for z in e);v01=sum(z*z*u for z,u in zip(e,xc));v11=sum(z*z*u*u for z,u in zip(e,xc))
  for k in range(1,min(5,n-1)+1):
   w=1-k/6
   for t in range(k,n):v00+=2*w*e[t]*e[t-k];v01+=w*e[t]*e[t-k]*(xc[t]+xc[t-k]);v11+=2*w*e[t]*e[t-k]*xc[t]*xc[t-k]
  v00/=n*n;v01/=n*xx;v11/=xx*xx;se_a=math.sqrt(max(0.,v00-2*mx*v01+mx*mx*v11));se_b=math.sqrt(max(0.,v11));z=1.959963984540054;want['alpha_annual_hac95']=[252*(alpha-z*se_a),252*(alpha+z*se_a)];want['beta_hac95']=[beta-z*se_b,beta+z*se_b]
 for k,v in want.items():
  _numeric(actual[k],v,k)
  if v is None:insist(k in actual['null_reasons'] and actual['null_reasons'][k],'BENCHMARK_NULL_REASON_'+k)
 return {'verdict':'INDEPENDENT_BENCHMARK_AND_CENTERED_HAC_PASSED','n':n}

STRATEGY_VERIFICATION_IMPLEMENTED=True

def identity(raw,expected):
 import hashlib
 insist(len(raw)==expected['bytes'] and hashlib.sha256(raw).hexdigest()==expected['sha256'],'INPUT_HASH_OR_LENGTH')

MECHANISM_IDS='micro_q0 flat_zero_fee flat_main_fee div_split_conservation first_day_ex same_day_ex_pay weekend_pay pay_after_exit unknown_pay_held unknown_pay_unheld duplicate_div duplicate_split fractional_split three_missing_open gap_minus30 v_rebound constant_year future_close_mutation future_split_mutation Q1_equal_SMA Q2_hysteresis Q3_zero_vol Q3_unchanged_weight_rebalance S0_budgets_not_reset S0_zero_quantity_consumes S1_H_recovery_priority S2_both_targets S2_first_leg_only S2_cancel_remaining_buys S2_split_invariance S_initial_deep_drawdown censored_end no_trade bad_hash bad_symbol non_synthetic_reject benchmark_misalignment bankruptcy_metrics metric_zero_denom end_rebound_invariance max_weight_solver next_open_no_samebar event_replay_tamper'.split()
CONFIGURATION_IDS=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH']
COMPARATORS={'Q1':'STATIC_050_M','Q2':'STATIC_050_M','Q3':'STATIC_050_M','S0':'STATIC_090_M','S1':'STATIC_050_M','S2':'STATIC_0256892_M'}
def artifacts(files):
 import json,hashlib
 manifest=json.loads(files['manifest.json']);insist(manifest['schema']=='qqq.engine.prep.synthetic.manifest.v1' and manifest['synthetic'] is True and manifest['QQQ1Accepted'] is False and manifest['QQQ2Accepted'] is False,'MANIFEST_SCOPE')
 plans=json.loads(files['inputs/plans.json']);data=json.loads(files['inputs/main.json']);insist(len(plans)==78 and len({(p['config'],p['entry'],p['months']) for p in plans})==78 and {p['config'] for p in plans}==set(CONFIGURATION_IDS) and {p['months'] for p in plans}=={12,24,36} and len({p['entry'] for p in plans})==2,'MAIN_MATRIX_IDENTITY')
 expected={'inputs/main.json','inputs/plans.json','summary.json','mechanism-results.json','report.md'}|{'accounts/'+p['config']+'_'+p['entry']+'_'+str(p['months'])+'.json' for p in plans}|{'mechanisms/'+n+'.json' for n in MECHANISM_IDS};insist(set(manifest['files'])==expected and set(files)==expected|{'manifest.json'},'PACKAGE_EXACT_SET')
 for n,v in manifest['files'].items():identity(files[n],v)
 insist(data['synthetic'] is True and data['provenance']=='GENERATED_NO_MARKET_INPUTS','SYNTHETIC_INPUT_HEADER');summaries=[];accounts={};recorded=[]
 for p in plans:
  name=p['config']+'_'+p['entry']+'_'+str(p['months']);record=json.loads(files['accounts/'+name+'.json']);a=record['account'];insist(record['synthetic'] is True and record['plan']==p and a['plan']==p and a['status'] in ('COMPLETE','NO_TRADE'),'ACCOUNT_STATUS_OR_PLAN');ledger(data,p,a);policy_and_orders(data,p,a);risk(a);accounts[name]=a;recorded.append({'id':name,'config':p['config'],'months':p['months'],'entry':p['entry'],'status':a['status'],'dailyRows':len(a['daily']),'fills':len(a['fills']),'signals':len(a['signals'])})
 for p in plans:
  a=accounts[p['config']+'_'+p['entry']+'_'+str(p['months'])];comparators={'Q0'}|({COMPARATORS[p['config']]} if p['config'] in COMPARATORS else set());insist(set(a['comparisons'])==comparators,'BENCHMARK_SET')
  for c in comparators:b=accounts[c+'_'+p['entry']+'_'+str(p['months'])];benchmark(a,b,a['comparisons'][c])
 failures={'unknown_pay_held':'UNKNOWN_PAY_HELD','duplicate_div':'DUPLICATE_EVENT','duplicate_split':'DUPLICATE_EVENT','fractional_split':'FRACTIONAL_SPLIT','three_missing_open':'MISSING_OR_INVALID_ACTIVE_BAR','bad_symbol':'SYMBOL','non_synthetic_reject':'NON_SYNTHETIC_INPUT'}
 for name in MECHANISM_IDS:
  record=json.loads(files['mechanisms/'+name+'.json']);insist(record['id']==name and record['synthetic'] is True,'MECHANISM_ID');result=record['result'];a=result['account'];p=result['plan'];d=result['fixture'];insist(a['plan']==p,'MECHANISM_PLAN')
  if name in failures:insist(a['status']=='BLOCKED_INPUTS' and a['reason']==failures[name],'EXPECTED_BLOCKED_MECHANISM')
  elif name=='censored_end':insist(a['status']=='CENSORED' and p['end'] is None,'CENSORED_MECHANISM')
  else:insist(a['status'] in ('COMPLETE','NO_TRADE'),'POSITIVE_MECHANISM_STATUS')
  ledger(d,p,a);policy_and_orders(d,p,a);risk(a)
  if name=='micro_q0':insist(result['acceptedG1SyntheticParity'] is True and result['tamperedNAVRejected'] is True,'G1_PARITY_RECORDED')
  else:insist(result['mechanism']==name and result['verdict']=='PASSED_SYNTHETIC_MECHANISM','MECHANISM_RECEIPT')
 summary=json.loads(files['summary.json']);insist(summary['mainAccounts']==recorded and summary['mainAccountCount']==78 and summary['configs']==CONFIGURATION_IDS and summary['mechanismFamilies']==MECHANISM_IDS and summary['mechanismFamiliesPassed']==43 and summary['historicalInputCount']==0 and summary['historicalEconomicProfilesConsumed']==0 and summary['sourceSupplementationClosed'] is True and summary['QQQ1Accepted'] is False and summary['QQQ2Accepted'] is False,'SUMMARY_EXACT_FACTS')
 mechanism_result=json.loads(files['mechanism-results.json']);insist(mechanism_result['passed']==MECHANISM_IDS and mechanism_result['failures']==[] and mechanism_result['allFrozenFamiliesCovered'] is True,'MECHANISM_FULL_COVERAGE')
 text='# QQQ synthetic offline execution-engine candidate\n\n78 accounts / original13 configurations / horizons12,24,36 months / two origins.\n43 fixed mechanism families. All figures describe generated synthetic fixtures.\nIndependent rational event/strategy/order reconstruction and separate metrics/HAC checks accompany the artifacts.\nNo market data, source supplementation, historical strategy return, tuning, production or funds.\nTerminal scope: ENGINEERING_READY_DATA_PENDING. QQQ-1 and formal QQQ-2 remain unaccepted.\n';insist(files['report.md']==text.encode(),'REPORT_SCOPE')
 return {'verdict':'INDEPENDENT_SYNTHETIC_ENGINE_PACKAGE_PASSED','accounts':78,'configurations':13,'mechanismFamilies':43,'payloadFiles':len(expected),'QQQ1Accepted':False,'QQQ2Accepted':False,'syntheticOnly':True}
